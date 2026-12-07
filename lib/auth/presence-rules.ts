/** One presence write per user per this many milliseconds. */
export const PRESENCE_TOUCH_MS = 5 * 60 * 1000;

/** Pure decision: is the stored "last seen" old enough to write a new one. */
export function shouldTouch(
  lastSeen: Date | null | undefined,
  now: Date,
  windowMs: number = PRESENCE_TOUCH_MS,
): boolean {
  if (!lastSeen) return true;
  const t = lastSeen.getTime();
  if (Number.isNaN(t)) return true;
  return now.getTime() - t >= windowMs;
}

/** The later of two timestamps (ISO or any Date-parsable), as ISO. Null if neither. */
export function newestIso(
  a: string | null | undefined,
  b: string | null | undefined,
): string | null {
  const ta = a ? new Date(a).getTime() : NaN;
  const tb = b ? new Date(b).getTime() : NaN;
  const ok = [ta, tb].filter((n) => !Number.isNaN(n));
  if (ok.length === 0) return null;
  return new Date(Math.max(...ok)).toISOString();
}
