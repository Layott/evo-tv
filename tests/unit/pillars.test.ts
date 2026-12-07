import { describe, expect, it } from "vitest";

import { PgDialect, pgTable, text } from "drizzle-orm/pg-core";
import { z } from "zod";

import {
  PILLARS,
  hasPillar,
  isPillar,
  parsePillarInput,
  parsePillarsInput,
  pillarColumns,
  pillarFieldsShape,
  pillarUpdateFor,
  pillarsLabel,
  pillarsOf,
  readPillarsFromBody,
  togglePillar,
} from "@/lib/pillars";
import { pillarFilter } from "@/lib/pillars-sql";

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

describe("parsePillarsInput", () => {
  it("de-duplicates and puts the pillars in PILLARS order", () => {
    expect(parsePillarsInput(["lifestyle", "esports", "lifestyle"])).toEqual({
      ok: true,
      value: ["esports", "lifestyle"],
    });
  });

  it("reads an empty list, null, '' and 'none' as no pillar", () => {
    for (const v of [[], null, "", "none"]) {
      expect(parsePillarsInput(v)).toEqual({ ok: true, value: [] });
    }
  });

  it("accepts the legacy single pillar string", () => {
    expect(parsePillarsInput("anime")).toEqual({ ok: true, value: ["anime"] });
  });

  it("refuses an unknown name anywhere in the list", () => {
    expect(parsePillarsInput(["esports", "sports"])).toEqual({ ok: false });
    expect(parsePillarsInput([1])).toEqual({ ok: false });
    expect(parsePillarsInput(undefined)).toEqual({ ok: false });
    expect(parsePillarsInput({})).toEqual({ ok: false });
  });
});

describe("readPillarsFromBody", () => {
  it("prefers pillars over the legacy pillar", () => {
    expect(readPillarsFromBody({ pillars: ["anime", "esports"], pillar: "lifestyle" })).toEqual({
      ok: true,
      provided: true,
      value: ["esports", "anime"],
    });
  });

  it("falls back to the legacy pillar, and to null as no pillar", () => {
    expect(readPillarsFromBody({ pillar: "anime" })).toEqual({ ok: true, provided: true, value: ["anime"] });
    expect(readPillarsFromBody({ pillar: null })).toEqual({ ok: true, provided: true, value: [] });
  });

  it("says nothing was provided when the body names neither", () => {
    expect(readPillarsFromBody({ title: "x" })).toEqual({ ok: true, provided: false, value: [] });
    expect(readPillarsFromBody(null)).toEqual({ ok: true, provided: false, value: [] });
  });

  it("refuses a bad value in either field", () => {
    expect(readPillarsFromBody({ pillars: ["nope"] })).toEqual({ ok: false });
    expect(readPillarsFromBody({ pillar: "nope" })).toEqual({ ok: false });
  });
});

describe("pillarColumns", () => {
  it("writes the first pillar to the legacy column and the whole list to the new one", () => {
    expect(pillarColumns(["lifestyle", "anime"])).toEqual({
      pillars: ["anime", "lifestyle"],
      pillar: "anime",
    });
  });

  it("writes null and an empty list for no pillar", () => {
    expect(pillarColumns([])).toEqual({ pillars: [], pillar: null });
  });
});

describe("pillarUpdateFor", () => {
  it("leaves both columns alone when the body named no pillar", () => {
    expect(pillarUpdateFor({})).toEqual({});
  });

  it("clears both columns when the body sent an empty list or null", () => {
    expect(pillarUpdateFor({ pillars: [] })).toEqual({ pillars: [], pillar: null });
    expect(pillarUpdateFor({ pillar: null })).toEqual({ pillars: [], pillar: null });
  });

  it("reads the legacy pillar into both columns", () => {
    expect(pillarUpdateFor({ pillar: "anime" })).toEqual({ pillars: ["anime"], pillar: "anime" });
  });
});

describe("pillarsOf and hasPillar (the filter)", () => {
  const both = { pillars: ["esports", "lifestyle"], pillar: "esports" };

  it("matches a programme under every one of its pillars", () => {
    expect(hasPillar(both, "esports")).toBe(true);
    expect(hasPillar(both, "lifestyle")).toBe(true);
    expect(hasPillar(both, "anime")).toBe(false);
  });

  it("matches every row for all, null and undefined", () => {
    expect(hasPillar(both, "all")).toBe(true);
    expect(hasPillar(both, null)).toBe(true);
    expect(hasPillar({ pillars: [], pillar: null }, undefined)).toBe(true);
  });

  it("keeps an unfiled row out of every pillar filter", () => {
    const none = { pillars: [], pillar: null };
    for (const p of PILLARS) expect(hasPillar(none, p)).toBe(false);
  });

  it("falls back to the legacy pillar for a row that only has that", () => {
    expect(pillarsOf({ pillar: "anime" })).toEqual(["anime"]);
    expect(hasPillar({ pillar: "anime" }, "anime")).toBe(true);
  });
});

describe("pillarsLabel and togglePillar", () => {
  it("joins with a middle dot in PILLARS order", () => {
    expect(pillarsLabel(["lifestyle", "esports"])).toBe("Esports · Lifestyle");
    expect(pillarsLabel([])).toBe("");
  });

  it("toggles a pillar on and off, keeping order", () => {
    expect(togglePillar(["lifestyle"], "esports")).toEqual(["esports", "lifestyle"]);
    expect(togglePillar(["esports", "lifestyle"], "esports")).toEqual(["lifestyle"]);
  });
});

describe("pillarFieldsShape", () => {
  const schema = z.object(pillarFieldsShape);
  it("parses both shapes a client can send", () => {
    expect(schema.parse({ pillars: ["anime", "esports"] }).pillars).toEqual(["esports", "anime"]);
    expect(schema.parse({ pillar: null }).pillar).toBeNull();
    expect(schema.safeParse({ pillars: ["x"] }).success).toBe(false);
  });
});

describe("pillarFilter (SQL)", () => {
  it("builds an array containment test, and nothing for all or junk", () => {
    const col = pgTable("t", { pillars: text("pillars").array() }).pillars;
    const q = new PgDialect().sqlToQuery(pillarFilter(col, "anime")!);
    expect(q.sql).toContain("@>");
    expect(q.params).toEqual(['{"anime"}']);
    expect(pillarFilter(col, "all")).toBeUndefined();
    expect(pillarFilter(col, undefined)).toBeUndefined();
    expect(pillarFilter(col, "nope")).toBeUndefined();
  });
});
