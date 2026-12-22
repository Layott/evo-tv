import { afterEach, describe, expect, it } from "vitest";
import { dvrPlaybackUrlFor, vodPlaybackUrlFor } from "@/lib/video/playback-url";
import { readPlaybackTicket } from "@/lib/video/playback-ticket";

const saved = process.env.BETTER_AUTH_URL;
afterEach(() => {
  process.env.BETTER_AUTH_URL = saved;
});

describe("replay playback URLs", () => {
  it("hands a replay out absolute and ticketed, so the native player can open it and HD follows the viewer", () => {
    process.env.BETTER_AUTH_URL = "https://api.example";
    const url = vodPlaybackUrlFor("/api/replays/rec_0123456789abcdef0123/master.m3u8", true);
    expect(url.startsWith("https://api.example/api/replays/rec_0123456789abcdef0123/master.m3u8?k=")).toBe(true);
    expect(readPlaybackTicket(new URL(url).searchParams.get("k")).hd).toBe(true);
    const sd = vodPlaybackUrlFor("/api/replays/rec_0123456789abcdef0123/master.m3u8", false);
    expect(readPlaybackTicket(new URL(sd).searchParams.get("k")).hd).toBe(false);
  });

  it("leaves an uploaded video's URL exactly as stored", () => {
    const cdn = "https://evotv-media.fra1.cdn.digitaloceanspaces.com/uploads/abc/master.m3u8";
    expect(vodPlaybackUrlFor(cdn, true)).toBe(cdn);
    expect(vodPlaybackUrlFor("", true)).toBe("");
  });

  it("points live rewind at the open recording's master with the same ticket rule", () => {
    process.env.BETTER_AUTH_URL = "https://api.example/";
    const url = dvrPlaybackUrlFor("rec_0123456789abcdef0123", false);
    expect(url.startsWith("https://api.example/api/replays/rec_0123456789abcdef0123/master.m3u8?k=")).toBe(true);
  });
});
