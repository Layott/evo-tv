import { describe, expect, it } from "vitest";
import { checkNowAiring, checkSchedule, MAX_ITEMS } from "@/lib/playout/validate";

const item = (n: number, over: Record<string, unknown> = {}) => ({
  id: `i${n}`,
  start: new Date(Date.UTC(2026, 11, 8, 0, n * 10)).toISOString(),
  end: new Date(Date.UTC(2026, 11, 8, 0, n * 10 + 5)).toISOString(),
  title: `Item ${n}`,
  subtitle: "",
  kind: "file",
  ...over,
});
const body = (items: unknown[], over: Record<string, unknown> = {}) => ({
  format: "evotv-playout-schedule",
  version: 1,
  from: "2026-12-08T00:00:00.000Z",
  to: "2026-12-22T00:00:00.000Z",
  items,
  ...over,
});

describe("schedule body", () => {
  it("accepts a valid body, and an empty window", () => {
    const ok = checkSchedule(body([item(0), item(1)]));
    expect(ok.ok && ok.items.length).toBe(2);
    expect(checkSchedule(body([])).ok).toBe(true);
  });
  it("allows overlapping items", () => {
    const a = item(0, { end: "2026-12-08T01:00:00.000Z" });
    const b = item(1);
    expect(checkSchedule(body([a, b])).ok).toBe(true);
  });
  it("refuses wrong format or version", () => {
    expect(checkSchedule(body([], { format: "other" })).ok).toBe(false);
    expect(checkSchedule(body([], { version: 2 })).ok).toBe(false);
  });
  it("refuses a window that is backwards, empty or over 62 days", () => {
    expect(checkSchedule(body([], { from: "2026-12-22T00:00:00.000Z", to: "2026-12-08T00:00:00.000Z" })).ok).toBe(false);
    expect(checkSchedule(body([], { to: "2026-12-08T00:00:00.000Z" })).ok).toBe(false);
    expect(checkSchedule(body([], { to: "2027-02-09T00:00:00.000Z" })).ok).toBe(false);
    // Exactly 62 days is the limit and is allowed.
    expect(checkSchedule(body([], { to: "2027-02-08T00:00:00.000Z" })).ok).toBe(true);
  });
  it("refuses items outside [from, to)", () => {
    expect(checkSchedule(body([item(0, { start: "2026-12-07T23:59:00.000Z", end: "2026-12-08T00:10:00.000Z" })])).ok).toBe(false);
    expect(checkSchedule(body([item(0, { start: "2026-12-22T00:00:00.000Z", end: "2026-12-22T00:10:00.000Z" })])).ok).toBe(false);
  });
  it("lets an item that starts inside the window end after it", () => {
    expect(checkSchedule(body([item(0, { start: "2026-12-21T23:50:00.000Z", end: "2026-12-22T00:30:00.000Z" })])).ok).toBe(true);
  });
  it("refuses end not after start, unsorted items, duplicates", () => {
    expect(checkSchedule(body([item(0, { end: item(0).start })])).ok).toBe(false);
    expect(checkSchedule(body([item(2), item(1)])).ok).toBe(false);
    expect(checkSchedule(body([item(1), item(1)])).ok).toBe(false);
  });
  it("applies the title, subtitle and kind limits", () => {
    expect(checkSchedule(body([item(0, { title: "" })])).ok).toBe(false);
    expect(checkSchedule(body([item(0, { title: "x".repeat(201) })])).ok).toBe(false);
    expect(checkSchedule(body([item(0, { title: "x".repeat(200) })])).ok).toBe(true);
    expect(checkSchedule(body([item(0, { subtitle: "x".repeat(301) })])).ok).toBe(false);
    expect(checkSchedule(body([item(0, { kind: "scene" })])).ok).toBe(false);
  });
  it("refuses more than 5000 items", () => {
    const many = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => item(i % 100, { id: `x${i}` }));
    expect(checkSchedule(body(many)).ok).toBe(false);
  });
  it("refuses non-objects and junk dates", () => {
    expect(checkSchedule(null).ok).toBe(false);
    expect(checkSchedule("x").ok).toBe(false);
    expect(checkSchedule(body([], { from: "tomorrow" })).ok).toBe(false);
  });
});

describe("now-airing body", () => {
  it("needs a title when live", () => {
    expect(checkNowAiring({ live: true }).ok).toBe(false);
    expect(checkNowAiring({ live: true, title: "One Piece", kind: "file" }).ok).toBe(true);
  });
  it("accepts off air with nothing else", () => {
    expect(checkNowAiring({ live: false }).ok).toBe(true);
  });
  it("refuses a missing live flag and a bad kind", () => {
    expect(checkNowAiring({ title: "x" }).ok).toBe(false);
    expect(checkNowAiring({ live: true, title: "x", kind: "scene" }).ok).toBe(false);
  });
});
