import { describe, expect, it } from "vitest";

import {
  CHANNEL_BREAKS_DEFAULT,
  UP_NEXT_STYLES,
  OVERLAY_STYLES,
  legacyFields,
  lowerThirdOffsets,
  mergeV1IntoV2,
  type ChannelBreaksV1Body,
  normalizeChannelBreaks,
  normalizeOnAirOverride,
  pickDesign,
  resolveOnAir,
  upNextOffsets,
} from "@/lib/channel-breaks-shape";
import { channelBreaksV1Schema, channelBreaksV2Schema } from "@/lib/channel-breaks-schema";

describe("normalizeChannelBreaks: upgrading a version 1 row", () => {
  const v1 = {
    enabled: true,
    adIntervalMin: 15,
    adMaxSec: 40,
    overlayIntervalMin: 12,
    overlayDurationSec: 9,
    fillerOnDrop: false,
    lowerThirdStyles: ["slab", "bar"],
    lowerThirdUrl: " https://x/l.png ",
    upNextStyles: ["split"],
    upNextUrl: "",
    upNextLeadMin: 3,
    upNextSec: 14,
  };

  it("keeps what was on air: lower third on a clock, full-screen card once", () => {
    const s = normalizeChannelBreaks(v1);
    expect(s.version).toBe(2);
    expect(s.enabled).toBe(true);
    expect(s.adIntervalMin).toBe(15);
    expect(s.fillerOnDrop).toBe(false);
    expect(s.lowerThird).toMatchObject({
      enabled: true,
      mode: "everyMinutes",
      everyMin: 12,
      durationSec: 9,
      designs: ["slab", "bar"],
      url: "https://x/l.png",
    });
    expect(s.upNext).toMatchObject({
      enabled: true,
      times: 1,
      leadMin: 3,
      holdSec: 14,
      designs: ["split"],
    });
  });

  it("reads an old 0 or an old empty list as Off", () => {
    expect(normalizeChannelBreaks({ ...v1, overlayIntervalMin: 0 }).lowerThird.enabled).toBe(false);
    expect(normalizeChannelBreaks({ ...v1, lowerThirdStyles: [] }).lowerThird.enabled).toBe(false);
    expect(normalizeChannelBreaks({ ...v1, upNextLeadMin: 0 }).upNext.enabled).toBe(false);
    expect(normalizeChannelBreaks({ ...v1, upNextStyles: [] }).upNext.enabled).toBe(false);
  });

  it("an old lower third needed the master switch, so master off reads as Off", () => {
    expect(normalizeChannelBreaks({ ...v1, enabled: false }).lowerThird.enabled).toBe(false);
    // the full-screen card never needed it
    expect(normalizeChannelBreaks({ ...v1, enabled: false }).upNext.enabled).toBe(true);
  });

  it("falls back to the single saved style, then to all five", () => {
    expect(normalizeChannelBreaks({ lowerThirdStyle: "plate" }).lowerThird.designs).toEqual(["plate"]);
    expect(normalizeChannelBreaks({}).lowerThird.designs).toEqual([...OVERLAY_STYLES]);
    expect(normalizeChannelBreaks({}).upNext.designs).toEqual([...UP_NEXT_STYLES]);
  });

  it("never throws and returns a full shape for junk", () => {
    for (const junk of [null, undefined, 5, "x", [], { version: 2 }]) {
      const s = normalizeChannelBreaks(junk);
      expect(s.version).toBe(2);
      expect(s.lowerThird.designs.length).toBeGreaterThan(0);
    }
    expect(normalizeChannelBreaks(undefined)).toEqual(normalizeChannelBreaks({}));
  });
});

describe("normalizeChannelBreaks: version 2", () => {
  it("round-trips and keeps repeats and order", () => {
    const saved = normalizeChannelBreaks({
      ...CHANNEL_BREAKS_DEFAULT,
      lowerThird: {
        enabled: true,
        designs: ["bar", "slab", "bar"],
        mode: "perProgramme",
        times: 4,
        everyMin: 10,
        durationSec: 8,
        url: "",
      },
    });
    expect(saved.lowerThird.designs).toEqual(["bar", "slab", "bar"]);
    expect(normalizeChannelBreaks(saved)).toEqual(saved);
  });

  it("an empty list stays empty and clamps out of range numbers", () => {
    const s = normalizeChannelBreaks({
      version: 2,
      lowerThird: { enabled: true, designs: [], times: 99, durationSec: 1 },
      upNext: { enabled: true, designs: ["nope", "band"], times: 0, leadMin: 500, holdSec: 500 },
    });
    expect(s.lowerThird.designs).toEqual([]);
    expect(s.lowerThird.times).toBe(12);
    expect(s.lowerThird.durationSec).toBe(3);
    expect(s.upNext.designs).toEqual(["band"]);
    expect(s.upNext.times).toBe(1);
    expect(s.upNext.leadMin).toBe(60);
    expect(s.upNext.holdSec).toBe(60);
  });
});

describe("resolveOnAir: channel or stream", () => {
  const channel = normalizeChannelBreaks({
    ...CHANNEL_BREAKS_DEFAULT,
    enabled: true,
    lowerThird: { ...CHANNEL_BREAKS_DEFAULT.lowerThird, enabled: true },
  });
  const own = normalizeOnAirOverride({
    lowerThird: { enabled: false, designs: ["ticker"] },
    upNext: { enabled: true, designs: ["lineup"], times: 2, leadMin: 5 },
  })!;

  it("uses the channel when the stream has nothing", () => {
    const r = resolveOnAir(channel, null);
    expect(r.source).toBe("channel");
    expect(r.lowerThird).toEqual(channel.lowerThird);
  });

  it("swaps in the stream's own pair and leaves ads and filler channel-wide", () => {
    const r = resolveOnAir(channel, own);
    expect(r.source).toBe("stream");
    expect(r.lowerThird.enabled).toBe(false);
    expect(r.lowerThird.designs).toEqual(["ticker"]);
    expect(r.upNext.times).toBe(2);
    expect(r.enabled).toBe(true);
    expect(r.adIntervalMin).toBe(channel.adIntervalMin);
    expect(r.fillerOnDrop).toBe(channel.fillerOnDrop);
  });

  it("a half saved override reads as no override", () => {
    expect(normalizeOnAirOverride(null)).toBeNull();
    expect(normalizeOnAirOverride({ lowerThird: {} })).toBeNull();
    expect(normalizeOnAirOverride({ upNext: {} })).toBeNull();
  });

  it("an override with the stream's cards off really is off", () => {
    const off = normalizeOnAirOverride({ lowerThird: { enabled: false }, upNext: { enabled: false } })!;
    const r = resolveOnAir(channel, off);
    expect(r.lowerThird.enabled).toBe(false);
    expect(r.upNext.enabled).toBe(false);
  });
});

describe("pickDesign", () => {
  it("walks the list in order, repeats included, and wraps", () => {
    const list = ["a", "b", "a"];
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => pickDesign(list, n, "z"))).toEqual([
      "a", "b", "a", "a", "b", "a", "a",
    ]);
  });
  it("uses the fallback for an empty list and tolerates negatives", () => {
    expect(pickDesign([], 3, "z")).toBe("z");
    expect(pickDesign(["a", "b"], -1, "z")).toBe("b");
  });
});

describe("lowerThirdOffsets: when it goes up through a programme", () => {
  it("spreads N evenly and never at the very start or end", () => {
    expect(lowerThirdOffsets(3, 3600, 8)).toEqual([900, 1800, 2700]);
    expect(lowerThirdOffsets(1, 600, 8)).toEqual([300]);
  });
  it("drops appearances that would overlap or overrun", () => {
    const o = lowerThirdOffsets(12, 60, 20);
    for (let i = 1; i < o.length; i += 1) expect(o[i]! - o[i - 1]!).toBeGreaterThanOrEqual(20);
    expect(o.every((n) => n + 20 <= 60)).toBe(true);
  });
  it("gives nothing for an unknown programme length", () => {
    expect(lowerThirdOffsets(3, 0, 8)).toEqual([]);
    expect(lowerThirdOffsets(0, 3600, 8)).toEqual([]);
  });
});

describe("upNextOffsets: seconds before the programme", () => {
  it("one card goes up at the lead time", () => {
    expect(upNextOffsets(1, 120, 10)).toEqual([120]);
  });
  it("two cards: 2 minutes out, then 30 seconds out", () => {
    expect(upNextOffsets(2, 120, 10)).toEqual([120, 30]);
  });
  it("more cards spread evenly in between", () => {
    expect(upNextOffsets(3, 120, 10)).toEqual([120, 75, 30]);
  });
  it("drops a card that would overlap the previous one", () => {
    expect(upNextOffsets(4, 60, 20)).toEqual([60, 40]);
  });
  it("falls back to one card when the lead is no longer than the final slot", () => {
    expect(upNextOffsets(3, 30, 10)).toEqual([30]);
  });
  it("gives nothing when the card could not finish before the programme", () => {
    expect(upNextOffsets(1, 5, 10)).toEqual([]);
  });
  it("never schedules a card that ends after the programme starts", () => {
    for (const times of [1, 2, 3, 4]) {
      for (const lead of [1, 2, 5, 60]) {
        for (const hold of [3, 10, 60]) {
          for (const o of upNextOffsets(times, lead * 60, hold)) expect(o).toBeGreaterThanOrEqual(hold);
        }
      }
    }
  });
});

describe("legacyFields: what the shipped apps still read", () => {
  it("reports Off as 0 and empty lists", () => {
    const s = normalizeChannelBreaks({ version: 2 });
    const l = legacyFields(s);
    expect(l.overlayIntervalMin).toBe(0);
    expect(l.lowerThirdStyles).toEqual([]);
  });
  it("reports a clock lower third and an on full-screen card", () => {
    const s = normalizeChannelBreaks({
      version: 2,
      lowerThird: { enabled: true, mode: "everyMinutes", everyMin: 7, designs: ["stack"] },
      upNext: { enabled: true, leadMin: 4, holdSec: 12, designs: ["band"] },
    });
    expect(legacyFields(s)).toMatchObject({
      overlayIntervalMin: 7,
      lowerThirdStyles: ["stack"],
      upNextLeadMin: 4,
      upNextSec: 12,
      upNextStyles: ["band"],
    });
  });
});

describe("admin body schemas", () => {
  it("accepts the default as a version 2 body", () => {
    expect(channelBreaksV2Schema.safeParse(CHANNEL_BREAKS_DEFAULT).success).toBe(true);
  });
  it("rejects an unknown design and an out of range count", () => {
    const bad = { ...CHANNEL_BREAKS_DEFAULT, lowerThird: { ...CHANNEL_BREAKS_DEFAULT.lowerThird, designs: ["nope"] } };
    expect(channelBreaksV2Schema.safeParse(bad).success).toBe(false);
    const many = { ...CHANNEL_BREAKS_DEFAULT, upNext: { ...CHANNEL_BREAKS_DEFAULT.upNext, times: 9 } };
    expect(channelBreaksV2Schema.safeParse(many).success).toBe(false);
  });
  it("still accepts the version 1 body the shipped app sends", () => {
    const v1 = {
      enabled: true, adIntervalMin: 20, adMaxSec: 30, overlayIntervalMin: 10,
      overlayDurationSec: 8, fillerOnDrop: true,
    };
    expect(channelBreaksV1Schema.safeParse(v1).success).toBe(true);
  });
});

describe("mergeV1IntoV2: the shipped app saving over version 2 settings", () => {
  const stored = normalizeChannelBreaks({
    version: 2,
    enabled: true,
    adIntervalMin: 20,
    adMaxSec: 30,
    fillerOnDrop: true,
    lowerThird: {
      enabled: true,
      designs: ["slab", "bar", "slab", "stack"],
      mode: "perProgramme",
      times: 3,
      everyMin: 15,
      durationSec: 9,
      url: "https://x/l.png",
    },
    upNext: {
      enabled: true,
      designs: ["split", "centre", "split"],
      times: 3,
      leadMin: 4,
      holdSec: 12,
      url: "https://x/u.png",
    },
  });

  /** What the old screen loads and sends back untouched. */
  const roundTrip = (): ChannelBreaksV1Body => {
    const f = legacyFields(stored);
    return {
      enabled: stored.enabled,
      adIntervalMin: stored.adIntervalMin,
      adMaxSec: stored.adMaxSec,
      fillerOnDrop: stored.fillerOnDrop,
      ...f,
    };
  };

  it("an untouched round trip changes nothing", () => {
    expect(mergeV1IntoV2(stored, roundTrip())).toEqual(stored);
  });

  it("changing only adIntervalMin leaves times, order and switches alone", () => {
    const out = mergeV1IntoV2(stored, { ...roundTrip(), adIntervalMin: 45 });
    expect(out).toEqual({ ...stored, adIntervalMin: 45 });
    expect(out.lowerThird.times).toBe(3);
    expect(out.lowerThird.mode).toBe("perProgramme");
    expect(out.lowerThird.designs).toEqual(["slab", "bar", "slab", "stack"]);
    expect(out.upNext.times).toBe(3);
    expect(out.upNext.designs).toEqual(["split", "centre", "split"]);
  });

  it("a body that omits the optional fields touches no card setting", () => {
    const out = mergeV1IntoV2(stored, {
      enabled: false,
      adIntervalMin: 20,
      adMaxSec: 30,
      overlayIntervalMin: 0,
      overlayDurationSec: 9,
      fillerOnDrop: true,
    });
    expect(out.enabled).toBe(false);
    expect(out.lowerThird).toEqual(stored.lowerThird);
    expect(out.upNext).toEqual(stored.upNext);
  });

  it("an edited field maps onto version 2 and only that card changes", () => {
    const out = mergeV1IntoV2(stored, { ...roundTrip(), upNextLeadMin: 0, overlayDurationSec: 15 });
    expect(out.upNext.enabled).toBe(false);
    expect(out.upNext.times).toBe(3);
    expect(out.upNext.designs).toEqual(stored.upNext.designs);
    expect(out.lowerThird.durationSec).toBe(15);
    expect(out.lowerThird.times).toBe(3);
  });

  it("an old clock interval switches the lower third on as a clock", () => {
    const off = { ...stored, lowerThird: { ...stored.lowerThird, enabled: false } };
    const f = legacyFields(off);
    const out = mergeV1IntoV2(off, {
      enabled: true,
      adIntervalMin: 20,
      adMaxSec: 30,
      fillerOnDrop: true,
      ...f,
      overlayIntervalMin: 8,
    });
    expect(out.lowerThird).toMatchObject({ enabled: true, mode: "everyMinutes", everyMin: 8 });
    expect(out.lowerThird.designs).toEqual(stored.lowerThird.designs);
  });
});
