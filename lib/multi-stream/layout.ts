/**
 * Which streams are on screen, which one has the sound and which one is big.
 * Pure state changes, so the rules can be tested without a player.
 */

export interface Layout {
  ids: string[];
  /** The one tile whose sound is on; every other tile is muted. */
  soundId: string | null;
  bigId: string | null;
}

export const EMPTY_LAYOUT: Layout = { ids: [], soundId: null, bigId: null };

export const isMuted = (layout: Layout, id: string): boolean => layout.soundId !== id;

/** The tile allowed to climb above the background cap: the one with the sound. */
export const isFocused = (layout: Layout, id: string): boolean => layout.soundId === id;

export function addStream(layout: Layout, id: string, limit: number): Layout {
  if (layout.ids.includes(id) || layout.ids.length >= limit) return layout;
  return { ...layout, ids: [...layout.ids, id], soundId: layout.soundId ?? id };
}

export function removeStream(layout: Layout, id: string): Layout {
  const ids = layout.ids.filter((x) => x !== id);
  return {
    ids,
    soundId: layout.soundId === id ? (ids[0] ?? null) : layout.soundId,
    bigId: layout.bigId === id ? null : layout.bigId,
  };
}

export function swapStream(layout: Layout, from: string, to: string): Layout {
  if (!layout.ids.includes(from) || layout.ids.includes(to)) return layout;
  const move = (x: string | null) => (x === from ? to : x);
  return { ids: layout.ids.map((x) => move(x)!), soundId: move(layout.soundId), bigId: move(layout.bigId) };
}

export function giveSound(layout: Layout, id: string): Layout {
  return layout.ids.includes(id) ? { ...layout, soundId: id } : layout;
}

/** Making a tile big also gives it the sound; doing it again puts it back. */
export function toggleBig(layout: Layout, id: string): Layout {
  if (!layout.ids.includes(id)) return layout;
  return layout.bigId === id ? { ...layout, bigId: null } : { ...layout, bigId: id, soundId: id };
}

/**
 * A stream asked for by name ("Watch several" on its page) joins with the sound.
 * On a full screen it takes the last place rather than being silently ignored.
 */
export function bringIn(layout: Layout, id: string, limit: number): Layout {
  if (layout.ids.includes(id)) return giveSound(layout, id);
  if (layout.ids.length < limit) return giveSound(addStream(layout, id, limit), id);
  const last = layout.ids[limit - 1];
  return last ? giveSound(swapStream(layout, last, id), id) : layout;
}

/** Never more tiles than the device allows. */
export function clampLayout(layout: Layout, limit: number): Layout {
  return layout.ids.slice(limit).reduce(removeStream, layout);
}

export function serializeLayout(layout: Layout): string {
  return JSON.stringify(layout);
}

/** A remembered layout, keeping only what is still live and fits this device. */
export function restoreLayout(raw: string | null | undefined, liveIds: string[], limit: number): Layout {
  if (!raw) return EMPTY_LAYOUT;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return EMPTY_LAYOUT;
  }
  const saved = data as Partial<Layout> | null;
  if (!saved || !Array.isArray(saved.ids)) return EMPTY_LAYOUT;
  const live = new Set(liveIds);
  const ids = [...new Set(saved.ids.filter((x): x is string => typeof x === "string" && live.has(x)))].slice(0, limit);
  const keep = (x: unknown) => (typeof x === "string" && ids.includes(x) ? x : null);
  return { ids, soundId: keep(saved.soundId) ?? ids[0] ?? null, bigId: keep(saved.bigId) };
}
