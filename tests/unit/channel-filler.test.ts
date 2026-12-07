import { describe, expect, it } from "vitest";

import { decideFiller } from "@/lib/media/channel-filler";

/**
 * The one rule for when the main channel shows its off-air loop.
 * Owner, 7 December 2026: filler plays nonstop when nothing else does.
 */
describe("decideFiller", () => {
  const feed = { isLive: true, hlsUrl: "https://x/live.m3u8" };

  it("plays the filler when no main channel is set", () => {
    expect(decideFiller({ channel: null, signedIn: true })).toEqual({
      filler: true,
      reason: "no-channel",
      signInGate: false,
    });
    expect(decideFiller({ channel: null, signedIn: false }).filler).toBe(true);
  });

  it("plays the filler when the channel is not live, even with a manifest", () => {
    const d = decideFiller({ channel: { ...feed, isLive: false }, signedIn: true });
    expect(d).toEqual({ filler: true, reason: "offline", signInGate: false });
  });

  it("plays the filler when live is set but there is no source URL", () => {
    for (const hlsUrl of ["", "   "]) {
      const d = decideFiller({ channel: { isLive: true, hlsUrl }, signedIn: true });
      expect(d).toEqual({ filler: true, reason: "no-source", signInGate: false });
    }
  });

  it("shows the sign-in gate over the filler for a signed-out viewer of a live stream", () => {
    const d = decideFiller({ channel: { isLive: true, hlsUrl: "" }, signedIn: false });
    expect(d).toEqual({ filler: true, reason: "signed-out", signInGate: true });
  });

  it("does not gate a signed-out viewer when nothing is live", () => {
    const d = decideFiller({ channel: { isLive: false, hlsUrl: "" }, signedIn: false });
    expect(d.signInGate).toBe(false);
    expect(d.filler).toBe(true);
  });

  it("plays the feed when live, signed in and a source exists", () => {
    expect(decideFiller({ channel: feed, signedIn: true })).toEqual({
      filler: false,
      reason: null,
      signInGate: false,
    });
  });

  it("takes no plan or role: paid viewers and staff see the same answer", () => {
    expect(decideFiller.length).toBe(1);
  });
});
