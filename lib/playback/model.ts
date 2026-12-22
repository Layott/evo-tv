/**
 * The rules of playing on a screen, decided here and nowhere else. Safe to import in the browser.
 *
 * How many screens an account has is its plan's device count (`lib/plans/model`).
 */

/** How often a player that is playing refreshes its screen. */
export const SEAT_BEAT_MS = 20_000;
/** A screen not refreshed for this long is free again. */
export const SEAT_STALE_MS = 60_000;

/** A player that stops waits this long before freeing the screen, so a remount or a source change keeps it. */
export const SEAT_RELEASE_AFTER_MS = 1_000;

/**
 * A screen is one device, so every player and tab in a browser shares it. It is freed only when no other one is
 * still playing: `holders` is each playing player's last refresh time.
 */
export function otherScreenHolders(holders: Record<string, number>, self: string, now: number): boolean {
  return Object.entries(holders).some(([id, at]) => id !== self && at > now - SEAT_STALE_MS);
}

export const SCREEN_LIMIT = "SCREEN_LIMIT";

export function screenLimitMessage(limit: number): string {
  return limit === 1
    ? "You are already watching on 1 screen. Stop it to watch here."
    : `You are already watching on ${limit} screens. Stop one to watch here.`;
}

/** Where the account code may sit, as percentages of the picture, clear of the live badge and the control bar. */
export const MARK_SPOTS: ReadonlyArray<{ top: number; left: number }> = [
  { top: 16, left: 6 },
  { top: 16, left: 72 },
  { top: 34, left: 40 },
  { top: 52, left: 8 },
  { top: 52, left: 70 },
  { top: 68, left: 38 },
];

/** The next spot, never the one it is on. `random` is in [0, 1). */
export function nextMarkSpot(current: number, random: number): number {
  return (current + 1 + Math.floor(random * (MARK_SPOTS.length - 1))) % MARK_SPOTS.length;
}

/** The code moves every 20 to 40 seconds. */
export const nextMarkDelayMs = (random: number): number => 20_000 + Math.floor(random * 20_001);
