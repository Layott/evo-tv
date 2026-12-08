import { describe, expect, it } from "vitest";
import { isCovered, mergeRanges, resolveGuide, type PublishedItem } from "@/lib/playout/guide-resolve";

const row = (id: string, airsAt: string, kind = "grid") => ({ id, kind, airsAt });
const pub = (itemId: string, startsAt: string, endsAt: string): PublishedItem => ({ itemId, title: itemId, subtitle: "", kind: "file", startsAt, endsAt });
const toRow = (p: PublishedItem) => row(`p_${p.itemId}`, p.startsAt, "playout");

const D = (d: number, h = 0) => new Date(Date.UTC(2026, 11, d, h)).toISOString();

describe("guide resolver", () => {
  it("falls back to the grid where nothing is published", () => {
    const grid = [row("g1", D(8, 10)), row("g2", D(9, 10))];
    expect(resolveGuide(grid, [], [], toRow)).toEqual(grid);
  });
  it("replaces the grid with published items inside a covered window", () => {
    const grid = [row("g1", D(8, 10)), row("g2", D(9, 10)), row("g3", D(20, 10))];
    const out = resolveGuide(grid, [pub("a", D(8, 12), D(8, 13))], [{ from: D(8), to: D(10) }], toRow);
    expect(out.map((r) => r.id).sort()).toEqual(["g3", "p_a"]);
  });
  it("keeps the grid for a day just outside the window", () => {
    const out = resolveGuide([row("g", D(10, 0))], [], [{ from: D(8), to: D(10) }], toRow);
    expect(out.map((r) => r.id)).toEqual(["g"]);
  });
  it("an empty published window still silences the grid there", () => {
    const out = resolveGuide([row("g", D(8, 10))], [], [{ from: D(8), to: D(9) }], toRow);
    expect(out).toEqual([]);
  });
  it("merges touching and overlapping windows into one coverage", () => {
    expect(mergeRanges([{ from: D(10), to: D(12) }, { from: D(8), to: D(10) }, { from: D(11), to: D(13) }])).toEqual([{ from: D(8), to: D(13) }]);
    expect(isCovered(D(9), mergeRanges([{ from: D(8), to: D(10) }]))).toBe(true);
    expect(isCovered(D(10), [{ from: D(8), to: D(10) }])).toBe(false);
  });
  it("ignores a published item that is not in any covered range", () => {
    const out = resolveGuide([], [pub("stray", D(15), D(15, 1))], [{ from: D(8), to: D(10) }], toRow);
    expect(out).toEqual([]);
  });
});
