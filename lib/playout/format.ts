import { dayBounds } from "./editor";

/**
 * How the schedule screens write and read times. The channel is programmed in
 * Lagos time (UTC+1, no daylight saving), so a typed "20:30" on a channel day
 * means 20:30 there, whatever zone the admin's browser is in.
 */
const LAGOS = "Africa/Lagos";

/** 1440000 -> "24:00", 3725000 -> "1:02:05". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** "24:00", "1:02:05", "90" (seconds) -> milliseconds. Null when it is not a time. */
export function parseDuration(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const parts = t.split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d{1,3}$/.test(p))) return null;
  const n = parts.map(Number);
  if (n.length > 1 && n.slice(1).some((x) => x > 59)) return null;
  const seconds = n.length === 1 ? n[0] : n.length === 2 ? n[0] * 60 + n[1] : n[0] * 3600 + n[1] * 60 + n[2];
  return seconds * 1000;
}

/** An ISO instant as "20:30" in channel time. */
export function clockInChannel(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: LAGOS, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/** A channel day (YYYY-MM-DD) plus "HH:MM" (or "HH:MM:SS") as an ISO instant. Null when either is not valid. */
export function channelTimeToIso(dateKey: string, clock: string): string | null {
  const b = dayBounds(dateKey);
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(clock.trim());
  if (!b || !m) return null;
  const [h, min, sec] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
  if (h > 47 || min > 59 || sec > 59) return null;
  return new Date(Date.parse(b.start) + ((h * 60 + min) * 60 + sec) * 1000).toISOString();
}

/** The channel day an instant falls on. */
export function channelDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: LAGOS, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

export function addDays(dateKey: string, n: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
