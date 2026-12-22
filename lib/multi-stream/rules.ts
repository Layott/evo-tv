/**
 * Multi-stream rules, decided here and nowhere else (owner, 22 December 2026).
 *
 * Safe to import in the browser. The app is a separate repository, so it gets the
 * limits from `GET /api/multi-stream` rather than keeping its own numbers.
 */

export type DeviceClass = "phone" | "desktop";

export const TILE_LIMIT: Record<DeviceClass, number> = { phone: 2, desktop: 4 };

/** The tallest rendition a tile without the focus may pull: the data rule. */
export const BACKGROUND_MAX_HEIGHT = 480;

export const tileLimit = (device: DeviceClass): number => TILE_LIMIT[device];

export const isDeviceClass = (v: unknown): v is DeviceClass => v === "phone" || v === "desktop";

/** Which height cap a tile plays under; null means only the viewer's own entitlement applies. */
export const capHeightFor = (focused: boolean): number | null => (focused ? null : BACKGROUND_MAX_HEIGHT);

/**
 * The same playback URL with a height cap for our own master playlist. The cap only
 * removes rungs, so it needs no signature. Any other URL comes back unchanged.
 */
export function cappedPlaybackUrl(url: string, maxHeight: number = BACKGROUND_MAX_HEIGHT): string {
  if (!url.includes("/api/hls/")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}max=${maxHeight}`;
}

/** The highest hls.js level index allowed under the cap, or -1 for no cap. */
export function capLevelIndex(heights: number[], maxHeight: number | null): number {
  if (maxHeight === null || heights.length < 2) return -1;
  let best = -1;
  heights.forEach((h, i) => {
    if (h > 0 && h <= maxHeight && (best === -1 || h >= heights[best]!)) best = i;
  });
  if (best !== -1) return best;
  // Every rung is above the cap: hold to the smallest rather than refuse to play.
  return heights.reduce((low, h, i) => (h < heights[low]! ? i : low), 0);
}

export function dataNote(count: number): string {
  return count < 2
    ? "Each stream you add uses about as much data again."
    : `${count} streams use about ${count} times the data of one. Streams without sound play at ${BACKGROUND_MAX_HEIGHT}p or lower.`;
}
