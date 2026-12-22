import "server-only";
import { and, asc, desc, eq, isNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import { getEntitlements } from "@/lib/api/entitlements";
import { isStaff } from "@/lib/auth/entitlements";
import { getProvider } from "@/lib/payments/provider";
import type { VerificationResult } from "@/lib/payments/provider";
import { emit } from "@/lib/sse/bus";
import {
  decide,
  EMPTY_BOOK,
  expiryFor,
  itemKey,
  vodTarget,
  type IncludedFor,
  type ItemType,
  type OwnedPass,
  type PaidBook,
  type SaleState,
  type Target,
} from "./rules";

/**
 * The paid access model (pay per view). The only writer of `price_options`, `paid_items` and `item_purchases`.
 * Screens, routes and players ask it; the decision itself is `lib/access/rules.ts`.
 */

export type PriceOption = typeof schema.priceOptions.$inferSelect;
export type Purchase = typeof schema.itemPurchases.$inferSelect;

export interface ItemRef {
  type: ItemType;
  id: string;
}

export class AccessError extends Error {
  constructor(
    readonly code:
      | "OPTION_NOT_FOUND"
      | "ITEM_NOT_FOUND"
      | "ALREADY_OWNED"
      | "NOT_GATEABLE"
      | "PAYMENT_UNAVAILABLE",
    message: string,
  ) {
    super(message);
  }
}

/** Every purchase reference starts with this, so a payment can be told from a plan's. */
export const PURCHASE_PREFIX = "ppv-";
export const isPurchaseReference = (ref: string | null | undefined) => Boolean(ref?.startsWith(PURCHASE_PREFIX));

/* ---------------------------------------------------------------- what is on sale */

/** Every item with an option on sale. Small: it is what the admin has priced, not the catalogue. */
export async function itemsOnSale(): Promise<Map<string, SaleState>> {
  const rows = await db
    .select({
      itemType: schema.priceOptions.itemType,
      itemId: schema.priceOptions.itemId,
      createdAt: schema.priceOptions.createdAt,
      includedFor: schema.paidItems.includedFor,
    })
    .from(schema.priceOptions)
    .leftJoin(
      schema.paidItems,
      and(
        eq(schema.paidItems.itemType, schema.priceOptions.itemType),
        eq(schema.paidItems.itemId, schema.priceOptions.itemId),
      ),
    )
    .where(and(eq(schema.priceOptions.active, true), isNull(schema.priceOptions.removedAt)));
  const out = new Map<string, SaleState>();
  for (const r of rows) {
    const key = itemKey(r.itemType, r.itemId);
    const seen = out.get(key);
    if (seen && seen.since <= r.createdAt) continue;
    out.set(key, { includedFor: r.includedFor ?? "none", since: r.createdAt });
  }
  return out;
}

async function passesOf(userId: string): Promise<OwnedPass[]> {
  const t = schema.itemPurchases;
  return db
    .select({ itemType: t.itemType, itemId: t.itemId, includesReplay: t.includesReplay, expiresAt: t.expiresAt })
    .from(t)
    .where(and(eq(t.userId, userId), eq(t.status, "paid")));
}

/**
 * The facts one viewer's decisions are made from. Loaded once per request and handed down, so a list of fifty
 * videos asks once. Nothing on sale costs one query and no more.
 */
export async function loadPaidBook(user: { id: string; role?: string | null } | null): Promise<PaidBook> {
  const onSale = await itemsOnSale();
  if (onSale.size === 0) return EMPTY_BOOK;
  if (!user) return { ...EMPTY_BOOK, onSale };
  const [passes, entitlements] = await Promise.all([passesOf(user.id), getEntitlements(user.id, user.role)]);
  return { onSale, passes, staff: isStaff(user.role), tier: entitlements.tier };
}

/** The target for a row named only by type and id: what the gate and the options screen have. */
export async function targetFor(item: ItemRef): Promise<Target | null> {
  if (item.type === "stream") {
    const [row] = await db
      .select({ id: schema.streams.id })
      .from(schema.streams)
      .where(and(eq(schema.streams.id, item.id), isNull(schema.streams.deletedAt)))
      .limit(1);
    return row ? { type: "stream", id: row.id } : null;
  }
  if (item.type === "episode") {
    const [row] = await db
      .select({ id: schema.episodes.id })
      .from(schema.episodes)
      .where(and(eq(schema.episodes.id, item.id), isNull(schema.episodes.deletedAt)))
      .limit(1);
    return row ? { type: "episode", id: row.id } : null;
  }
  const [row] = await db
    .select()
    .from(schema.vods)
    .where(and(eq(schema.vods.id, item.id), isNull(schema.vods.deletedAt)))
    .limit(1);
  return row
    ? vodTarget({ ...row, isReplay: row.recordingId !== null })
    : null;
}

export async function optionsOnSale(item: ItemRef): Promise<PriceOption[]> {
  return db
    .select()
    .from(schema.priceOptions)
    .where(
      and(
        eq(schema.priceOptions.itemType, item.type),
        eq(schema.priceOptions.itemId, item.id),
        eq(schema.priceOptions.active, true),
        isNull(schema.priceOptions.removedAt),
      ),
    )
    .orderBy(asc(schema.priceOptions.sortOrder), asc(schema.priceOptions.createdAt));
}

export async function includedForOf(item: ItemRef): Promise<IncludedFor> {
  const [row] = await db
    .select({ includedFor: schema.paidItems.includedFor })
    .from(schema.paidItems)
    .where(and(eq(schema.paidItems.itemType, item.type), eq(schema.paidItems.itemId, item.id)))
    .limit(1);
  return row?.includedFor ?? "none";
}

/* ---------------------------------------------------------------- admin */

export async function adminOptions(item: ItemRef): Promise<PriceOption[]> {
  return db
    .select()
    .from(schema.priceOptions)
    .where(
      and(
        eq(schema.priceOptions.itemType, item.type),
        eq(schema.priceOptions.itemId, item.id),
        isNull(schema.priceOptions.removedAt),
      ),
    )
    .orderBy(asc(schema.priceOptions.sortOrder), asc(schema.priceOptions.createdAt));
}

export async function buyersOf(item: ItemRef) {
  const p = schema.itemPurchases;
  return db
    .select({
      id: p.id,
      name: schema.user.name,
      email: schema.user.email,
      label: p.label,
      priceNgn: p.priceNgn,
      status: p.status,
      paidAt: p.paidAt,
      expiresAt: p.expiresAt,
      reference: p.reference,
    })
    .from(p)
    .innerJoin(schema.user, eq(schema.user.id, p.userId))
    .where(and(eq(p.itemType, item.type), eq(p.itemId, item.id), eq(p.status, "paid")))
    .orderBy(desc(p.paidAt))
    .limit(500);
}

export interface OptionInput {
  label: string;
  priceNgn: number;
  accessDays: number | null;
  includesReplay: boolean;
  active: boolean;
  sortOrder: number;
}

export async function optionById(id: string): Promise<PriceOption | null> {
  const [row] = await db
    .select()
    .from(schema.priceOptions)
    .where(and(eq(schema.priceOptions.id, id), isNull(schema.priceOptions.removedAt)))
    .limit(1);
  return row ?? null;
}

export async function insertOption(item: ItemRef, input: OptionInput): Promise<PriceOption> {
  const now = new Date().toISOString();
  const [row] = await db
    .insert(schema.priceOptions)
    .values({
      ...input,
      // Only a live stream has replays to include.
      includesReplay: item.type === "stream" && input.includesReplay,
      id: generateId("price"),
      itemType: item.type,
      itemId: item.id,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return row!;
}

export async function patchOption(option: PriceOption, patch: Partial<OptionInput>): Promise<PriceOption> {
  const [row] = await db
    .update(schema.priceOptions)
    .set({
      ...patch,
      ...(option.itemType === "stream" ? {} : { includesReplay: false }),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(schema.priceOptions.id, option.id))
    .returning();
  return row!;
}

export async function markOptionRemoved(option: PriceOption): Promise<void> {
  const now = new Date().toISOString();
  await db
    .update(schema.priceOptions)
    .set({ removedAt: now, active: false, updatedAt: now })
    .where(eq(schema.priceOptions.id, option.id));
}

export async function setIncludedFor(item: ItemRef, includedFor: IncludedFor): Promise<void> {
  const values = { itemType: item.type, itemId: item.id, includedFor, updatedAt: new Date().toISOString() };
  await db
    .insert(schema.paidItems)
    .values(values)
    .onConflictDoUpdate({
      target: [schema.paidItems.itemType, schema.paidItems.itemId],
      set: { includedFor, updatedAt: values.updatedAt },
    });
}

/* ---------------------------------------------------------------- buying */

export async function startPurchase(input: {
  user: { id: string; email: string; role?: string | null };
  optionId: string;
  origin: string;
}) {
  const option = await optionById(input.optionId);
  if (!option || !option.active) throw new AccessError("OPTION_NOT_FOUND", "That option is not on sale any more.");
  const item = { type: option.itemType, id: option.itemId };
  const target = await targetFor(item);
  if (!target) throw new AccessError("ITEM_NOT_FOUND", "That video is not available any more.");

  const decision = decide(await loadPaidBook(input.user), target);
  if (decision.paid && decision.allowed) {
    // A timed pass may be traded up to one that does not end; nothing else is sold twice.
    const upgrade = decision.grant === "purchase" && decision.expiresAt !== null && option.accessDays === null;
    if (!upgrade) throw new AccessError("ALREADY_OWNED", "You can already watch this.");
  }

  const provider = getProvider();
  const reference =
    PURCHASE_PREFIX +
    Array.from(crypto.getRandomValues(new Uint8Array(12)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  const id = generateId("buy");
  // Written before the payment page opens, with the price read from the option here and never from the request.
  await db.insert(schema.itemPurchases).values({
    id,
    userId: input.user.id,
    itemType: option.itemType,
    itemId: option.itemId,
    optionId: option.id,
    label: option.label,
    priceNgn: option.priceNgn,
    accessDays: option.accessDays,
    includesReplay: option.includesReplay,
    reference,
    provider: provider.id === "paystack" ? "paystack" : "mock",
    createdAt: new Date().toISOString(),
  });

  try {
    const result = await provider.initCheckout({
      userId: input.user.id,
      amountNgn: option.priceNgn,
      email: input.user.email,
      reference,
      metadata: { userId: input.user.id, purchase: id, checkout: reference },
      callbackUrl: `${input.origin}/api/payments/verify/${encodeURIComponent(reference)}`,
    });
    return { redirectUrl: result.redirectUrl, reference: result.reference, priceNgn: option.priceNgn };
  } catch (err) {
    console.error("purchase init failed", (err as Error).message);
    throw new AccessError("PAYMENT_UNAVAILABLE", "We could not reach Paystack. Nothing was charged. Try again.");
  }
}

export async function purchaseByReference(reference: string): Promise<Purchase | null> {
  const [row] = await db
    .select()
    .from(schema.itemPurchases)
    .where(eq(schema.itemPurchases.reference, reference))
    .limit(1);
  return row ?? null;
}

/**
 * Grant a payment, once. The webhook and the return from checkout both call this and either may be first or
 * repeated: only the call that moves the row out of `pending` grants anything. A payment for the wrong amount
 * grants nothing and is logged for a refund by hand.
 */
export async function settlePurchase(payment: VerificationResult): Promise<Purchase | null> {
  if (payment.status !== "success") return null;
  const row = await purchaseByReference(payment.reference);
  if (!row) {
    console.error("purchase payment with no record", payment.reference);
    return null;
  }
  if (row.status === "paid") return row;
  if (row.status !== "pending") return null;
  if (payment.amountNgn !== row.priceNgn || (payment.userId && payment.userId !== row.userId)) {
    console.error("purchase not granted, refund by hand", row.reference, payment.amountNgn, row.priceNgn);
    await db
      .update(schema.itemPurchases)
      .set({ status: "rejected" })
      .where(and(eq(schema.itemPurchases.id, row.id), eq(schema.itemPurchases.status, "pending")));
    return null;
  }
  const paidAt = Date.now();
  const [claimed] = await db
    .update(schema.itemPurchases)
    .set({ status: "paid", paidAt: new Date(paidAt).toISOString(), expiresAt: expiryFor(paidAt, row.accessDays) })
    .where(and(eq(schema.itemPurchases.id, row.id), eq(schema.itemPurchases.status, "pending")))
    .returning();
  if (!claimed) return purchaseByReference(payment.reference);
  emit(`user:${row.userId}:notification`, { type: "purchase", itemType: row.itemType, itemId: row.itemId });
  return claimed;
}

/** Whether these accounts have bought the item: what marks their review verified. */
export async function buyersAmong(item: ItemRef, userIds: string[]): Promise<string[]> {
  if (userIds.length === 0) return [];
  const t = schema.itemPurchases;
  const rows = await db
    .select({ userId: t.userId })
    .from(t)
    .where(and(eq(t.itemType, item.type), eq(t.itemId, item.id), eq(t.status, "paid")));
  const set = new Set(userIds);
  return rows.map((r) => r.userId).filter((u) => set.has(u));
}

/** The page an item is bought and watched on. */
export async function itemPath(item: ItemRef): Promise<string> {
  if (item.type === "stream") {
    const [s] = await db
      .select({ id: schema.streams.id, slug: schema.streams.slug })
      .from(schema.streams)
      .where(eq(schema.streams.id, item.id))
      .limit(1);
    return `/stream/${s?.slug ?? s?.id ?? item.id}`;
  }
  if (item.type === "vod") {
    const [v] = await db
      .select({ id: schema.vods.id, slug: schema.vods.slug })
      .from(schema.vods)
      .where(eq(schema.vods.id, item.id))
      .limit(1);
    return `/vod/${v?.slug ?? v?.id ?? item.id}`;
  }
  const [e] = await db
    .select({
      slug: schema.shows.slug,
      season: schema.episodes.seasonNumber,
      episode: schema.episodes.episodeNumber,
    })
    .from(schema.episodes)
    .innerJoin(schema.shows, eq(schema.shows.id, schema.episodes.showId))
    .where(eq(schema.episodes.id, item.id))
    .limit(1);
  return e ? `/show/${e.slug}/${e.season}/${e.episode}` : "/shows";
}
