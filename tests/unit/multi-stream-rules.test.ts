import { describe, expect, it } from "vitest";

import {
  addStream,
  bringIn,
  clampLayout,
  EMPTY_LAYOUT,
  giveSound,
  isFocused,
  isMuted,
  removeStream,
  restoreLayout,
  serializeLayout,
  swapStream,
  toggleBig,
  type Layout,
} from "@/lib/multi-stream/layout";
import {
  BACKGROUND_MAX_HEIGHT,
  capHeightFor,
  capLevelIndex,
  cappedPlaybackUrl,
  tileLimit,
} from "@/lib/multi-stream/rules";
import { filterMaster } from "@/lib/video/master-playlist";

const fill = (ids: string[], limit = 4): Layout => ids.reduce((l, id) => addStream(l, id, limit), EMPTY_LAYOUT);

describe("tile limit per device class", () => {
  it("is two on a phone and four on a computer", () => {
    expect(tileLimit("phone")).toBe(2);
    expect(tileLimit("desktop")).toBe(4);
    expect(fill(["a", "b", "c"], tileLimit("phone")).ids).toEqual(["a", "b"]);
    expect(fill(["a", "b", "c", "d", "e"], tileLimit("desktop")).ids).toEqual(["a", "b", "c", "d"]);
  });

  it("trims to the smaller screen without keeping a removed tile's sound", () => {
    const four = giveSound(fill(["a", "b", "c", "d"]), "d");
    const two = clampLayout(four, 2);
    expect(two.ids).toEqual(["a", "b"]);
    expect(two.soundId).toBe("a");
  });
});

describe("sound and focus", () => {
  it("gives the sound to exactly one tile", () => {
    const l = giveSound(fill(["a", "b", "c"]), "b");
    expect(l.ids.filter((id) => !isMuted(l, id))).toEqual(["b"]);
    expect(l.ids.filter((id) => isFocused(l, id))).toEqual(["b"]);
  });

  it("starts with the first tile and passes the sound on when that tile goes", () => {
    const l = fill(["a", "b"]);
    expect(l.soundId).toBe("a");
    expect(removeStream(l, "a").soundId).toBe("b");
  });

  it("makes a tile big with the sound, and back again", () => {
    const big = toggleBig(fill(["a", "b"]), "b");
    expect(big).toMatchObject({ bigId: "b", soundId: "b" });
    expect(toggleBig(big, "b").bigId).toBeNull();
  });

  it("carries sound and size over to a swapped in stream", () => {
    const l = swapStream(toggleBig(fill(["a", "b"]), "a"), "a", "c");
    expect(l).toEqual({ ids: ["c", "b"], soundId: "c", bigId: "c" });
  });

  it("brings in a stream asked for by name, even on a full screen", () => {
    expect(bringIn(fill(["a"]), "b", 2)).toMatchObject({ ids: ["a", "b"], soundId: "b" });
    expect(bringIn(fill(["a", "b"], 2), "c", 2)).toMatchObject({ ids: ["a", "c"], soundId: "c" });
    expect(bringIn(fill(["a", "b"]), "b", 2)).toMatchObject({ ids: ["a", "b"], soundId: "b" });
  });

  it("remembers the layout but only brings back what is still live and fits", () => {
    const saved = serializeLayout(toggleBig(fill(["a", "b", "c"]), "c"));
    expect(restoreLayout(saved, ["c", "b"], 2)).toEqual({ ids: ["b", "c"], soundId: "c", bigId: "c" });
    expect(restoreLayout(saved, ["b"], 4)).toEqual({ ids: ["b"], soundId: "b", bigId: null });
    expect(restoreLayout("not json", ["a"], 4)).toEqual(EMPTY_LAYOUT);
  });
});

describe("the data rule: only the focused tile climbs", () => {
  it("caps the others at 480p", () => {
    expect(capHeightFor(true)).toBeNull();
    expect(capHeightFor(false)).toBe(BACKGROUND_MAX_HEIGHT);
    expect(BACKGROUND_MAX_HEIGHT).toBe(480);
  });

  it("picks the highest level under the cap for hls.js", () => {
    expect(capLevelIndex([360, 480, 720, 1080], 480)).toBe(1);
    expect(capLevelIndex([360, 480, 720, 1080], null)).toBe(-1);
    expect(capLevelIndex([1080, 720], 480)).toBe(1);
    expect(capLevelIndex([0], 480)).toBe(-1);
  });

  it("caps only our own master URL", () => {
    expect(cappedPlaybackUrl("https://api.x/api/hls/s/master.m3u8?k=t")).toBe(
      "https://api.x/api/hls/s/master.m3u8?k=t&max=480",
    );
    expect(cappedPlaybackUrl("https://cdn.x/live.m3u8")).toBe("https://cdn.x/live.m3u8");
  });

  const ORIGIN = "https://api.x/hls/s.m3u8";
  const rung = (size: string, suffix: string) => [`#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=${size}`, `s${suffix}.m3u8`];
  const MASTER = [
    "#EXTM3U",
    ...rung("640x360", "_low"),
    ...rung("854x480", "_mid"),
    ...rung("1280x720", "_hi"),
  ].join("\n");

  it("drops the taller rungs from the manifest even for an HD ticket", () => {
    const out = filterMaster({ master: MASTER, originUrl: ORIGIN, hd: true, maxHeight: 480 });
    expect(out.playlist).toContain("s_mid.m3u8");
    expect(out.playlist).not.toContain("s_hi.m3u8");
  });

  it("never caps a manifest down to nothing", () => {
    const only = ["#EXTM3U", ...rung("1280x720", "_hi")].join("\n");
    const out = filterMaster({ master: only, originUrl: ORIGIN, hd: true, maxHeight: 480 });
    expect(out.playlist).toContain("s_hi.m3u8");
  });
});
