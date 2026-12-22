import type { ReviewSummary } from "./types";

/**
 * The one place an average and a count are worked out (R90, models rule).
 *
 * Callers pass the counts of visible reviews per star. Hidden reviews never
 * reach this: the query that builds the counts excludes them.
 */
export function summarize(counts: ReadonlyArray<{ rating: number; n: number }>): ReviewSummary {
  const distribution: ReviewSummary["distribution"] = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
  let count = 0;
  let total = 0;
  for (const { rating, n } of counts) {
    if (!Number.isInteger(rating) || rating < 1 || rating > 5 || n <= 0) continue;
    distribution[String(rating) as keyof typeof distribution] += n;
    count += n;
    total += rating * n;
  }
  return { average: count === 0 ? null : Math.round((total / count) * 10) / 10, count, distribution };
}

/** `summarize` for many things at once: the rows carry one count per thing per star. */
export function summarizeByTarget(
  rows: ReadonlyArray<{ targetId: string; rating: number; n: number }>,
): Map<string, ReviewSummary> {
  const byTarget = new Map<string, Array<{ rating: number; n: number }>>();
  for (const row of rows) {
    const counts = byTarget.get(row.targetId);
    if (counts) counts.push(row);
    else byTarget.set(row.targetId, [row]);
  }
  return new Map([...byTarget].map(([id, counts]) => [id, summarize(counts)]));
}

/** Sort order: best average first, more reviews first on a tie, nothing reviewed last. */
export function byRating(
  a: { rating: number | null; ratingCount: number },
  b: { rating: number | null; ratingCount: number },
): number {
  return (b.rating ?? 0) - (a.rating ?? 0) || b.ratingCount - a.ratingCount;
}
