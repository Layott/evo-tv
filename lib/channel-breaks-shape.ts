/**
 * The channel's on-screen settings, without the database.
 *
 * `lib/channel-breaks.ts` is `server-only` because it reads and writes the row.
 * The admin card is a client component and needs the same style lists and the
 * same shape to render its picker, and importing them from there dragged
 * `server-only` into the browser bundle. `tsc --noEmit` is happy with that and
 * `next build` refuses it, which is how three batches of work reached `main`
 * and never reached production.
 *
 * So the values live here and the server module re-exports them. Nothing in
 * this file may import a database, a session, or `server-only`.
 *
 * This file is also the one place that decides things about the settings: how
 * an old saved row is read, which settings apply to a given stream, and when an
 * on-air card goes up. The player, the public API and the admin preview all call
 * these functions and none of them keeps its own copy of a rule.
 */

export const CHANNEL_BREAKS_FLAG_KEY = "channel.breaks";

/** Version 2 added the per-card switches, counts and ordered design lists. */
export const CHANNEL_BREAKS_VERSION = 2 as const;

/**
 * The five lower thirds, as approved.
 *
 * Named for the shape rather than the occasion, because an operator picking one
 * is choosing how much of the picture to give up, not what kind of programme is
 * on.
 */
export const OVERLAY_STYLES = ["bar", "slab", "ticker", "plate", "stack"] as const;
export type OverlayStyle = (typeof OVERLAY_STYLES)[number];

/** The full-screen layouts. */
export const UP_NEXT_STYLES = ["centre", "band", "split", "countdown", "lineup"] as const;
export type UpNextStyle = (typeof UP_NEXT_STYLES)[number];

/** How the lower third decides when to go up. */
export const LOWER_THIRD_MODES = ["perProgramme", "everyMinutes"] as const;
export type LowerThirdMode = (typeof LOWER_THIRD_MODES)[number];

/** The small card that says what is on and what is next. */
export interface LowerThirdSettings {
  /** The switch. Off means the lower third never goes up. */
  enabled: boolean;
  /**
   * The designs in the order they go up. A design may appear more than once.
   * Each appearance takes the next entry, and the list wraps around.
   */
  designs: OverlayStyle[];
  /** `perProgramme`: N times through each programme. `everyMinutes`: on a clock. */
  mode: LowerThirdMode;
  /** How many times through each programme, spread evenly. */
  times: number;
  /** Minutes between appearances when `mode` is `everyMinutes`. */
  everyMin: number;
  /** How long the card stays on screen. */
  durationSec: number;
  /** Optional artwork behind it. Wide strip, transparent PNG. */
  url: string;
}

/** The full-screen card that announces the next programme. */
export interface UpNextSettings {
  enabled: boolean;
  /** Ordered designs, repeats allowed, wrapping, as for the lower third. */
  designs: UpNextStyle[];
  /** How many times it goes up before each programme. */
  times: number;
  /** Minutes before the programme that the first one goes up. */
  leadMin: number;
  /** How long each one holds the screen. */
  holdSec: number;
  /** Optional artwork behind it. 16:9. */
  url: string;
}

/** The two on-air cards. A stream can carry its own copy of exactly this. */
export interface OnAirCards {
  lowerThird: LowerThirdSettings;
  upNext: UpNextSettings;
}

export interface ChannelBreaks extends OnAirCards {
  version: typeof CHANNEL_BREAKS_VERSION;
  /**
   * The ad breaks switch. Off means no ad breaks. It does not touch the on-air
   * cards (they have their own switches) or the dropped-feed filler.
   */
  enabled: boolean;
  /** Minutes between ad breaks. 0 turns breaks off and leaves the rest alone. */
  adIntervalMin: number;
  /** Longest an ad may hold the screen before the live feed is restored. */
  adMaxSec: number;
  /**
   * Whether to cover a dropped feed with filler.
   *
   * The playout box is supposed to keep pushing so the feed never stops. This
   * is the second line: when the manifest dies anyway, the viewer sees the
   * `live_filler` ads on a loop instead of a black rectangle and an error.
   */
  fillerOnDrop: boolean;
}

/** What `resolveOnAir` hands back: the settings in force and where they came from. */
export type ResolvedChannelBreaks = ChannelBreaks & { source: "channel" | "stream" };

/* ── Limits, in one place ─────────────────────────────────────────────────── */

export const LIMITS = {
  adIntervalMin: { min: 0, max: 240 },
  adMaxSec: { min: 5, max: 180 },
  lowerThirdTimes: { min: 1, max: 12 },
  lowerThirdEveryMin: { min: 1, max: 240 },
  lowerThirdDurationSec: { min: 3, max: 60 },
  upNextTimes: { min: 1, max: 4 },
  upNextLeadMin: { min: 1, max: 60 },
  upNextHoldSec: { min: 3, max: 60 },
  designs: { max: 24 },
} as const;

/** The last full-screen card of a run goes up this long before the programme. */
export const UP_NEXT_FINAL_SEC = 30;

/* ── Reading ──────────────────────────────────────────────────────────────── */

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? Math.round(value) : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/** A URL an operator pasted, or nothing. Never a half-trimmed string. */
function urlOrBlank(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * An ordered design list, cleaned.
 *
 * Unknown names are dropped rather than defaulting the whole list, because a
 * design renamed in a future release should cost that one entry and not the
 * channel's furniture. Repeats are kept: the order is the operator's.
 */
function designList<T extends string>(value: unknown, allowed: readonly T[]): T[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .filter((v): v is T => allowed.includes(v as T))
    .slice(0, LIMITS.designs.max);
}

/** Version 1 stored a set: duplicates meant nothing, so they are dropped. */
function legacyDesigns<T extends string>(
  list: unknown,
  single: unknown,
  allowed: readonly T[],
): T[] {
  const many = designList(list, allowed);
  if (many) return [...new Set(many)];
  if (typeof single === "string" && allowed.includes(single as T)) return [single as T];
  return [...allowed];
}

export const LOWER_THIRD_DEFAULT: LowerThirdSettings = {
  enabled: false,
  designs: [...OVERLAY_STYLES],
  mode: "perProgramme",
  times: 3,
  everyMin: 10,
  durationSec: 8,
  url: "",
};

export const UP_NEXT_DEFAULT: UpNextSettings = {
  enabled: true,
  designs: [...UP_NEXT_STYLES],
  times: 1,
  leadMin: 2,
  holdSec: 10,
  url: "",
};

export const CHANNEL_BREAKS_DEFAULT: ChannelBreaks = {
  version: CHANNEL_BREAKS_VERSION,
  enabled: false,
  adIntervalMin: 20,
  adMaxSec: 30,
  fillerOnDrop: true,
  lowerThird: LOWER_THIRD_DEFAULT,
  upNext: UP_NEXT_DEFAULT,
};

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {};
}

/** A saved lower third in the current shape. */
function parseLowerThird(raw: unknown): LowerThirdSettings {
  const p = asRecord(raw);
  const d = LOWER_THIRD_DEFAULT;
  return {
    enabled: p.enabled === true,
    designs: designList(p.designs, OVERLAY_STYLES) ?? [...d.designs],
    mode: LOWER_THIRD_MODES.includes(p.mode as LowerThirdMode)
      ? (p.mode as LowerThirdMode)
      : d.mode,
    times: clampInt(p.times, LIMITS.lowerThirdTimes.min, LIMITS.lowerThirdTimes.max, d.times),
    everyMin: clampInt(p.everyMin, LIMITS.lowerThirdEveryMin.min, LIMITS.lowerThirdEveryMin.max, d.everyMin),
    durationSec: clampInt(
      p.durationSec,
      LIMITS.lowerThirdDurationSec.min,
      LIMITS.lowerThirdDurationSec.max,
      d.durationSec,
    ),
    url: urlOrBlank(p.url),
  };
}

/** A saved full-screen card in the current shape. */
function parseUpNext(raw: unknown): UpNextSettings {
  const p = asRecord(raw);
  const d = UP_NEXT_DEFAULT;
  return {
    enabled: p.enabled === true,
    designs: designList(p.designs, UP_NEXT_STYLES) ?? [...d.designs],
    times: clampInt(p.times, LIMITS.upNextTimes.min, LIMITS.upNextTimes.max, d.times),
    leadMin: clampInt(p.leadMin, LIMITS.upNextLeadMin.min, LIMITS.upNextLeadMin.max, d.leadMin),
    holdSec: clampInt(p.holdSec, LIMITS.upNextHoldSec.min, LIMITS.upNextHoldSec.max, d.holdSec),
    url: urlOrBlank(p.url),
  };
}

/**
 * A version 1 row, read the way the player used to read it.
 *
 * The old rules, kept exactly so that upgrading changes nothing on air:
 * - the lower third needed the master switch AND a minutes value above zero AND
 *   at least one style; it ran on a clock, so it upgrades to `everyMinutes`;
 * - the full-screen card ignored the master switch, was off at 0 minutes or
 *   with an empty list, and played once.
 * An empty list or a 0 is a real answer there, and it reads as Off here.
 */
function upgradeV1(p: Raw): ChannelBreaks {
  const d = CHANNEL_BREAKS_DEFAULT;
  const master = p.enabled === true;
  const overlayEvery = clampInt(p.overlayIntervalMin, 0, 240, 10);
  const lowerStyles = legacyDesigns(p.lowerThirdStyles, p.lowerThirdStyle, OVERLAY_STYLES);
  const upStyles = legacyDesigns(p.upNextStyles, p.upNextStyle, UP_NEXT_STYLES);
  const lead = clampInt(p.upNextLeadMin, 0, 60, 2);
  return {
    version: CHANNEL_BREAKS_VERSION,
    enabled: master,
    adIntervalMin: clampInt(p.adIntervalMin, LIMITS.adIntervalMin.min, LIMITS.adIntervalMin.max, d.adIntervalMin),
    adMaxSec: clampInt(p.adMaxSec, LIMITS.adMaxSec.min, LIMITS.adMaxSec.max, d.adMaxSec),
    fillerOnDrop: p.fillerOnDrop !== false,
    lowerThird: {
      ...LOWER_THIRD_DEFAULT,
      enabled: master && overlayEvery > 0 && lowerStyles.length > 0,
      designs: lowerStyles,
      mode: "everyMinutes",
      everyMin: Math.max(LIMITS.lowerThirdEveryMin.min, overlayEvery || LOWER_THIRD_DEFAULT.everyMin),
      durationSec: clampInt(
        p.overlayDurationSec,
        LIMITS.lowerThirdDurationSec.min,
        LIMITS.lowerThirdDurationSec.max,
        LOWER_THIRD_DEFAULT.durationSec,
      ),
      url: urlOrBlank(p.lowerThirdUrl),
    },
    upNext: {
      ...UP_NEXT_DEFAULT,
      enabled: lead > 0 && upStyles.length > 0,
      designs: upStyles,
      times: 1,
      leadMin: Math.max(LIMITS.upNextLeadMin.min, lead || UP_NEXT_DEFAULT.leadMin),
      holdSec: clampInt(p.upNextSec, LIMITS.upNextHoldSec.min, LIMITS.upNextHoldSec.max, UP_NEXT_DEFAULT.holdSec),
      url: urlOrBlank(p.upNextUrl),
    },
  };
}

/**
 * Whatever is stored, as a complete current shape.
 *
 * Never throws and never returns a half-shape: a bad row reads as defaults, and
 * a version 1 row is upgraded. Saving writes version 2, so a row converts the
 * first time anybody saves it and stays readable until then.
 */
export function normalizeChannelBreaks(raw: unknown): ChannelBreaks {
  const p = asRecord(raw);
  if (p.version !== CHANNEL_BREAKS_VERSION) return upgradeV1(p);
  const d = CHANNEL_BREAKS_DEFAULT;
  return {
    version: CHANNEL_BREAKS_VERSION,
    enabled: p.enabled === true,
    adIntervalMin: clampInt(p.adIntervalMin, LIMITS.adIntervalMin.min, LIMITS.adIntervalMin.max, d.adIntervalMin),
    adMaxSec: clampInt(p.adMaxSec, LIMITS.adMaxSec.min, LIMITS.adMaxSec.max, d.adMaxSec),
    fillerOnDrop: p.fillerOnDrop !== false,
    lowerThird: parseLowerThird(p.lowerThird),
    upNext: parseUpNext(p.upNext),
  };
}

/**
 * A stream's own on-air cards, or null for "use the channel settings".
 *
 * Anything that is not a complete pair reads as null: a half-saved override
 * must not blank a stream's cards, it must fall back to the channel.
 */
export function normalizeOnAirOverride(raw: unknown): OnAirCards | null {
  const p = asRecord(raw);
  if (!p.lowerThird || !p.upNext) return null;
  return { lowerThird: parseLowerThird(p.lowerThird), upNext: parseUpNext(p.upNext) };
}

/**
 * The settings in force for one stream. The only place this is decided.
 *
 * The stream's own cards replace the channel's two cards as a pair. Ad breaks,
 * the master switch and the filler stay channel-wide: they are about the
 * channel's money and its outage cover, not about what a stream says on screen.
 */
export function resolveOnAir(
  channel: ChannelBreaks,
  override: OnAirCards | null | undefined,
): ResolvedChannelBreaks {
  if (!override) return { ...channel, source: "channel" };
  return {
    ...channel,
    lowerThird: override.lowerThird,
    upNext: override.upNext,
    source: "stream",
  };
}

/* ── Scheduling: when does the next card go up ───────────────────────────── */

/** The design for appearance number `shown` (0 is the first). Wraps around. */
export function pickDesign<T extends string>(designs: readonly T[], shown: number, fallback: T): T {
  if (designs.length === 0) return fallback;
  return designs[((shown % designs.length) + designs.length) % designs.length]!;
}

/**
 * Seconds after a programme starts at which the lower third goes up, for
 * `perProgramme` mode: N appearances spread evenly, none at the very start or
 * the very end. If the programme is too short to hold N cards without them
 * overlapping, fewer go up rather than stacking.
 */
export function lowerThirdOffsets(
  times: number,
  programmeSec: number,
  durationSec: number,
): number[] {
  if (!(programmeSec > 0) || times < 1) return [];
  const out: number[] = [];
  for (let i = 1; i <= times; i += 1) {
    const at = Math.round((programmeSec * i) / (times + 1));
    const prev = out[out.length - 1];
    if (at + durationSec > programmeSec) continue;
    if (prev !== undefined && at - prev < durationSec) continue;
    out.push(at);
  }
  return out;
}

/**
 * Seconds before a programme starts at which each full-screen card goes up,
 * latest first (so first entry is the earliest card).
 *
 * One card goes up at the lead time. Two or more spread evenly from the lead
 * time down to `UP_NEXT_FINAL_SEC`, for example 2 minutes then 30 seconds. A
 * card that could not finish before the programme starts, or would overlap the
 * one before it, is dropped.
 */
export function upNextOffsets(times: number, leadSec: number, holdSec: number): number[] {
  if (times < 1 || leadSec < holdSec) return [];
  const last = Math.max(holdSec, UP_NEXT_FINAL_SEC);
  if (times === 1 || leadSec <= last) return [leadSec];
  const out: number[] = [];
  for (let i = 0; i < times; i += 1) {
    const at = Math.round(leadSec - ((leadSec - last) * i) / (times - 1));
    const prev = out[out.length - 1];
    if (prev !== undefined && prev - at < holdSec) continue;
    out.push(at);
  }
  return out;
}

/**
 * The version 1 field names, derived from the settings in force.
 *
 * The shipped Android and iOS builds read these names from
 * `GET /api/channel/breaks` and know nothing of version 2. They keep working on
 * a best effort: a switched-off card reads as an empty list or 0, and a lower
 * third set to "times per programme" reads as 0 minutes (off) in the app until
 * the app is updated, because a clock interval cannot express it.
 */
export function legacyFields(s: ChannelBreaks) {
  const { lowerThird: lt, upNext: un } = s;
  return {
    overlayIntervalMin: lt.enabled && lt.mode === "everyMinutes" ? lt.everyMin : 0,
    overlayDurationSec: lt.durationSec,
    lowerThirdStyles: lt.enabled ? lt.designs : [],
    lowerThirdStyle: lt.designs[0] ?? ("bar" as OverlayStyle),
    lowerThirdUrl: lt.url,
    upNextStyles: un.enabled ? un.designs : [],
    upNextStyle: un.designs[0] ?? ("centre" as UpNextStyle),
    upNextUrl: un.url,
    upNextLeadMin: un.enabled ? un.leadMin : 0,
    upNextSec: un.holdSec,
  };
}

/* ── Old clients saving ───────────────────────────────────────────────────── */

/** The version 1 body the shipped app's admin screen still sends. */
export interface ChannelBreaksV1Body {
  enabled: boolean;
  adIntervalMin: number;
  adMaxSec: number;
  overlayIntervalMin: number;
  overlayDurationSec: number;
  fillerOnDrop: boolean;
  lowerThirdStyles?: OverlayStyle[];
  lowerThirdStyle?: OverlayStyle;
  lowerThirdUrl?: string;
  upNextStyles?: UpNextStyle[];
  upNextStyle?: UpNextStyle;
  upNextUrl?: string;
  upNextLeadMin?: number;
  upNextSec?: number;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * Apply a version 1 save to the settings already stored, changing only what the
 * old screen actually changed.
 *
 * The old screen loads the version 1 view (`legacyFields`), lets the operator
 * edit some of it and sends the whole thing back. Most of that body is just the
 * view it was handed. A field equal to what `legacyFields(stored)` would have
 * shown is therefore "not touched" and leaves the stored value alone, so a
 * version 1 save can never reset what version 1 cannot express: how many times
 * a card goes up, the order and repeats of the design list, the lower third's
 * "times per programme" mode.
 *
 * A field that differs is the operator's edit and is mapped onto version 2:
 * - minutes between lower thirds: 0 switches it off, anything else switches it
 *   on and sets the clock interval (version 1 only knew the clock);
 * - an empty design list switches that card off and keeps the stored list;
 * - a different non-empty list replaces the designs and, for the full-screen
 *   card, lead minutes above 0 switches it on.
 * A field the body leaves out is not touched at all.
 */
export function mergeV1IntoV2(stored: ChannelBreaks, body: ChannelBreaksV1Body): ChannelBreaks {
  const shown = legacyFields(stored);
  const next: ChannelBreaks = structuredClone(stored);
  const lt = next.lowerThird;
  const un = next.upNext;

  next.enabled = body.enabled;
  next.adIntervalMin = clampInt(body.adIntervalMin, LIMITS.adIntervalMin.min, LIMITS.adIntervalMin.max, stored.adIntervalMin);
  next.adMaxSec = clampInt(body.adMaxSec, LIMITS.adMaxSec.min, LIMITS.adMaxSec.max, stored.adMaxSec);
  next.fillerOnDrop = body.fillerOnDrop;

  /* Lower third */
  if (body.overlayIntervalMin !== shown.overlayIntervalMin) {
    if (body.overlayIntervalMin <= 0) {
      lt.enabled = false;
    } else {
      lt.enabled = true;
      lt.mode = "everyMinutes";
      lt.everyMin = clampInt(body.overlayIntervalMin, LIMITS.lowerThirdEveryMin.min, LIMITS.lowerThirdEveryMin.max, lt.everyMin);
    }
  }
  if (body.overlayDurationSec !== shown.overlayDurationSec) {
    lt.durationSec = clampInt(body.overlayDurationSec, LIMITS.lowerThirdDurationSec.min, LIMITS.lowerThirdDurationSec.max, lt.durationSec);
  }
  const ltList = body.lowerThirdStyles ?? (body.lowerThirdStyle !== undefined && body.lowerThirdStyle !== shown.lowerThirdStyle ? [body.lowerThirdStyle] : undefined);
  if (ltList && !sameList(ltList, shown.lowerThirdStyles)) {
    if (ltList.length === 0) {
      lt.enabled = false;
    } else {
      lt.designs = [...ltList];
      if (body.overlayIntervalMin > 0) lt.enabled = true;
    }
  }
  if (body.lowerThirdUrl !== undefined && body.lowerThirdUrl !== shown.lowerThirdUrl) {
    lt.url = urlOrBlank(body.lowerThirdUrl);
  }

  /* Full-screen card */
  if (body.upNextLeadMin !== undefined && body.upNextLeadMin !== shown.upNextLeadMin) {
    if (body.upNextLeadMin <= 0) {
      un.enabled = false;
    } else {
      un.enabled = true;
      un.leadMin = clampInt(body.upNextLeadMin, LIMITS.upNextLeadMin.min, LIMITS.upNextLeadMin.max, un.leadMin);
    }
  }
  if (body.upNextSec !== undefined && body.upNextSec !== shown.upNextSec) {
    un.holdSec = clampInt(body.upNextSec, LIMITS.upNextHoldSec.min, LIMITS.upNextHoldSec.max, un.holdSec);
  }
  const unList = body.upNextStyles ?? (body.upNextStyle !== undefined && body.upNextStyle !== shown.upNextStyle ? [body.upNextStyle] : undefined);
  if (unList && !sameList(unList, shown.upNextStyles)) {
    if (unList.length === 0) {
      un.enabled = false;
    } else {
      un.designs = [...unList];
      if ((body.upNextLeadMin ?? shown.upNextLeadMin) > 0) un.enabled = true;
    }
  }
  if (body.upNextUrl !== undefined && body.upNextUrl !== shown.upNextUrl) {
    un.url = urlOrBlank(body.upNextUrl);
  }

  return next;
}
