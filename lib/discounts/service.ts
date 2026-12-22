import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import {
  amountOff,
  CODE_PATTERN,
  HOLD_MINUTES,
  normalizeCode,
  REFUSAL_MESSAGES,
  refusalFor,
  type DiscountRefusal,
  type Uses,
} from "./rules";
import type { CreateDiscountInput, UpdateDiscountInput } from "./schema";

/**
 * The one reader and writer of discount codes and their redemptions.
 *
 * A use is not a counter that has to be handed back. It is worked out from the
 * orders holding the code: paid ones, and unpaid ones younger than the hold. So
 * a cancelled, refunded or abandoned order releases its use by being one.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;
export type DiscountRow = typeof schema.discountCodes.$inferSelect;

export class DiscountRefused extends Error {
  constructor(readonly code: DiscountRefusal) {
    super(REFUSAL_MESSAGES[code]);
    this.name = "DiscountRefused";
  }
}

const HELD = sql`(${schema.orders.status} in ('paid', 'processing', 'shipped', 'delivered')
  or (${schema.orders.status} = 'pending'
      and ${schema.discountRedemptions.createdAt} > statement_timestamp() - make_interval(mins => ${HOLD_MINUTES})))`;

async function usesOf(exec: Exec, codeId: string, userId: string): Promise<Uses> {
  const mine = sql`${schema.discountRedemptions.userId} = ${userId}`;
  const [row] = await exec
    .select({
      total: sql<number>`count(*)::int`,
      mine: sql<number>`(count(*) filter (where ${mine}))::int`,
      minePending: sql<number>`(count(*) filter (where ${mine} and ${schema.orders.status} = 'pending'))::int`,
    })
    .from(schema.discountRedemptions)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.discountRedemptions.orderId))
    .where(and(eq(schema.discountRedemptions.codeId, codeId), HELD));
  return row ?? { total: 0, mine: 0, minePending: 0 };
}

export interface AppliedDiscount {
  codeId: string;
  code: string;
  amountOffNgn: number;
}

async function apply(
  exec: Exec,
  input: { code: string; userId: string; subtotalNgn: number },
  lock: boolean,
): Promise<AppliedDiscount> {
  const code = normalizeCode(input.code);
  if (!CODE_PATTERN.test(code)) throw new DiscountRefused("CODE_NOT_FOUND");
  const query = exec
    .select()
    .from(schema.discountCodes)
    .where(eq(sql`upper(${schema.discountCodes.code})`, code))
    .limit(1);
  const row = (await (lock ? query.for("update") : query))[0];
  if (!row) throw new DiscountRefused("CODE_NOT_FOUND");
  const refusal = refusalFor(row, await usesOf(exec, row.id, input.userId), input.subtotalNgn, new Date());
  if (refusal) throw new DiscountRefused(refusal);
  const off = amountOff(row.kind, row.value, input.subtotalNgn);
  if (off <= 0) throw new DiscountRefused("CODE_MIN_ORDER");
  return { codeId: row.id, code: row.code, amountOffNgn: off };
}

/** What the code is worth right now, for the screen. Holds nothing. */
export function previewDiscount(input: {
  code: string;
  userId: string;
  subtotalNgn: number;
}): Promise<AppliedDiscount> {
  return apply(db, input, false);
}

/**
 * The same decision with the code's row locked until the order is committed, so
 * two checkouts cannot both take the last use.
 */
export function claimDiscount(
  tx: Tx,
  input: { code: string; userId: string; subtotalNgn: number },
): Promise<AppliedDiscount> {
  return apply(tx, input, true);
}

/** Written in the same transaction as the order it belongs to. */
export async function recordRedemption(
  tx: Tx,
  input: { codeId: string; userId: string; orderId: string; amountOffNgn: number },
): Promise<void> {
  await tx.insert(schema.discountRedemptions).values({ id: generateId("redemption"), ...input });
}

/**
 * Marks an order paid with its code locked. A payment can arrive after the hold
 * ended (or after a declined attempt gave the use back). The buyer paid that
 * price, so it is honoured; when the use has gone to somebody else by then, the
 * redemption is flagged for the admin.
 *
 * `markPaid` answers false when the order was already settled.
 */
export async function payHoldingLimit(
  tx: Tx,
  orderId: string,
  markPaid: () => Promise<boolean>,
): Promise<{ claimed: boolean; pastLimitCode: string | null }> {
  const [use] = await tx
    .select()
    .from(schema.discountRedemptions)
    .where(eq(schema.discountRedemptions.orderId, orderId))
    .limit(1);
  if (!use) return { claimed: await markPaid(), pastLimitCode: null };

  const [code] = await tx
    .select()
    .from(schema.discountCodes)
    .where(eq(schema.discountCodes.id, use.codeId))
    .for("update");
  // Asked after the lock: an order that no longer holds its use is not in the count below.
  const [state] = await tx
    .select({ held: sql<boolean>`${HELD}` })
    .from(schema.discountRedemptions)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.discountRedemptions.orderId))
    .where(eq(schema.discountRedemptions.id, use.id));
  let past = false;
  if (code && state && !state.held) {
    const others = await usesOf(tx, code.id, use.userId);
    past =
      (code.maxUses !== null && others.total >= code.maxUses) ||
      (code.maxUsesPerUser !== null && others.mine >= code.maxUsesPerUser);
  }

  const claimed = await markPaid();
  if (!claimed || !past) return { claimed, pastLimitCode: null };
  await tx
    .update(schema.discountRedemptions)
    .set({ overLimit: true })
    .where(eq(schema.discountRedemptions.id, use.id));
  return { claimed, pastLimitCode: code!.code };
}

/* ── Admin ─────────────────────────────────────────────────────────────── */

export type AdminDiscount = DiscountRow & { uses: number; overLimit: number };

export async function listDiscounts(): Promise<AdminDiscount[]> {
  const rows = await db.select().from(schema.discountCodes).orderBy(desc(schema.discountCodes.createdAt));
  const counts = await db
    .select({
      codeId: schema.discountRedemptions.codeId,
      uses: sql<number>`count(*)::int`,
      overLimit: sql<number>`(count(*) filter (where ${schema.discountRedemptions.overLimit}))::int`,
    })
    .from(schema.discountRedemptions)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.discountRedemptions.orderId))
    .where(HELD)
    .groupBy(schema.discountRedemptions.codeId);
  const byCode = new Map(counts.map((c) => [c.codeId, c]));
  return rows.map((r) => ({
    ...r,
    uses: byCode.get(r.id)?.uses ?? 0,
    overLimit: byCode.get(r.id)?.overLimit ?? 0,
  }));
}

export async function getDiscount(id: string): Promise<DiscountRow | null> {
  const [row] = await db.select().from(schema.discountCodes).where(eq(schema.discountCodes.id, id)).limit(1);
  return row ?? null;
}

export async function redemptionsFor(codeId: string) {
  return db
    .select({
      id: schema.discountRedemptions.id,
      orderId: schema.discountRedemptions.orderId,
      orderStatus: schema.orders.status,
      totalNgn: schema.orders.totalNgn,
      amountOffNgn: schema.discountRedemptions.amountOffNgn,
      overLimit: schema.discountRedemptions.overLimit,
      createdAt: schema.discountRedemptions.createdAt,
      userName: schema.user.name,
      userEmail: schema.user.email,
    })
    .from(schema.discountRedemptions)
    .innerJoin(schema.orders, eq(schema.orders.id, schema.discountRedemptions.orderId))
    .innerJoin(schema.user, eq(schema.user.id, schema.discountRedemptions.userId))
    .where(eq(schema.discountRedemptions.codeId, codeId))
    .orderBy(desc(schema.discountRedemptions.createdAt))
    .limit(200);
}

const date = (v: string | null | undefined) => (v === undefined ? undefined : v === null ? null : new Date(v));

/** Null when the code is taken, in any capitalisation. */
export async function createDiscount(
  input: CreateDiscountInput,
  createdBy: string,
): Promise<DiscountRow | null> {
  const [row] = await db
    .insert(schema.discountCodes)
    .values({
      ...input,
      id: generateId("discount"),
      startsAt: date(input.startsAt),
      endsAt: date(input.endsAt),
      createdBy,
    })
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function updateDiscount(id: string, patch: UpdateDiscountInput): Promise<DiscountRow | null> {
  const [row] = await db
    .update(schema.discountCodes)
    .set({ ...patch, startsAt: date(patch.startsAt), endsAt: date(patch.endsAt) })
    .where(eq(schema.discountCodes.id, id))
    .returning();
  return row ?? null;
}
