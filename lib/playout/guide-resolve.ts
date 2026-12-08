/**
 * Which rows the guide shows for a stretch of time: the one decision, made once
 * and called by every reader (the API, the schedule page, the landing grid, the
 * app). Pure, so it is tested without a database.
 *
 * THE RULE
 *   A published item is real: somebody's playout said it airs. So wherever the
 *   main channel has published a window that covers a moment, the weekly grid
 *   (the standing rotation, a plan rather than a fact) is dropped for that
 *   moment and the published items are shown in its place. Where nothing has
 *   been published, the grid shows exactly as it did before. Dated rows
 *   (episode premieres, scheduled streams, matches) are untouched either way.
 *
 *   Coverage is by moment, not by day, and is the union of every published
 *   window. A grid row is dropped when its start falls inside coverage.
 *
 *   The website's schedule editor and the plugin's two-way sync have no window to
 *   publish, so each programme they write marks its channel day (Africa/Lagos)
 *   as a published window of exactly that day (`coverDays` in schedule-store.ts).
 *   A day touched that way shows the listed programmes, or nothing when it lists
 *   none, until an admin hands the day back to the weekly rotation.
 */
export interface Range {
  /** ISO, inclusive. */
  from: string;
  /** ISO, exclusive. */
  to: string;
}

export interface PublishedItem {
  itemId: string;
  title: string;
  subtitle: string;
  kind: "file" | "live";
  startsAt: string;
  endsAt: string;
}

/** True when `iso` falls inside any covered range. */
export function isCovered(iso: string, coverage: Range[]): boolean {
  const t = Date.parse(iso);
  return coverage.some((r) => t >= Date.parse(r.from) && t < Date.parse(r.to));
}

/** Merge touching or overlapping ranges, so coverage is small and ordered. */
export function mergeRanges(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && Date.parse(r.from) <= Date.parse(last.to)) {
      if (Date.parse(r.to) > Date.parse(last.to)) last.to = r.to;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

export interface GuideRow {
  kind: string;
  airsAt: string;
}

/**
 * @param grid       the materialised weekly grid rows for the window
 * @param published  published items whose start is inside the window
 * @param coverage   published windows touching the window
 * @param toRow      how a published item becomes a row of the caller's shape
 */
export function resolveGuide<R extends GuideRow, P extends PublishedItem>(
  grid: R[],
  published: P[],
  coverage: Range[],
  toRow: (p: P) => R,
): R[] {
  const kept = grid.filter((g) => !isCovered(g.airsAt, coverage));
  const real = published.filter((p) => isCovered(p.startsAt, coverage)).map(toRow);
  return [...kept, ...real];
}
