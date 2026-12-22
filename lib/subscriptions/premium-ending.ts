import "server-only";
import { and, eq, gt, lte } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { sendEmail } from "@/lib/email";
import { premiumEndingEmail } from "@/lib/email/messages";

/**
 * "We email you 3 days before Premium ends." The pages promise it; this keeps it.
 *
 * Run by /api/cron/reminders every 15 minutes. One send per subscription per
 * period: the notification row's id is the claim, so only the run that inserts
 * it sends. A failed email releases the claim for the next run.
 */

export const REMINDER_DAYS = 3;

export interface EndingSubscription {
  id: string;
  userId: string;
  email: string;
  tier: string;
  status: string;
  priceNgn: number;
  currentPeriodEnd: string;
}

export interface ReminderStore {
  candidates(now: Date): Promise<EndingSubscription[]>;
  /** True only for the caller that created the row. */
  claim(id: string, userId: string, endsOn: string): Promise<boolean>;
  release(id: string): Promise<void>;
  send(sub: EndingSubscription, endsOn: string): Promise<void>;
}

export function isDueForReminder(sub: EndingSubscription, now: Date): boolean {
  const left = new Date(sub.currentPeriodEnd).getTime() - now.getTime();
  return (
    sub.tier === "premium" &&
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
        priceNgn: schema.subscriptions.priceNgn,
        currentPeriodEnd: schema.subscriptions.currentPeriodEnd,
      })
      .from(schema.subscriptions)
      .innerJoin(schema.user, eq(schema.user.id, schema.subscriptions.userId))
      .where(
        and(
          eq(schema.subscriptions.status, "active"),
          gt(schema.subscriptions.currentPeriodEnd, now.toISOString()),
          lte(schema.subscriptions.currentPeriodEnd, horizon.toISOString()),
        ),
      );
  },
  async claim(id, userId, endsOn) {
    const rows = await db
      .insert(schema.notifications)
      .values({
        id,
        userId,
        type: "subscription",
        title: `Premium ends on ${endsOn}`,
        body: "Nothing is charged automatically. Pay again to keep it.",
        imageUrl: null,
        linkUrl: "/upgrade",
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
  async send(sub, endsOn) {
    const mail = premiumEndingEmail({ endsOn, priceNgn: sub.priceNgn });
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
    const id = `premium-ending:${sub.id}:${sub.currentPeriodEnd}`;
    const endsOn = new Date(sub.currentPeriodEnd).toLocaleDateString("en-NG", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Africa/Lagos",
    });
    if (!(await store.claim(id, sub.userId, endsOn))) continue;
    try {
      await store.send(sub, endsOn);
      sent += 1;
    } catch (err) {
      console.error("premium-ending email failed", sub.id, err);
      await store.release(id);
      failed += 1;
    }
  }
  return { sent, failed };
}
