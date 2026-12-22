import { sql } from "drizzle-orm";

import { schema } from "@/lib/db";

/**
 * When a subscription has run out, decided once.
 *
 * One rule (owner, 22 December 2026): when the monthly charge does not arrive
 * or fails, the member keeps Premium for 3 days past the paid period, then it
 * ends. That covers a row that renews (the charge lands some hours into the day
 * it is due) and a declined card (`past_due`), whether or not renewal has since
 * been switched off. Everything else ends on its date.
 */
export const FAILED_CHARGE_GRACE_DAYS = 3;

// A function, so importing this file never reads the schema.
const paidThrough = () => sql`${schema.subscriptions.currentPeriodEnd}::timestamptz + case
  when ${schema.subscriptions.status} = 'past_due'
    or (${schema.subscriptions.autoRenew} and ${schema.subscriptions.status} = 'active')
  then make_interval(days => ${sql.raw(String(FAILED_CHARGE_GRACE_DAYS))})
  else interval '0' end`;

/**
 * `current_period_end` is a text column, so it is compared as a time, never as
 * a string: "2026-12-22 10:00:00+00" and "2026-12-22T09:00:00Z" sort wrongly
 * as text.
 */
export const endsAfter = (iso: string) => sql`${paidThrough()} > ${iso}::timestamptz`;

export const endedBy = (iso: string) => sql`${paidThrough()} <= ${iso}::timestamptz`;

/**
 * One calendar month on, which is how a monthly plan is billed. A day past the
 * month's end lands on its last day.
 */
export function addMonth(from: Date): Date {
  const next = new Date(from);
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(from.getUTCDate(), last));
  return next;
}

/** Paystack bills anything started after the 28th on the 28th. */
export function nextMonthlyCharge(paidAt: Date): Date {
  const from = new Date(paidAt);
  if (from.getUTCDate() > 28) from.setUTCDate(28);
  return addMonth(from);
}
