import "server-only";
import { and, eq, isNull, or, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { premiumEndingEmail, premiumRenewalEmail } from "@/lib/email/messages";
import { getTier } from "@/lib/api/tiers";
import { PAID_TIERS, PLAN_NAMES, type TierId } from "@/lib/plans/model";
import { endedBy, endsAfter } from "@/lib/subscriptions/period";

/**
 * "We email you 3 days before your card is charged, or before Premium ends."
 * The pages promise it; this keeps it.
 *
 * Run by /api/cron/reminders every 15 minutes. One send per subscription per
 * period or charge: the notification row's id is the claim, so only the run that inserts
 * it sends. A failed email releases the claim for the next run.
 */

export const REMINDER_DAYS = 3;

export interface EndingSubscription {
  id: string;
  userId: string;
  email: string;
  tier: string;
  status: string;
  currentPeriodEnd: string;
  autoRenew?: boolean;
  nextChargeAt?: string | null;
  /** What the last charge was: a member who renews keeps that price. */
  priceNgn?: number;
}

/** The day that matters: the charge when it renews, the end when it does not. */
const dueAt = (sub: EndingSubscription) =>
  sub.autoRenew ? (sub.nextChargeAt ?? sub.currentPeriodEnd) : sub.currentPeriodEnd;

export interface ReminderStore {
  candidates(now: Date): Promise<EndingSubscription[]>;
  /** True only for the caller that created the row. */
  claim(id: string, sub: EndingSubscription, on: string): Promise<boolean>;
  release(id: string): Promise<void>;
  send(sub: EndingSubscription, endsOn: string): Promise<void>;
}

export function isDueForReminder(sub: EndingSubscription, now: Date): boolean {
  const left = new Date(dueAt(sub)).getTime() - now.getTime();
  return (
    PAID_TIERS.includes(sub.tier as TierId) &&
    sub.status === "active" &&
    left > 0 &&
    left <= REMINDER_DAYS * 86_400_000
  );
}

const dbStore: ReminderStore = {
  async candidates(now) {
    const horizon = new Date(now.getTime() + REMINDER_DAYS * 86_400_000);
    return db
      .select({
        id: schema.subscriptions.id,
        userId: schema.subscriptions.userId,
        email: schema.user.email,
        tier: schema.subscriptions.tier,
        status: schema.subscriptions.status,
        currentPeriodEnd: schema.subscriptions.currentPeriodEnd,
        autoRenew: schema.subscriptions.autoRenew,
        nextChargeAt: schema.subscriptions.nextChargeAt,
        priceNgn: schema.subscriptions.priceNgn,
      })
      .from(schema.subscriptions)
      .innerJoin(schema.user, eq(schema.user.id, schema.subscriptions.userId))
      .where(
        and(
          eq(schema.subscriptions.status, "active"),
          or(
            and(
              eq(schema.subscriptions.autoRenew, false),
              endsAfter(now.toISOString()),
              endedBy(horizon.toISOString()),
            ),
            and(
              eq(schema.subscriptions.autoRenew, true),
              sql`coalesce(${schema.subscriptions.nextChargeAt}, ${schema.subscriptions.currentPeriodEnd})::timestamptz
                between ${now.toISOString()}::timestamptz and ${horizon.toISOString()}::timestamptz`,
            ),
          ),
          isNull(schema.user.deletedAt),
        ),
      );
  },
  async claim(id, sub, on) {
    const rows = await db
      .insert(schema.notifications)
      .values({
        id,
        userId: sub.userId,
        type: "subscription",
        title: `${PLAN_NAMES[sub.tier as TierId]} ${sub.autoRenew ? "renews" : "ends"} on ${on}`,
        body: sub.autoRenew
          ? "Your card is charged that day. Turn it off any time in Billing."
          : "Nothing is charged automatically. Pay again to keep it.",
        imageUrl: null,
        linkUrl: sub.autoRenew ? "/settings/billing" : "/upgrade",
        readAt: null,
        createdAt: new Date().toISOString(),
      })
      .onConflictDoNothing()
      .returning({ id: schema.notifications.id });
    return rows.length > 0;
  },
  async release(id) {
    await db.delete(schema.notifications).where(eq(schema.notifications.id, id));
  },
  async send(sub, on) {
    // Paying again costs today's price; a renewal charges the member's own.
    const price = getTier(sub.tier as TierId)!.priceNgn;
    const planName = PLAN_NAMES[sub.tier as TierId];
    const mail = sub.autoRenew
      ? premiumRenewalEmail({ chargeOn: on, priceNgn: sub.priceNgn || price, planName })
      : premiumEndingEmail({ endsOn: on, priceNgn: price, planName });
    await sendEmail({ to: sub.email, ...mail });
  },
};

export async function sendPremiumEndingReminders(
  now = new Date(),
  store: ReminderStore = dbStore,
): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  for (const sub of await store.candidates(now)) {
    if (!isDueForReminder(sub, now)) continue;
    const id = `premium-ending:${sub.id}:${dueAt(sub)}`;
    const on = new Date(dueAt(sub)).toLocaleDateString("en-NG", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Africa/Lagos",
    });
    try {
      if (!(await store.claim(id, sub, on))) continue;
      await store.send(sub, on);
      sent += 1;
    } catch (err) {
      console.error("premium-ending reminder failed", sub.id, err);
      await store.release(id).catch(() => {});
      failed += 1;
    }
  }
  return { sent, failed };
}
