import { describe, expect, it } from "vitest";
import { buildReplayMaster, type RungStats } from "@/lib/recordings/playlist";
import { filterMaster } from "@/lib/video/master-playlist";

const url = (rung: string) => `https://api.example/api/replays/rec_x/${rung}.m3u8`;
const stat = (rung: string, over: Partial<RungStats> = {}): RungStats => ({
  rung,
  segments: 100,
  durationMs: 200_000,
  bytes: 25_000_000, // 1,000,000 bps average over 200 s
  peakBps: 1_400_000,
  ...over,
});

describe("replay master playlist", () => {
  it("lists every rung that holds the broadcast, cheapest first, with real resolutions", () => {
    const { playlist, rungs } = buildReplayMaster([stat("_hi"), stat("_low"), stat("_mid")], url);
    expect(rungs).toEqual(["_low", "_mid", "_hi"]);
    expect(playlist).toContain("RESOLUTION=640x360");
    expect(playlist).toContain("RESOLUTION=1280x720");
    expect(playlist.indexOf("_low.m3u8")).toBeLessThan(playlist.indexOf("_hi.m3u8"));
  });

  it("advertises the measured peak as BANDWIDTH and the measured mean as AVERAGE-BANDWIDTH", () => {
    const { playlist } = buildReplayMaster([stat("_low")], url);
    expect(playlist).toContain("BANDWIDTH=1400000,AVERAGE-BANDWIDTH=1000000");
  });

  it("never advertises a peak below the average", () => {
    const { playlist } = buildReplayMaster([stat("_low", { peakBps: 0 })], url);
    expect(playlist).toContain("BANDWIDTH=1000000,AVERAGE-BANDWIDTH=1000000");
  });

  it("leaves out a rung with nothing in it, or one that covers too little of the broadcast", () => {
    const { rungs } = buildReplayMaster(
      [stat("_low"), stat("_mid", { segments: 0, durationMs: 0, bytes: 0 }), stat("_hi", { durationMs: 100_000 })],
      url,
    );
    expect(rungs).toEqual(["_low"]);
  });

  it("drops 720p and 1080p for a viewer without HD through the same filter as live", () => {
    const { playlist } = buildReplayMaster([stat("_low"), stat("_mid"), stat("_hi"), stat("_fhd")], url);
    const sd = filterMaster({ master: playlist, originUrl: url("master"), hd: false });
    expect(sd.keptVariants).toBe(2);
    expect(sd.playlist).not.toContain("_hi.m3u8");
    expect(sd.playlist).not.toContain("_fhd.m3u8");
    const hd = filterMaster({ master: playlist, originUrl: url("master"), hd: true });
    expect(hd.keptVariants).toBe(4);
  });

  it("has no rungs at all when nothing has been recorded", () => {
    expect(buildReplayMaster([], url).rungs).toEqual([]);
  });
});
