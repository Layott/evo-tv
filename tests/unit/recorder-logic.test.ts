import { describe, expect, it } from "vitest";
import { parseMediaPlaylist, pickNewSegments, segmentKey, thumbnailRung } from "../../deploy/restream/recorder-logic.mjs";

const NGINX = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA-SEQUENCE:40
#EXT-X-TARGETDURATION:2
#EXT-X-DISCONTINUITY
#EXTINF:2.000,
stream_a_low-40.ts
#EXTINF:2.067,
stream_a_low-41.ts
#EXT-X-DISCONTINUITY
#EXTINF:1.933,
stream_a_low-42.ts
`;

const T0 = Date.parse("2026-12-22T15:00:00.000Z");
const at = (number: number, startMs: number, discontinuity = false) => ({
  name: `stream_a_low-${number}.ts`,
  number,
  durationMs: 2000,
  discontinuity,
  startMs,
});

describe("reading nginx playlists", () => {
  it("returns each segment with nginx's number, its length and any discontinuity before it", () => {
    expect(parseMediaPlaylist(NGINX)).toEqual([
      { name: "stream_a_low-40.ts", number: 40, durationMs: 2000, discontinuity: true },
      { name: "stream_a_low-41.ts", number: 41, durationMs: 2067, discontinuity: false },
      { name: "stream_a_low-42.ts", number: 42, durationMs: 1933, discontinuity: true },
    ]);
  });

  it("reads CRLF playlists and ignores lines that are not segments", () => {
    expect(parseMediaPlaylist(NGINX.replace(/\n/g, "\r\n"))).toHaveLength(3);
    expect(parseMediaPlaylist("#EXTM3U\n#EXTINF:2.0,\nnot-a-fragment.m3u8\n")).toEqual([]);
  });
});

describe("choosing what to record", () => {
  const segments = [at(40, T0 - 30_000), at(41, T0 + 1_000), at(42, T0 + 3_000), at(43, T0 + 5_000)];

  it("starts a new recording at the broadcast, never with leftovers from before it", () => {
    const got = pickNewSegments(segments, { lastNumber: null, lastStartMs: null, sessionStartMs: T0, endedAtMs: null });
    expect(got.map((s) => s.number)).toEqual([41, 42, 43]);
  });

  it("takes only segments that started after the last one recorded", () => {
    const got = pickNewSegments(segments, { lastNumber: 42, lastStartMs: T0 + 3_000, sessionStartMs: T0, endedAtMs: null });
    expect(got.map((s) => s.number)).toEqual([43]);
    expect(got[0].discontinuity).toBe(false);
  });

  it("marks a gap when segments were never copied", () => {
    const got = pickNewSegments([at(45, T0 + 9_000), at(46, T0 + 11_000)], {
      lastNumber: 42,
      lastStartMs: T0 + 3_000,
      sessionStartMs: T0,
      endedAtMs: null,
    });
    expect(got.map((s) => s.discontinuity)).toEqual([true, false]);
  });

  it("follows nginx when its numbering restarts, by time, and marks the break", () => {
    const got = pickNewSegments([at(0, T0 + 60_000), at(1, T0 + 62_000)], {
      lastNumber: 43,
      lastStartMs: T0 + 5_000,
      sessionStartMs: T0,
      endedAtMs: null,
    });
    expect(got.map((s) => [s.number, s.discontinuity])).toEqual([
      [0, true],
      [1, false],
    ]);
  });

  it("keeps a discontinuity nginx itself wrote", () => {
    const got = pickNewSegments([at(44, T0 + 7_000, true)], { lastNumber: 43, lastStartMs: T0 + 5_000, sessionStartMs: T0, endedAtMs: null });
    expect(got[0].discontinuity).toBe(true);
  });

  it("never lets the next broadcast leak into one that has ended", () => {
    const got = pickNewSegments(segments, { lastNumber: 41, lastStartMs: T0 + 1_000, sessionStartMs: T0, endedAtMs: T0 + 4_000 });
    expect(got.map((s) => s.number)).toEqual([42]);
  });
});

describe("storage keys and thumbnails", () => {
  it("stores segments under the folder the app chose, by rung and sequence", () => {
    expect(segmentKey("recordings/rec_x", "_mid", 7)).toBe("recordings/rec_x/_mid/7.ts");
  });

  it("takes the thumbnail from the best rung available", () => {
    expect(thumbnailRung(["_low", "_hi", "_mid"])).toBe("_hi");
    expect(thumbnailRung(["_low"])).toBe("_low");
    expect(thumbnailRung([])).toBeNull();
  });
});
