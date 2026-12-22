import "server-only";
import { and, desc, eq, inArray, isNull, ne, notExists, or, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { writeAudit } from "@/lib/api/audit";
import { endedBy, endsAfter } from "@/lib/subscriptions/period";
import type { Subscription } from "@/lib/types";

/** Running means paid up: a canceled one still runs to its end date. */
const RUNNING = ["active", "past_due", "canceled"] as const;

type Executor = Pick<typeof db, "update">;

/*
 * Role and subscription are two different things sharing one column. Paying
 * used to write `premium` over any role, so **anyone on staff who bought a
 * subscription lost their staff role**. Billing may only move somebody between
 * `user` and `premium`; both writes below say so in their own WHERE.
 */
async function grantPaidRole(exec: Executor, userId: string): Promise<void> {
  await exec
    .update(schema.user)
    .set({ role: "premium", updatedAt: new Date() })
    .where(
      and(
        eq(schema.user.id, userId),
        or(isNull(schema.user.role), inArray(schema.user.role, ["guest", "user"])),
      ),
    );
}

/** An admin who gives somebody Premium by hand has comped them; billing leaves it. */
async function premiumGrantedByHand(userId: string): Promise<boolean> {
  const grant = (
    await db
      .select({ after: schema.auditLog.after, meta: schema.auditLog.meta })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, "role.grant"),
          eq(schema.auditLog.targetType, "user"),
          eq(schema.auditLog.targetId, userId),
        ),
      )
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1)
  )[0];
  // Older grant rows kept the role in `meta`.
  return (grant?.after?.role ?? grant?.meta?.newRole) === "premium";
}

/**
 * Takes the paid role back once nothing paid for is running. One statement, so
 * a payment landing at the same moment is never overwritten.
 */
async function demoteIfUnpaid(userId: string): Promise<boolean> {
  if (await premiumGrantedByHand(userId)) return false;
  const changed = await db
    .update(schema.user)
    .set({ role: "user", updatedAt: new Date() })
    .where(
      and(
        eq(schema.user.id, userId),
        eq(schema.user.role, "premium"),
        notExists(
          db
            .select({ one: sql`1` })
            .from(schema.subscriptions)
            .where(
              and(
                eq(schema.subscriptions.userId, userId),
                or(
                  // A failed renewal keeps the perks until somebody ends it.
                  eq(schema.subscriptions.status, "past_due"),
                  and(
                    inArray(schema.subscriptions.status, [...RUNNING]),
                    endsAfter(new Date().toISOString()),
                  ),
                ),
              ),
            ),
        ),
      ),
    )
    .returning({ id: schema.user.id });
  if (changed.length === 0) return false;
  await writeAudit({
    actorId: null,
    action: "subscription.role_lapse",
    targetType: "user",
    targetId: userId,
    before: { role: "premium" },
    after: { role: "user" },
  });
  return true;
}

function toSub(r: typeof schema.subscriptions.$inferSelect): Subscription {
  return {
    id: r.id,
    userId: r.userId,
    tier: r.tier as Subscription["tier"],
    status: r.status as Subscription["status"],
    provider: r.provider as Subscription["provider"],
    providerSubId: r.providerSubId,
    currentPeriodEnd: r.currentPeriodEnd,
    priceNgn: r.priceNgn,
    createdAt: r.createdAt,
  };
}

export async function getActiveSubscription(userId: string): Promise<Subscription | null> {
  const r = (
    await db
      .select()
      .from(schema.subscriptions)
      .where(
        and(
          eq(schema.subscriptions.userId, userId),
          inArray(schema.subscriptions.status, [...RUNNING]),
          endsAfter(new Date().toISOString()),
        )
      )
      .orderBy(sql`${schema.subscriptions.currentPeriodEnd}::timestamptz desc`)
      .limit(1)
  )[0];
  return r ? toSub(r) : null;
}

export async function listSubscriptionsForUser(userId: string): Promise<Subscription[]> {
  return (
    await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.userId, userId))
      .orderBy(desc(schema.subscriptions.createdAt))
  ).map(toSub);
}

/**
 * One payment, granted once. The verify callback, the webhook, a webhook retry
 * and a reload of the callback address all report the same reference, so the
 * reference is claimed (the "Payment received" notification carries it as its
 * id) in the same transaction as the days it buys.
 */
export async function upsertFromPayment(input: {
  userId: string;
  provider: "paystack" | "mock";
  providerSubId: string;
  priceNgn: number;
  periodDays?: number;
  planName?: string;
}): Promise<Subscription> {
  return db.transaction(async (tx) => {
    // Two different payments at once must both add their days.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${input.userId}))`);
    const mine = await tx
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.userId, input.userId))
      .orderBy(sql`${schema.subscriptions.currentPeriodEnd}::timestamptz desc`);

    // Payments granted before the claim existed are only known from the row.
    const seen = mine.find((r) => r.providerSubId === input.providerSubId);
    if (seen) return toSub(seen);

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const existing = mine.find(
      (r) =>
        (RUNNING as readonly string[]).includes(r.status) &&
        new Date(r.currentPeriodEnd).getTime() > now,
    );
    // Paying early (the reminder arrives 3 days out) adds to the days left.
    const from = existing ? new Date(existing.currentPeriodEnd).getTime() : now;
    const periodEnd = new Date(from + (input.periodDays ?? 30) * 86_400_000).toISOString();

    const claimed = await tx
      .insert(schema.notifications)
      .values({
        id: `payment:${input.providerSubId}`,
        userId: input.userId,
        type: "subscription",
        title: "Payment received",
        body: `Your ${input.planName ?? "Premium"} subscription is active until ${new Date(
          periodEnd,
        ).toLocaleDateString("en-NG", { timeZone: "Africa/Lagos" })}.`,
        imageUrl: null,
        linkUrl: "/settings/billing",
        readAt: null,
        createdAt: nowIso,
      })
      .onConflictDoNothing()
      .returning({ id: schema.notifications.id });
    // An older reference than the one on the row: already counted.
    if (claimed.length === 0 && mine[0]) return toSub(mine[0]);

    const row: typeof schema.subscriptions.$inferSelect = {
      id:
        existing?.id ??
        "sub_" +
          Array.from(crypto.getRandomValues(new Uint8Array(8)))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join(""),
      userId: input.userId,
      tier: "premium",
      status: "active",
      provider: input.provider,
      providerSubId: input.providerSubId,
      currentPeriodEnd: periodEnd,
      priceNgn: input.priceNgn,
      createdAt: existing?.createdAt ?? nowIso,
    };
    if (existing) {
      await tx.update(schema.subscriptions).set(row).where(eq(schema.subscriptions.id, existing.id));
    } else {
      await tx.insert(schema.subscriptions).values(row);
    }
    await grantPaidRole(tx, input.userId);
    return toSub(row);
  });
}

/**
 * The viewer's cancel. Access stays until the paid period ends, which is what
 * the terms promise; `lapseEndedSubscriptions` takes it away after that.
 */
export async function cancelSubscription(userId: string): Promise<void> {
  await db
    .update(schema.subscriptions)
    .set({ status: "canceled" })
    .where(
      and(
        eq(schema.subscriptions.userId, userId),
        eq(schema.subscriptions.status, "active")
      )
    );
}

/**
 * An admin cancel made before 22 December 2026 left the end date in the future,
 * which now reads as paid up. Where the log shows the admin ended it, end it.
 */
async function closeEarlierRevokes(nowIso: string): Promise<void> {
  const rows = await db
    .select({ id: schema.subscriptions.id, currentPeriodEnd: schema.subscriptions.currentPeriodEnd })
    .from(schema.subscriptions)
    .where(and(eq(schema.subscriptions.status, "canceled"), endsAfter(nowIso)));
  for (const r of rows) {
    const last = (
      await db
        .select({ action: schema.auditLog.action, createdAt: schema.auditLog.createdAt })
        .from(schema.auditLog)
        .where(
          and(
            eq(schema.auditLog.targetType, "subscription"),
            eq(schema.auditLog.targetId, r.id),
            inArray(schema.auditLog.action, ["subscription.cancel", "subscription.extend"]),
          ),
        )
        .orderBy(desc(schema.auditLog.createdAt))
        .limit(1)
    )[0];
    if (last?.action !== "subscription.cancel") continue;
    await db
      .update(schema.subscriptions)
      .set({ currentPeriodEnd: last.createdAt })
      .where(eq(schema.subscriptions.id, r.id));
    await writeAudit({
      actorId: null,
      action: "subscription.lapse",
      targetType: "subscription",
      targetId: r.id,
      before: { currentPeriodEnd: r.currentPeriodEnd },
      after: { currentPeriodEnd: last.createdAt },
    });
  }
}

/**
 * Ends what has run out. A payment sets the `premium` role, and entitlements
 * honour that role on its own, so without this one payment lasted forever.
 * Left alone: staff and creators, anybody with no subscription row, anybody an
 * admin gave Premium by hand, and `past_due` rows.
 */
export async function lapseEndedSubscriptions(
  now = new Date(),
): Promise<{ ended: number; demoted: number }> {
  const nowIso = now.toISOString();
  await closeEarlierRevokes(nowIso);

  const ended = await db
    .update(schema.subscriptions)
    .set({ status: "canceled" })
    .where(and(eq(schema.subscriptions.status, "active"), endedBy(nowIso)))
    .returning({ id: schema.subscriptions.id });
  for (const { id } of ended) {
    await writeAudit({
      actorId: null,
      action: "subscription.lapse",
      targetType: "subscription",
      targetId: id,
      before: { status: "active" },
      after: { status: "canceled" },
    });
  }

  const held = await db
    .selectDistinct({ userId: schema.subscriptions.userId })
    .from(schema.subscriptions)
    .innerJoin(schema.user, eq(schema.user.id, schema.subscriptions.userId))
    .where(
      and(
        eq(schema.user.role, "premium"),
        ne(schema.subscriptions.status, "past_due"),
        endedBy(nowIso),
      )
    );

  let demoted = 0;
  for (const { userId } of held) {
    if (await demoteIfUnpaid(userId)) demoted += 1;
  }
  return { ended: ended.length, demoted };
}

/* ------------------------------------------------------------------ */
/* Admin billing                                                      */
/* ------------------------------------------------------------------ */

export type SubStatus = "active" | "past_due" | "canceled" | "paused";

export interface AdminSubscriptionRow extends Subscription {
  userEmail: string;
  userName: string;
  userHandle: string | null;
}

/** Admin list of subscriptions joined to the owning user. */
export async function listAllSubscriptions(
  opts: { status?: SubStatus; limit?: number; offset?: number } = {}
): Promise<{
  subscriptions: AdminSubscriptionRow[];
  total: number;
  limit: number;
  offset: number;
}> {
  const limit = Math.max(1, Math.min(200, Math.trunc(opts.limit ?? 100)));
  const offset = Math.max(0, Math.trunc(opts.offset ?? 0));
  const whereClause = opts.status
    ? eq(schema.subscriptions.status, opts.status)
    : undefined;

  const rows = await db
    .select({
      id: schema.subscriptions.id,
      userId: schema.subscriptions.userId,
      tier: schema.subscriptions.tier,
      status: schema.subscriptions.status,
      provider: schema.subscriptions.provider,
      providerSubId: schema.subscriptions.providerSubId,
      currentPeriodEnd: schema.subscriptions.currentPeriodEnd,
      priceNgn: schema.subscriptions.priceNgn,
      createdAt: schema.subscriptions.createdAt,
      userEmail: schema.user.email,
      userName: schema.user.name,
      userHandle: schema.user.handle,
    })
    .from(schema.subscriptions)
    .innerJoin(schema.user, eq(schema.user.id, schema.subscriptions.userId))
    .where(whereClause)
    .orderBy(desc(schema.subscriptions.createdAt))
    .limit(limit)
    .offset(offset);

  const totalRow = (
    await db
      .select({ c: sql<number>`count(*)` })
      .from(schema.subscriptions)
      .where(whereClause)
      .limit(1)
  )[0];

  return {
    subscriptions: rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      tier: r.tier as Subscription["tier"],
      status: r.status as Subscription["status"],
      provider: r.provider as Subscription["provider"],
      providerSubId: r.providerSubId,
      currentPeriodEnd: r.currentPeriodEnd,
      priceNgn: r.priceNgn,
      createdAt: r.createdAt,
      userEmail: r.userEmail,
      userName: r.userName,
      userHandle: r.userHandle,
    })),
    total: Number(totalRow?.c ?? 0),
    limit,
    offset,
  };
}

/**
 * One subscription, as it stands.
 *
 * Exists so an admin action can record what the row was before it changed it.
 * The cancel and extend helpers read the row themselves and hand back only the
 * result, which is the half the audit log already had.
 */
export async function getSubscriptionById(
  id: string
): Promise<Subscription | null> {
  const row = (
    await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.id, id))
      .limit(1)
  )[0];
  return (row as Subscription | undefined) ?? null;
}

export async function cancelSubscriptionById(
  id: string
): Promise<Subscription | null> {
  const row = (
    await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.id, id))
      .limit(1)
  )[0];
  if (!row) return null;

  // An admin revoke ends the access now, unlike the viewer's own cancel. A row
  // that had already run out keeps the date it ran out on.
  const ended =
    new Date(row.currentPeriodEnd).getTime() < Date.now()
      ? row.currentPeriodEnd
      : new Date().toISOString();
  await db
    .update(schema.subscriptions)
    .set({ status: "canceled", currentPeriodEnd: ended })
    .where(eq(schema.subscriptions.id, id));
  await demoteIfUnpaid(row.userId);

  return toSub({ ...row, status: "canceled", currentPeriodEnd: ended });
}

/** Extend a subscription's period by N days (from max(now, current end)); keeps it active. */
export async function extendSubscriptionById(
  id: string,
  days: number
): Promise<Subscription | null> {
  const row = (
    await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.id, id))
      .limit(1)
  )[0];
  if (!row) return null;

  const cur = new Date(row.currentPeriodEnd).getTime();
  const base = Number.isNaN(cur) ? Date.now() : Math.max(Date.now(), cur);
  const newEnd = new Date(base + days * 86_400_000).toISOString();

  await db
    .update(schema.subscriptions)
    .set({ status: "active", currentPeriodEnd: newEnd })
    .where(eq(schema.subscriptions.id, id));

  if (row.tier === "premium") {
    await grantPaidRole(db, row.userId);
  }

  return toSub({ ...row, status: "active", currentPeriodEnd: newEnd });
}
