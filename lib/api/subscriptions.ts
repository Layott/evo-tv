import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, notExists, or, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { writeAudit } from "@/lib/api/audit";
import { addMonth, endedBy, endsAfter, nextMonthlyCharge } from "@/lib/subscriptions/period";
import {
  anotherCharging,
  isChargingStatus,
  providerFor,
  RenewalError,
  sealToken,
  stopAtProvider,
} from "@/lib/subscriptions/renewal";
import { grantFor, parsePlanName } from "@/lib/api/tiers";
import { trimSessions } from "@/lib/auth/one-device";
import {
  isTierId,
  PAID_TIERS,
  PLAN_DEVICES,
  PLAN_NAMES,
  PLAN_RANK,
  ROLE_TIERS,
  type TierId,
} from "@/lib/plans/model";
import { checkoutPending, releaseCheckout } from "@/lib/payments/pending";
import { FAILED_CHARGE_SENTENCE } from "@/lib/content/premium-promises";
import type { VerificationResult, WebhookEvent } from "@/lib/payments/provider";
import { sendEmail } from "@/lib/email";
import { premiumCardDeclinedEmail } from "@/lib/email/messages";
import { emit } from "@/lib/sse/bus";
import type { Subscription } from "@/lib/types";

/** Running means paid up: a canceled one still runs to its end date. */
const RUNNING = ["active", "past_due", "canceled"] as const;

type Executor = Pick<typeof db, "update">;

const roleTiers = ROLE_TIERS as Exclude<TierId, "free">[];
const manyDeviceTiers = PAID_TIERS.filter((t) => PLAN_DEVICES[t] > 1) as Exclude<TierId, "free">[];

/*
 * Only Premium and above carry the `premium` role, because the role alone
 * unlocks all of Premium: a Supporter must never be given it.
 *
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
                inArray(schema.subscriptions.tier, roleTiers),
                inArray(schema.subscriptions.status, [...RUNNING]),
                endsAfter(new Date().toISOString()),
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
    planName: PLAN_NAMES[r.tier as TierId],
    status: r.status as Subscription["status"],
    provider: r.provider as Subscription["provider"],
    providerSubId: r.providerSubId,
    currentPeriodEnd: r.currentPeriodEnd,
    priceNgn: r.priceNgn,
    createdAt: r.createdAt,
    // The provider's codes and token stay in the table.
    autoRenew: r.autoRenew,
    nextChargeAt: r.autoRenew ? r.nextChargeAt : null,
  };
}

async function runningRows(userId: string): Promise<Row[]> {
  return db
    .select()
    .from(schema.subscriptions)
    .where(
      and(
        eq(schema.subscriptions.userId, userId),
        inArray(schema.subscriptions.status, [...RUNNING]),
        endsAfter(new Date().toISOString()),
      ),
    )
    .orderBy(sql`${schema.subscriptions.currentPeriodEnd}::timestamptz desc`);
}

const rank = (tier: string) => (isTierId(tier) ? PLAN_RANK[tier] : 0);

export interface PlanState {
  /**
   * The plan they are on: the highest one running. `autoRenew`, `status`,
   * `nextChargeAt` and `priceNgn` describe whichever row is being charged, so
   * "turn off renewal" is offered when a lower plan is queued behind this one.
   */
  subscription: Subscription | null;
  /** The plan that will be charged next, when anything is. */
  renewing: { tier: TierId; planName: string; priceNgn: number; nextChargeAt: string | null } | null;
  /** A lower plan that carries on after this one ends. */
  then: { tier: TierId; planName: string; from: string; until: string } | null;
}

export async function getPlanState(userId: string): Promise<PlanState> {
  const rows = await runningRows(userId);
  if (rows.length === 0) return { subscription: null, renewing: null, then: null };
  const current = [...rows].sort((a, b) => rank(b.tier) - rank(a.tier))[0]!;
  const charging = rows.find((r) => r.autoRenew && r.status === "active");
  const later = rows
    .filter(
      (r) =>
        rank(r.tier) < rank(current.tier) &&
        Date.parse(r.currentPeriodEnd) > Date.parse(current.currentPeriodEnd),
    )
    .sort((a, b) => rank(b.tier) - rank(a.tier))[0];
  return {
    subscription: {
      ...toSub(current),
      ...(charging
        ? {
            status: "active" as const,
            autoRenew: true,
            nextChargeAt: charging.nextChargeAt,
            priceNgn: charging.priceNgn,
          }
        : {}),
    },
    renewing: charging
      ? {
          tier: charging.tier as TierId,
          planName: PLAN_NAMES[charging.tier as TierId],
          priceNgn: charging.priceNgn,
          nextChargeAt: charging.nextChargeAt,
        }
      : null,
    then: later
      ? {
          tier: later.tier as TierId,
          planName: PLAN_NAMES[later.tier as TierId],
          from: current.currentPeriodEnd,
          until: later.currentPeriodEnd,
        }
      : null,
  };
}

export async function getActiveSubscription(userId: string): Promise<Subscription | null> {
  return (await getPlanState(userId)).subscription;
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
  tier?: Exclude<TierId, "free">;
  /** True for the payment somebody just made on our checkout, not a renewal. */
  checkout?: boolean;
  /** Present when the charge is on a recurring plan. */
  renewal?: { customerCode?: string; paidAt?: string };
}): Promise<Subscription> {
  const tier = input.tier ?? "premium";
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
    const live = await tx
      .select({ id: schema.subscriptions.id })
      .from(schema.subscriptions)
      .where(
        and(
          eq(schema.subscriptions.userId, input.userId),
          inArray(schema.subscriptions.status, [...RUNNING]),
          endsAfter(nowIso),
        ),
      );
    const liveRows = mine.filter((r) => live.some((l) => l.id === r.id));
    const running = liveRows.find((r) => r.tier === tier);
    const others = liveRows.filter((r) => r.tier !== tier);
    // A charge that arrives after the row lapsed revives it, codes and all.
    const customer = input.renewal?.customerCode;
    const existing =
      running ??
      (input.renewal
        ? mine.find(
            (r) =>
              r.tier === tier &&
              (r.autoRenew || (customer && r.providerCustomerCode === customer)),
          )
        : undefined);
    // Paying early (the reminder arrives 3 days out) adds to the days left. A
    // lower plan starts when the higher one they have paid for ends.
    const from = new Date(
      Math.max(
        now,
        ...[running, ...others.filter((r) => rank(r.tier) > rank(tier))]
          .filter((r): r is Row => Boolean(r))
          .map((r) => Date.parse(r.currentPeriodEnd)),
      ),
    );
    // A charge that slips through on a plan they have since changed away from
    // is still granted, but does not come back to life.
    const replaced =
      !input.checkout &&
      existing?.status === "canceled" &&
      others.some((r) => r.status === "active");
    // A monthly plan is billed by calendar month, so it is granted by one.
    const periodEnd = (
      input.renewal ? addMonth(from) : new Date(from.getTime() + (input.periodDays ?? 30) * 86_400_000)
    ).toISOString();
    // A new subscription replaces the codes of one that was switched off.
    const keep = input.renewal && !existing?.autoRenew ? undefined : existing;

    const claimed = await tx
      .insert(schema.notifications)
      .values({
        id: `payment:${input.providerSubId}`,
        userId: input.userId,
        type: "subscription",
        title: "Payment received",
        body: `Your ${PLAN_NAMES[tier]} subscription is active until ${new Date(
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
      tier,
      status: replaced ? "canceled" : "active",
      provider: input.provider,
      providerSubId: input.providerSubId,
      currentPeriodEnd: periodEnd,
      priceNgn: input.priceNgn,
      createdAt: existing?.createdAt ?? nowIso,
      autoRenew: input.renewal ? true : (existing?.autoRenew ?? false),
      providerSubscriptionCode: keep?.providerSubscriptionCode ?? null,
      providerEmailTokenEnc: keep?.providerEmailTokenEnc ?? null,
      providerCustomerCode:
        input.renewal?.customerCode ?? existing?.providerCustomerCode ?? null,
      nextChargeAt: input.renewal
        ? nextMonthlyCharge(new Date(input.renewal.paidAt ?? now)).toISOString()
        : (existing?.nextChargeAt ?? null),
    };
    if (existing) {
      await tx.update(schema.subscriptions).set(row).where(eq(schema.subscriptions.id, existing.id));
    } else {
      await tx.insert(schema.subscriptions).values(row);
    }
    // Changing plan: the others are not charged again. Their paid days stay.
    // The provider is told after this commits, and again until it has heard.
    if (input.checkout) {
      for (const other of others.filter((r) => r.status !== "canceled")) {
        await tx
          .update(schema.subscriptions)
          .set({ status: "canceled" })
          .where(eq(schema.subscriptions.id, other.id));
        await writeAudit({
          actorId: input.userId,
          action: "subscription.plan_change",
          targetType: "subscription",
          targetId: other.id,
          before: { tier: other.tier, status: other.status },
          after: { tier: other.tier, status: "canceled", replacedBy: tier },
        });
      }
    }
    if (roleTiers.includes(tier)) await grantPaidRole(tx, input.userId);
    return toSub(row);
  });
}

type Row = typeof schema.subscriptions.$inferSelect;

async function emailOf(userId: string): Promise<string | null> {
  return (
    (
      await db
        .select({ email: schema.user.email })
        .from(schema.user)
        .where(eq(schema.user.id, userId))
    )[0]?.email ?? null
  );
}

/**
 * Stops the provider charging this member. Throws `RenewalError` and leaves the
 * rows alone if the provider cannot be told: never say renewal is off when it
 * is not.
 */
export async function stopRenewal(
  userId: string,
  actorId: string | null = null,
): Promise<void> {
  const rows = await db
    .select()
    .from(schema.subscriptions)
    .where(
      and(eq(schema.subscriptions.userId, userId), eq(schema.subscriptions.autoRenew, true)),
    );
  if (rows.length === 0) return;
  const email = await emailOf(userId);
  if (!email) return;
  for (const row of rows) await stopAtProvider(row, email);
  await markRenewalOff(rows, actorId);
}

/** Records on our side that the provider will not charge these rows again. */
async function markRenewalOff(rows: Row[], actorId: string | null): Promise<void> {
  for (const row of rows) {
    const changed = await db
      .update(schema.subscriptions)
      .set({ autoRenew: false, nextChargeAt: null })
      .where(
        and(eq(schema.subscriptions.id, row.id), eq(schema.subscriptions.autoRenew, true)),
      )
      .returning({ id: schema.subscriptions.id });
    if (changed.length === 0) continue;
    await writeAudit({
      actorId,
      action: "subscription.renewal_off",
      targetType: "subscription",
      targetId: row.id,
      before: { autoRenew: true },
      after: { autoRenew: false },
    });
  }
}

/** Deleted accounts whose renewal could not be stopped when they left. */
export async function stopRenewalsForDeletedUsers(): Promise<{ failed: number }> {
  const gone = await db
    .selectDistinct({ userId: schema.subscriptions.userId })
    .from(schema.subscriptions)
    .innerJoin(schema.user, eq(schema.user.id, schema.subscriptions.userId))
    .where(and(eq(schema.subscriptions.autoRenew, true), isNotNull(schema.user.deletedAt)));
  let failed = 0;
  for (const { userId } of gone) {
    await stopRenewal(userId).catch((err) => {
      console.error("renewal not stopped for a deleted account", userId, (err as Error).message);
      failed += 1;
    });
  }
  return { failed };
}

/**
 * The plans being charged every month. A second subscription for the same one
 * would charge the same card twice. A declined one does not count: checkout
 * switches it off and starts again.
 */
export async function renewingTiers(userId: string): Promise<TierId[]> {
  const rows = await db
    .select({ tier: schema.subscriptions.tier })
    .from(schema.subscriptions)
    .where(
      and(
        eq(schema.subscriptions.userId, userId),
        eq(schema.subscriptions.autoRenew, true),
        eq(schema.subscriptions.status, "active"),
      ),
    );
  return rows.map((r) => r.tier as TierId);
}

/**
 * The viewer's cancel, which is also "Turn off automatic renewal". Access stays
 * until the paid period ends, which is what the terms promise;
 * `lapseEndedSubscriptions` takes it away after that.
 */
export async function cancelSubscription(userId: string): Promise<void> {
  await stopRenewal(userId, userId);
  // A declined row is left to run its 3 days out.
  await db
    .update(schema.subscriptions)
    .set({ status: "canceled" })
    .where(
      and(
        eq(schema.subscriptions.userId, userId),
        eq(schema.subscriptions.status, "active"),
      )
    );
}

/* ------------------------------------------------------------------ */
/* What the provider reports                                          */
/* ------------------------------------------------------------------ */

/**
 * Whose charge is it, when the payment carries no account id (a renewal). By the
 * provider's customer code we stored from their own first payment, never by an
 * email address in the delivery.
 */
async function findSubscriber(customerCode?: string): Promise<string | null> {
  if (!customerCode) return null;
  const byCode = (
    await db
      .select({ userId: schema.subscriptions.userId })
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.providerCustomerCode, customerCode))
      .orderBy(
        desc(schema.subscriptions.autoRenew),
        sql`${schema.subscriptions.currentPeriodEnd}::timestamptz desc`,
      )
      .limit(1)
  )[0];
  return byCode?.userId ?? null;
}

/**
 * A successful charge, from the callback or the webhook: decided here so the two
 * cannot differ. Null when it grants nothing (a shop order, an amount under the
 * price, nobody to give it to).
 */
export async function settlePayment(
  payment: VerificationResult,
  providerId: "paystack" | "mock",
): Promise<Subscription | null> {
  if (payment.status !== "success") return null;
  const onPlan = parsePlanName(payment.planName) !== null;
  const tier = grantFor(payment);
  const userId =
    payment.userId ??
    (onPlan ? await findSubscriber(payment.customerCode) : null);
  if (!tier || !userId) {
    // Money arrived for something we will not grant: it has to be refunded by hand.
    if (payment.plan || payment.planName) {
      console.error("paid plan not granted", payment.reference, payment.plan ?? payment.planName);
    }
    return null;
  }
  const sub = await upsertFromPayment({
    userId,
    provider: providerId,
    providerSubId: payment.reference,
    priceNgn: payment.amountNgn,
    periodDays: tier.periodDays,
    tier: tier.id as Exclude<TierId, "free">,
    // A renewal has a reference of its own, whatever metadata it carries.
    checkout: payment.checkoutRef === payment.reference,
    renewal: onPlan
      ? { customerCode: payment.customerCode, paidAt: payment.paidAt }
      : undefined,
  });
  await stopReplacedRenewals(userId);
  if (onPlan) await releaseCheckout(userId);
  emit(`user:${userId}:notification`, { type: "subscription", sub });
  return sub;
}

async function rowByCode(code: string): Promise<Row | undefined> {
  return (
    await db
      .select()
      .from(schema.subscriptions)
      .where(eq(schema.subscriptions.providerSubscriptionCode, code))
      .limit(1)
  )[0];
}

/**
 * The row an event is about: by its code, else the customer's row with no code
 * yet. A late event for a subscription already replaced must not touch the new
 * one, so the fallback is refused while another subscription is charging.
 */
async function rowFor(
  sub: { code: string; customerCode?: string; planName?: string },
  providerId: "paystack" | "mock",
) {
  const tier = parsePlanName(sub.planName)?.tier.id;
  const byCode = await rowByCode(sub.code);
  if (byCode) return byCode;
  const userId = await findSubscriber(sub.customerCode);
  if (!userId) return undefined;
  const row = (
    await db
      .select()
      .from(schema.subscriptions)
      .where(
        and(
          eq(schema.subscriptions.userId, userId),
          eq(schema.subscriptions.autoRenew, true),
          isNull(schema.subscriptions.providerSubscriptionCode),
          tier && tier !== "free" ? eq(schema.subscriptions.tier, tier) : undefined,
        ),
      )
      .orderBy(sql`${schema.subscriptions.currentPeriodEnd}::timestamptz desc`)
      .limit(1)
  )[0];
  if (!row || (await anotherCharging(providerId, sub.customerCode!, sub.code))) return undefined;
  return row;
}

/** `not_ready` means the payment has not landed yet: ask the provider to send it again. */
export type EventOutcome = "done" | "ignored" | "not_ready";

async function subscriptionCreated(
  event: WebhookEvent,
  providerId: "paystack" | "mock",
): Promise<EventOutcome> {
  const sent = event.subscription;
  const plan = parsePlanName(sent?.planName);
  if (!sent || !plan) return "ignored";
  const tier = plan.tier.id as Exclude<TierId, "free">;
  // The provider's record, not the delivery: a late event for a subscription
  // already switched off changes nothing. It also carries the email token.
  const now = await providerFor(providerId).getSubscription(sent.code);
  if (now.status && now.status !== "active") return "ignored";

  // No row knows this customer until their first charge has landed.
  const userId = await findSubscriber(sent.customerCode);
  const byCode = await rowByCode(sent.code);
  if (!userId && !byCode) return "not_ready";
  const row =
    byCode ??
    (
      await db
        .select()
        .from(schema.subscriptions)
        .where(
          and(
            eq(schema.subscriptions.userId, userId!),
            eq(schema.subscriptions.tier, tier),
            inArray(schema.subscriptions.status, [...RUNNING]),
            endsAfter(new Date().toISOString()),
          ),
        )
        .orderBy(sql`${schema.subscriptions.currentPeriodEnd}::timestamptz desc`)
        .limit(1)
    )[0];
  if (!row) return "not_ready";

  const extra = { code: sent.code, emailToken: now.emailToken ?? sent.emailToken };
  // Reported after they had already moved to another plan.
  if (row.status === "canceled") {
    const moved = (await renewingTiers(row.userId)).some((t) => t !== row.tier) ||
      (await runningRows(row.userId)).some((r) => r.tier !== row.tier && r.status === "active");
    if (moved) {
      // It may be the new subscription of a payment that has not landed yet,
      // reported first: switching that off would leave no renewal at all.
      if (await checkoutPending(row.userId)) return "not_ready";
      await disableDuplicate(providerId, row, extra);
      return "done";
    }
  }

  // Two first payments made at once leave two subscriptions on one row: the
  // later one is switched off before it can charge a second time.
  const kept = row.providerSubscriptionCode;
  if (row.autoRenew && kept && kept !== sent.code && (await isCharging(providerId, kept))) {
    await disableDuplicate(providerId, row, extra);
    return "done";
  }

  const next = now.nextChargeAt ?? sent.nextChargeAt ?? row.nextChargeAt;
  if (row.providerSubscriptionCode === sent.code && row.autoRenew && row.nextChargeAt === next) {
    return "done";
  }
  // Written only if nobody else has put a code on the row meanwhile.
  const written = await db
    .update(schema.subscriptions)
    .set({
      autoRenew: true,
      status: row.status === "canceled" ? "active" : row.status,
      providerSubscriptionCode: sent.code,
      providerEmailTokenEnc:
        sealToken(now.emailToken ?? sent.emailToken) ??
        (row.providerSubscriptionCode === sent.code ? row.providerEmailTokenEnc : null),
      providerCustomerCode: sent.customerCode ?? row.providerCustomerCode,
      nextChargeAt: next,
    })
    .where(
      and(
        eq(schema.subscriptions.id, row.id),
        kept
          ? eq(schema.subscriptions.providerSubscriptionCode, kept)
          : isNull(schema.subscriptions.providerSubscriptionCode),
      ),
    )
    .returning({ id: schema.subscriptions.id });
  // Lost the race: decide again against what is there now.
  return written.length > 0 ? "done" : subscriptionCreated(event, providerId);
}

async function isCharging(providerId: "paystack" | "mock", code: string): Promise<boolean> {
  const sub = await providerFor(providerId).getSubscription(code);
  return isChargingStatus(sub.status);
}

/** A failure throws, so the webhook answers 500 and the provider sends it again. */
async function disableDuplicate(
  providerId: "paystack" | "mock",
  row: Row,
  extra: { code: string; emailToken?: string },
): Promise<void> {
  if (!extra.emailToken) throw new Error("no email token for a duplicate subscription");
  await providerFor(providerId).disableSubscription({
    code: extra.code,
    emailToken: extra.emailToken,
  });
  await writeAudit({
    actorId: null,
    action: "subscription.duplicate_off",
    targetType: "subscription",
    targetId: row.id,
    before: { secondSubscriptionCharging: true },
    after: { secondSubscriptionCharging: false },
  });
}

async function renewalDeclined(
  event: WebhookEvent,
  providerId: "paystack" | "mock",
): Promise<EventOutcome> {
  const sent = event.subscription;
  if (!sent) return "ignored";
  const row = await rowFor(sent, providerId);
  if (!row || !row.autoRenew || row.status === "canceled") return "ignored";
  const claim = `renewal-failed:${row.id}:${event.invoiceKey ?? row.currentPeriodEnd}`;
  const claimed = await db
    .insert(schema.notifications)
    .values({
      id: claim,
      userId: row.userId,
      type: "subscription",
      title: "Your card was declined",
      body: `${PLAN_NAMES[row.tier as TierId]} did not renew. ${FAILED_CHARGE_SENTENCE} Pay again to carry on.`,
      imageUrl: null,
      linkUrl: "/upgrade",
      readAt: null,
      createdAt: new Date().toISOString(),
    })
    .onConflictDoNothing()
    .returning({ id: schema.notifications.id });
  if (claimed.length === 0) return "done";
  try {
    await db
      .update(schema.subscriptions)
      .set({ status: "past_due" })
      .where(eq(schema.subscriptions.id, row.id));
    const to = await emailOf(row.userId);
    if (to) {
      await sendEmail({
        to,
        ...premiumCardDeclinedEmail({ planName: PLAN_NAMES[row.tier as TierId] }),
      });
    }
  } catch (err) {
    // Release the claim so the redelivery tries again.
    await db.delete(schema.notifications).where(eq(schema.notifications.id, claim));
    throw err;
  }
  return "done";
}

async function renewalEnded(
  event: WebhookEvent,
  providerId: "paystack" | "mock",
): Promise<EventOutcome> {
  const sent = event.subscription;
  const row = sent && (await rowFor(sent, providerId));
  if (!row) return "ignored";
  if (!row.autoRenew) return "done";
  const after = {
    autoRenew: false,
    nextChargeAt: null,
    // A declined row keeps its 3 days.
    status: row.status === "active" ? ("canceled" as const) : row.status,
  };
  await db.update(schema.subscriptions).set(after).where(eq(schema.subscriptions.id, row.id));
  await writeAudit({
    actorId: null,
    action: "subscription.renewal_off",
    targetType: "subscription",
    targetId: row.id,
    before: { autoRenew: true, status: row.status },
    after: { autoRenew: false, status: after.status },
  });
  return "done";
}

/** Every webhook event, after its signature was checked. Twice is the same as once. */
export async function applyProviderEvent(
  event: WebhookEvent,
  providerId: "paystack" | "mock",
): Promise<EventOutcome> {
  switch (event.event) {
    case "charge.success": {
      // A renewal may name only the plan code; the transaction has the name.
      const payment =
        event.planCode && !event.planName
          ? await providerFor(providerId).verify(event.reference)
          : event;
      return (await settlePayment(payment, providerId)) ? "done" : "ignored";
    }
    case "subscription.create":
      return subscriptionCreated(event, providerId);
    case "invoice.payment_failed":
      return renewalDeclined(event, providerId);
    case "subscription.not_renew":
    case "subscription.disable":
      return renewalEnded(event, providerId);
    default:
      return "ignored";
  }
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
 * Left alone: staff and creators, anybody with no subscription row and anybody
 * an admin gave Premium by hand. A renewal that lapsed is also switched off at
 * the provider, so nobody is charged for Premium they no longer have.
 */
export async function lapseEndedSubscriptions(
  now = new Date(),
): Promise<{ ended: number; demoted: number }> {
  const nowIso = now.toISOString();
  await closeEarlierRevokes(nowIso);

  // A declined row ends like any other once its 3 days are over.
  const lapsing = await db
    .select({ id: schema.subscriptions.id, status: schema.subscriptions.status })
    .from(schema.subscriptions)
    .where(
      and(inArray(schema.subscriptions.status, ["active", "past_due"]), endedBy(nowIso)),
    );
  const ended: string[] = [];
  const endedUsers = new Set<string>();
  for (const { id, status } of lapsing) {
    const changed = await db
      .update(schema.subscriptions)
      .set({ status: "canceled" })
      .where(and(eq(schema.subscriptions.id, id), endedBy(nowIso)))
      .returning({ id: schema.subscriptions.id, userId: schema.subscriptions.userId });
    if (changed.length === 0) continue;
    ended.push(id);
    endedUsers.add(changed[0]!.userId);
    await writeAudit({
      actorId: null,
      action: "subscription.lapse",
      targetType: "subscription",
      targetId: id,
      before: { status },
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
        endedBy(nowIso),
      )
    );

  await stopReplacedRenewals();

  let demoted = 0;
  for (const { userId } of held) {
    if (await demoteIfUnpaid(userId)) demoted += 1;
  }
  // Fewer devices once a plan that allowed more has ended.
  // A plan that was cancelled or replaced ends without changing status, so the
  // devices it allowed are found by who is still signed in on more than one.
  const spare = await db
    .select({ userId: schema.session.userId })
    .from(schema.session)
    .innerJoin(schema.subscriptions, eq(schema.subscriptions.userId, schema.session.userId))
    .where(and(inArray(schema.subscriptions.tier, manyDeviceTiers), endedBy(nowIso)))
    .groupBy(schema.session.userId)
    .having(sql`count(distinct ${schema.session.id}) > 1`);
  for (const userId of new Set([...endedUsers, ...spare.map((s) => s.userId)])) {
    await trimSessions(userId);
  }
  return { ended: ended.length, demoted };
}

/**
 * A canceled row still marked renewing is one that lapsed or was replaced by
 * another plan: the provider has to be told. Retried on every payment and every
 * run of the lapse job until it has been.
 */
async function stopReplacedRenewals(userId?: string): Promise<void> {
  const rows = await db
    .select()
    .from(schema.subscriptions)
    .where(
      and(
        eq(schema.subscriptions.status, "canceled"),
        eq(schema.subscriptions.autoRenew, true),
        userId ? eq(schema.subscriptions.userId, userId) : undefined,
      ),
    );
  for (const row of rows) {
    // The same plan running and renewing again: stopping by plan would stop that too.
    if ((await renewingTiers(row.userId)).includes(row.tier as TierId)) continue;
    const email = await emailOf(row.userId);
    if (!email) continue;
    try {
      await stopAtProvider(row, email, row.tier as TierId);
    } catch (err) {
      // Nothing listed means there is nothing left to charge.
      if (!(err instanceof RenewalError && err.code === "RENEWAL_NOT_READY")) {
        console.error("renewal not stopped for a replaced subscription", row.id, (err as Error).message);
        continue;
      }
    }
    await markRenewalOff([row], null);
  }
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
      autoRenew: schema.subscriptions.autoRenew,
      nextChargeAt: schema.subscriptions.nextChargeAt,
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
      planName: PLAN_NAMES[r.tier as TierId],
      status: r.status as Subscription["status"],
      provider: r.provider as Subscription["provider"],
      providerSubId: r.providerSubId,
      currentPeriodEnd: r.currentPeriodEnd,
      priceNgn: r.priceNgn,
      createdAt: r.createdAt,
      autoRenew: r.autoRenew,
      nextChargeAt: r.autoRenew ? r.nextChargeAt : null,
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
  // Through `toSub`: this goes into the audit log, which must not hold the token.
  return row ? toSub(row) : null;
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

  // Ending access must also end the charging, or they pay for nothing.
  await stopRenewal(row.userId);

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
  await trimSessions(row.userId);

  return toSub({
    ...row,
    status: "canceled",
    currentPeriodEnd: ended,
    autoRenew: false,
    nextChargeAt: null,
  });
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

  if (roleTiers.includes(row.tier as Exclude<TierId, "free">)) {
    await grantPaidRole(db, row.userId);
  }

  return toSub({ ...row, status: "active", currentPeriodEnd: newEnd });
}
