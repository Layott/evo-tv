import { zonedToUtc } from "@/lib/epg/grid";

/**
 * The maths of the channel schedule editor, kept free of the database and the
 * screen so the editor, the routes and the tests share one answer.
 */
export interface EditorItem {
  id: string;
  start: string;
  end: string;
}

/** How long a programme plays: the in/out span of the file, `out` 0 meaning to the end. */
export function playedMs(durationMs: number, inPointMs: number, outPointMs: number): number {
  const out = outPointMs > 0 ? Math.min(outPointMs, durationMs) : durationMs;
  return Math.max(0, out - Math.max(0, inPointMs));
}

/** Keep In and Out inside the file: In below the length, Out after In and not past the end (0 = to the end). */
export function clampInOut(durationMs: number, inPointMs: number, outPointMs: number): { inPointMs: number; outPointMs: number } {
  const i = Math.min(Math.max(0, Math.floor(inPointMs)), Math.max(0, durationMs - 1));
  let o = Math.max(0, Math.floor(outPointMs));
  if (o >= durationMs) o = 0; // out at or past the end is the same as "to the end"
  if (o !== 0 && o <= i) o = 0;
  return { inPointMs: i, outPointMs: o };
}

/** The next programme starts when the latest one on the day ends; with none, at the start of the day. */
export function defaultNextStart(dayItems: EditorItem[], dayStartIso: string): string {
  let latest = Date.parse(dayStartIso);
  for (const it of dayItems) latest = Math.max(latest, Date.parse(it.end));
  return new Date(latest).toISOString();
}

/**
 * Chain times: from the item at `fromId` onward (by start), each programme
 * starts when the one before it ends and keeps its own length. Returns only the
 * items that move.
 */
export function chainFrom(dayItems: EditorItem[], fromId: string): { id: string; start: string; end: string }[] {
  const sorted = [...dayItems].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const idx = sorted.findIndex((i) => i.id === fromId);
  if (idx < 0) return [];
  const moved: { id: string; start: string; end: string }[] = [];
  let cursor = Date.parse(sorted[idx].end);
  for (let i = idx + 1; i < sorted.length; i++) {
    const it = sorted[i];
    const len = Date.parse(it.end) - Date.parse(it.start);
    const start = cursor;
    cursor = start + len;
    if (start !== Date.parse(it.start)) moved.push({ id: it.id, start: new Date(start).toISOString(), end: new Date(cursor).toISOString() });
  }
  return moved;
}

/** The [start, end) UTC instants of a channel day given as YYYY-MM-DD. Null for a bad date. */
export function dayBounds(dateKey: string): { start: string; end: string } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const start = zonedToUtc(y, mo, d, 0);
  if (Number.isNaN(start.getTime())) return null;
  const next = new Date(Date.UTC(y, mo - 1, d + 1));
  const end = zonedToUtc(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), 0);
  return { start: start.toISOString(), end: end.toISOString() };
}

/** Move a programme from one channel day to another, keeping its time of day. */
export function shiftToDay(
  item: { start: string; end: string },
  fromDate: string,
  toDate: string,
): { start: string; end: string } | null {
  const a = dayBounds(fromDate);
  const b = dayBounds(toDate);
  if (!a || !b) return null;
  const delta = Date.parse(b.start) - Date.parse(a.start);
  return {
    start: new Date(Date.parse(item.start) + delta).toISOString(),
    end: new Date(Date.parse(item.end) + delta).toISOString(),
  };
}

/** YYYY-MM-DD days from `from` to `to` inclusive, at most `cap`. */
export function dayRange(from: string, to: string, cap = 62): string[] {
  const out: string[] = [];
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(from);
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(to);
  if (!a || !b) return out;
  const start = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const end = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  for (let t = start; t <= end && out.length < cap; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** "S1E3 - Title" as the guide words an episode. */
export function episodeSubtitle(seasonNumber: number, episodeNumber: number, title: string): string {
  return `S${seasonNumber}E${episodeNumber}${title ? ` - ${title}` : ""}`;
}
