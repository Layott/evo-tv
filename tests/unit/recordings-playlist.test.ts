import { describe, expect, it } from "vitest";
import { buildMediaPlaylist, type PlaylistSegment } from "@/lib/recordings/playlist";

function seg(seq: number, over: Partial<PlaylistSegment> = {}): PlaylistSegment {
  return {
    seq,
    durationMs: 2000,
    discontinuity: false,
    programDateTime: `2026-12-22T15:00:${String(seq * 2).padStart(2, "0")}.000Z`,
    url: `https://cdn.example/recordings/rec_x/_low/${seq}.ts`,
    ...over,
  };
}

describe("media playlist for a recording", () => {
  it("is an EVENT playlist without ENDLIST while the broadcast runs (live rewind)", () => {
    const p = buildMediaPlaylist([seg(0), seg(1)], false);
    expect(p).toContain("#EXT-X-PLAYLIST-TYPE:EVENT");
    expect(p).not.toContain("#EXT-X-ENDLIST");
  });

  it("is a VOD playlist ending in ENDLIST once the recording is finished (the replay)", () => {
    const p = buildMediaPlaylist([seg(0), seg(1)], true);
    expect(p).toContain("#EXT-X-PLAYLIST-TYPE:VOD");
    expect(p.trimEnd().endsWith("#EXT-X-ENDLIST")).toBe(true);
  });

  it("starts at media sequence 0 and lists segments in seq order whatever order they arrive in", () => {
    const p = buildMediaPlaylist([seg(2), seg(0), seg(1)], true);
    expect(p).toContain("#EXT-X-MEDIA-SEQUENCE:0");
    const urls = p.split("\n").filter((l) => l.startsWith("https://"));
    expect(urls).toEqual([0, 1, 2].map((n) => `https://cdn.example/recordings/rec_x/_low/${n}.ts`));
  });

  it("sets the target duration to the longest segment rounded up, never below 1", () => {
    expect(buildMediaPlaylist([seg(0, { durationMs: 2100 }), seg(1)], true)).toContain("#EXT-X-TARGETDURATION:3");
    expect(buildMediaPlaylist([seg(0, { durationMs: 2000 })], true)).toContain("#EXT-X-TARGETDURATION:2");
    expect(buildMediaPlaylist([], false)).toContain("#EXT-X-TARGETDURATION:1");
  });

  it("writes EXTINF with millisecond precision", () => {
    expect(buildMediaPlaylist([seg(0, { durationMs: 2033 })], true)).toContain("#EXTINF:2.033,");
  });

  it("marks a break in the timeline, but never before the first segment", () => {
    const p = buildMediaPlaylist([seg(0, { discontinuity: true }), seg(1), seg(2, { discontinuity: true })], true);
    const lines = p.split("\n");
    expect(lines.filter((l) => l === "#EXT-X-DISCONTINUITY")).toHaveLength(1);
    const at = lines.indexOf("#EXT-X-DISCONTINUITY");
    expect(lines.slice(at).find((l) => l.startsWith("https://"))).toBe("https://cdn.example/recordings/rec_x/_low/2.ts");
  });

  it("carries the program date time of each segment so rungs line up when the player switches quality", () => {
    const p = buildMediaPlaylist([seg(0), seg(1, { programDateTime: null })], true);
    expect(p).toContain("#EXT-X-PROGRAM-DATE-TIME:2026-12-22T15:00:00.000Z");
    expect(p.match(/PROGRAM-DATE-TIME/g)).toHaveLength(1);
  });
});
