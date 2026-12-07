import { describe, expect, it } from "vitest";

import { PILLARS, isPillar, parsePillarInput } from "@/lib/pillars";

describe("parsePillarInput", () => {
  it("reads No pillar as null, however a screen sends it", () => {
    // null is what Edit stream sends for "No pillar"; this used to be a 400.
    expect(parsePillarInput(null)).toEqual({ ok: true, value: null });
    expect(parsePillarInput("")).toEqual({ ok: true, value: null });
    expect(parsePillarInput("none")).toEqual({ ok: true, value: null });
  });

  it("accepts each of the three pillars", () => {
    for (const p of PILLARS) {
      expect(parsePillarInput(p)).toEqual({ ok: true, value: p });
    }
  });

  it("refuses anything else", () => {
    expect(parsePillarInput("sports")).toEqual({ ok: false });
    expect(parsePillarInput("Esports")).toEqual({ ok: false });
    expect(parsePillarInput(1)).toEqual({ ok: false });
    expect(parsePillarInput(undefined)).toEqual({ ok: false });
    expect(parsePillarInput(["esports"])).toEqual({ ok: false });
  });
});

describe("isPillar", () => {
  it("matches the three names exactly", () => {
    expect(isPillar("anime")).toBe(true);
    expect(isPillar("Anime")).toBe(false);
    expect(isPillar(null)).toBe(false);
  });
});
