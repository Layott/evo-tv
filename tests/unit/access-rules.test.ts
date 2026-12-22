/** Pay per view: who may play what, with no database. */
import { describe, expect, it } from "vitest";

import { decide, expiryFor, vodTarget, type PaidBook } from "@/lib/access/rules";

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const day = (n: number) => new Date(NOW + n * 86_400_000).toISOString();
const book = (over: Partial<PaidBook> = {}): PaidBook => ({
  onSale: new Map([["vod:v1", { includedFor: "none", since: day(-10) }]]),
  passes: [],
  staff: false,
  tier: "free",
  ...over,
});
const pass = (expiresAt: string | null, itemId = "v1") => ({ itemType: "vod" as const, itemId, includesReplay: false, expiresAt });
const v1 = { type: "vod" as const, id: "v1" };

describe("an item with nothing on sale", () => {
  it("is left to the ordinary rules", () => {
    expect(decide(book(), { type: "vod", id: "other" }, NOW)).toEqual({ paid: false });
  });
});

describe("a bought pass", () => {
  it("is refused before purchase, even on Premium Plus", () => {
    expect(decide(book({ tier: "plus" }), v1, NOW)).toEqual({ paid: true, allowed: false });
  });
  it("for ever stays open", () => {
    const b = book({ passes: [pass(null)] });
    expect(decide(b, v1, NOW + 3650 * 86_400_000)).toMatchObject({ allowed: true, grant: "purchase", expiresAt: null });
  });
  it("for 30 days ends on the thirtieth day", () => {
    const ends = expiryFor(NOW, 30)!;
    const b = book({ passes: [pass(ends)] });
    expect(decide(b, v1, NOW + 29 * 86_400_000)).toMatchObject({ allowed: true, expiresAt: day(30) });
    expect(decide(b, v1, NOW + 30 * 86_400_000)).toEqual({ paid: true, allowed: false });
  });
  it("for another item opens nothing", () => {
    expect(decide(book({ passes: [pass(null, "v2")] }), v1, NOW)).toEqual({ paid: true, allowed: false });
  });
});

describe("members, by the item's own choice", () => {
  const sold = (includedFor: "none" | "plus" | "premium") => new Map([["vod:v1", { includedFor, since: day(-1) }]]);
  it.each([
    ["none", "premium", false],
    ["none", "plus", false],
    ["premium", "premium", true],
    ["premium", "plus", true],
    ["premium", "supporter", false],
    ["plus", "premium", false],
    ["plus", "plus", true],
  ] as const)("included for %s, a %s member: %s", (includedFor, tier, allowed) => {
    expect(decide(book({ onSale: sold(includedFor), tier }), v1, NOW)).toMatchObject({ paid: true, allowed });
  });
  it("staff always", () => {
    expect(decide(book({ staff: true }), v1, NOW)).toMatchObject({ allowed: true, grant: "staff" });
  });
});

describe("the replay of a channel on sale", () => {
  const onSale = new Map([["stream:s1", { includedFor: "none" as const, since: day(-5) }]]);
  const replay = (publishedDaysAgo: number) =>
    vodTarget({ id: "r1", streamId: "s1", isReplay: true, publishedAt: day(-publishedDaysAgo), durationSec: 3600 });
  const channelPass = (includesReplay: boolean) => [{ itemType: "stream" as const, itemId: "s1", includesReplay, expiresAt: null }];

  it("is closed, and opened by a pass that includes the replay", () => {
    expect(decide(book({ onSale }), replay(1), NOW)).toEqual({ paid: true, allowed: false });
    expect(decide(book({ onSale, passes: channelPass(false) }), replay(1), NOW)).toEqual({ paid: true, allowed: false });
    expect(decide(book({ onSale, passes: channelPass(true) }), replay(1), NOW)).toMatchObject({ allowed: true });
  });
  it("is left alone when the broadcast was over before the channel started selling", () => {
    expect(decide(book({ onSale }), replay(20), NOW)).toEqual({ paid: false });
  });
});
