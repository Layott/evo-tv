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
import { z } from "zod";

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

export const PILLAR_INPUT_ERROR = `pillars must be a list of ${PILLARS.join(", ")}, or an empty list for no pillar`;

/* ------------------------------------------------------------------ */
/* Several pillars at once (owner, 7 December 2026)                    */
/* ------------------------------------------------------------------ */
/*
 * A programme can sit under more than one pillar ("a pillar can be multiple of
 * them simultaneously"). Every table that had one `pillar` now also has
 * `pillars text[] NOT NULL DEFAULT '{}'`, an empty list meaning unfiled.
 *
 * The old `pillar` column stays and is written as the FIRST chosen pillar (or
 * null), because the shipped Android and iOS builds read `pillar` and know
 * nothing of the list. `pillarColumns()` is the one place that derives both,
 * so a route cannot write one and forget the other.
 */

/** The list as stored and returned: de-duplicated, in PILLARS order. */
export type Pillars = Pillar[];

/** The label every screen shows for a pillar, and the separator for several. */
export const PILLAR_LABELS: Record<Pillar, string> = {
  esports: "Esports",
  anime: "Anime",
  lifestyle: "Lifestyle",
};

/** De-duplicate and put the pillars in PILLARS order. */
export function normalizePillars(values: readonly Pillar[]): Pillars {
  return PILLARS.filter((p) => values.includes(p));
}

export type PillarsInput = { ok: true; value: Pillars } | { ok: false };

/**
 * A pillar list as a form or the app sends it.
 *
 * Accepts an array of pillars (duplicates and order are fixed here), and for
 * older screens a single pillar string, or null, "" and "none" for no pillar.
 * Anything else, including an unknown name inside the array, is refused.
 */
export function parsePillarsInput(value: unknown): PillarsInput {
  if (Array.isArray(value)) {
    const out: Pillar[] = [];
    for (const v of value) {
      if (!isPillar(v)) return { ok: false };
      out.push(v);
    }
    return { ok: true, value: normalizePillars(out) };
  }
  const one = parsePillarInput(value);
  if (!one.ok) return { ok: false };
  return { ok: true, value: one.value ? [one.value] : [] };
}

export type PillarsFromBody = { ok: true; provided: boolean; value: Pillars } | { ok: false };

/**
 * Read the pillars off a request body. `pillars` wins; the legacy `pillar` is
 * read when `pillars` is absent. `provided` is false when the body names
 * neither, so an update can leave the columns alone.
 */
export function readPillarsFromBody(body: unknown): PillarsFromBody {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.pillars !== undefined) {
    const r = parsePillarsInput(b.pillars);
    return r.ok ? { ok: true, provided: true, value: r.value } : { ok: false };
  }
  if (b.pillar !== undefined) {
    const r = parsePillarsInput(b.pillar);
    return r.ok ? { ok: true, provided: true, value: r.value } : { ok: false };
  }
  return { ok: true, provided: false, value: [] };
}

/** The first chosen pillar, which is what the legacy `pillar` column holds. */
export function firstPillar(pillars: readonly Pillar[]): Pillar | null {
  return pillars[0] ?? null;
}

/** Both columns for a write, derived together. Spread it into the values. */
export function pillarColumns(pillars: readonly Pillar[]): {
  pillars: Pillars;
  pillar: Pillar | null;
} {
  const list = normalizePillars(pillars);
  return { pillars: list, pillar: firstPillar(list) };
}

/**
 * The pillars of a stored row. Reads `pillars`, and falls back to the legacy
 * `pillar` for a row that has only that (an old cached copy, a fixture).
 */
export function pillarsOf(row: { pillars?: readonly string[] | null; pillar?: string | null }): Pillars {
  const list = (row.pillars ?? []).filter(isPillar);
  if (list.length > 0) return normalizePillars(list);
  return isPillar(row.pillar) ? [row.pillar] : [];
}

/** True when the row sits under `pillar`. "all" or nothing matches every row. */
export function hasPillar(
  row: { pillars?: readonly string[] | null; pillar?: string | null },
  pillar: Pillar | "all" | null | undefined,
): boolean {
  if (!pillar || pillar === "all") return true;
  return pillarsOf(row).includes(pillar);
}

/** "Esports · Lifestyle". Empty string for an unfiled row. */
export function pillarsLabel(pillars: readonly Pillar[]): string {
  return normalizePillars(pillars)
    .map((p) => PILLAR_LABELS[p])
    .join(" · ");
}

/** Toggle one pillar in a list, keeping PILLARS order. For the chip pickers. */
export function togglePillar(pillars: readonly Pillar[], pillar: Pillar): Pillars {
  return normalizePillars(
    pillars.includes(pillar) ? pillars.filter((p) => p !== pillar) : [...pillars, pillar],
  );
}

/**
 * Zod for the request bodies. Both fields are optional so a body from the app
 * (which sends `pillar`) and one from the dashboard (which sends `pillars`)
 * parse the same; read the result with `readPillarsFromBody`.
 */
export const pillarSchema = z.enum(PILLARS);
export const pillarsSchema = z
  .array(pillarSchema)
  .max(PILLARS.length)
  .transform((v) => normalizePillars(v));
export const pillarFieldsShape = {
  pillars: pillarsSchema.optional(),
  pillar: pillarSchema.nullable().optional(),
};

type ParsedPillarFields = { pillars?: readonly Pillar[]; pillar?: Pillar | null };

/** Pillars out of a body parsed with `pillarFieldsShape`. `pillars` wins. */
export function pillarsFromParsed(input: ParsedPillarFields): Pillars {
  if (input.pillars !== undefined) return normalizePillars(input.pillars);
  return input.pillar ? [input.pillar] : [];
}

/** True when the parsed body named `pillars` or `pillar` at all. */
export function namesPillars(input: ParsedPillarFields): boolean {
  return input.pillars !== undefined || input.pillar !== undefined;
}

/**
 * The columns for a create: both written, empty and null when none was sent.
 * `...pillarColumnsFor(input)` inside `.values({...})`.
 */
export function pillarColumnsFor(input: ParsedPillarFields) {
  return pillarColumns(pillarsFromParsed(input));
}

/**
 * The columns for an update: nothing when the body named no pillar, so an edit
 * of the title cannot wipe the pillars, both columns when it did.
 */
export function pillarUpdateFor(
  input: ParsedPillarFields,
): Partial<ReturnType<typeof pillarColumns>> {
  return namesPillars(input) ? pillarColumnsFor(input) : {};
}
