import { sql } from "drizzle-orm";

import { schema } from "@/lib/db";

/**
 * `current_period_end` is a text column, so it is compared as a time, never as
 * a string: "2026-12-22 10:00:00+00" and "2026-12-22T09:00:00Z" sort wrongly
 * as text.
 */
export const endsAfter = (iso: string) =>
  sql`${schema.subscriptions.currentPeriodEnd}::timestamptz > ${iso}::timestamptz`;

export const endedBy = (iso: string) =>
  sql`${schema.subscriptions.currentPeriodEnd}::timestamptz <= ${iso}::timestamptz`;
