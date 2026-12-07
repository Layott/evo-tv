import { arrayContains, type AnyColumn, type SQL } from "drizzle-orm";

import { isPillar } from "@/lib/pillars";

/**
 * The one SQL for "rows under this pillar".
 *
 * A programme can sit under several pillars, so a filter matches a row whose
 * `pillars` list CONTAINS the pillar (Postgres `@>`), never one whose single
 * `pillar` equals it. Every route and query that filters by pillar calls this;
 * a programme with two pillars then appears under both filters.
 *
 * Returns undefined for "all", nothing, or a name that is not a pillar, so it
 * can sit straight inside `and(...)`.
 */
export function pillarFilter(column: AnyColumn, pillar: unknown): SQL | undefined {
  if (!isPillar(pillar)) return undefined;
  return arrayContains(column, [pillar]);
}
