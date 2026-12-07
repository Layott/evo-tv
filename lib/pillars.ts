/**
 * The content pillars, decided once.
 *
 * The three names were typed out separately in a dozen routes and screens, and
 * the copies disagreed about whether "no pillar" is allowed. The column is
 * nullable on every table (null means unfiled: it shows under Everything and
 * under no pillar filter), every create route accepted null, and the stream
 * edit route alone refused it, so choosing "No pillar" on Edit stream and
 * saving failed with "pillar must be one of esports, anime, lifestyle".
 *
 * Anything that checks a pillar reads it from here.
 */
export const PILLARS = ["esports", "anime", "lifestyle"] as const;

export type Pillar = (typeof PILLARS)[number];

export function isPillar(value: unknown): value is Pillar {
  return typeof value === "string" && (PILLARS as readonly string[]).includes(value);
}

export type PillarInput = { ok: true; value: Pillar | null } | { ok: false };

/**
 * A pillar as a form sends it: one of the three, or nothing.
 *
 * Nothing arrives as `null` from the dashboard. An empty string and "none"
 * are read the same way, because both have been sent by older screens and
 * neither can mean anything else.
 */
export function parsePillarInput(value: unknown): PillarInput {
  if (value === null || value === "" || value === "none") return { ok: true, value: null };
  if (isPillar(value)) return { ok: true, value };
  return { ok: false };
}

export const PILLAR_INPUT_ERROR = `pillar must be one of ${PILLARS.join(", ")}, or null for no pillar`;
