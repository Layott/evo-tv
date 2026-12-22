import { sql } from "drizzle-orm";

import { schema } from "@/lib/db";

/**
 * When a subscription has run out, decided once.
 *
 * A row that renews gets a few days past its end date: the charge arrives some
 * hours into the day it is due, and without the slack a member would lose
 * Premium in between. A declined card (`past_due`) gets a week to be fixed
 * (the provider tries again only at the next monthly date, so it cannot be left
 * open for ever). Rows that do not renew get none.
 */
export const RENEWAL_GRACE_DAYS = 3;
export const PAST_DUE_GRACE_DAYS = 7;

// A function, so importing this file never reads the schema.
const paidThrough = () => sql`${schema.subscriptions.currentPeriodEnd}::timestamptz + case
  when ${schema.subscriptions.autoRenew} and ${schema.subscriptions.status} = 'active' then make_interval(days => ${sql.raw(String(RENEWAL_GRACE_DAYS))})
  when ${schema.subscriptions.autoRenew} and ${schema.subscriptions.status} = 'past_due' then make_interval(days => ${sql.raw(String(PAST_DUE_GRACE_DAYS))})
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
