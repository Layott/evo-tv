import { describe, expect, it } from "vitest";
import { sameVideo, tokenOf, withToken } from "@/lib/video/playback-src";

const live = "https://api.example/api/hls/s1/master.m3u8?t=aaa.bbb";
const file = "https://api.example/api/media/aaa.bbb/video.mp4";

describe("the address a player keeps", () => {
  it("is the same video when only the token changed", () => {
    expect(sameVideo(live, live.replace("aaa.bbb", "ccc.ddd"))).toBe(true);
    expect(sameVideo(file, file.replace("aaa.bbb", "ccc.ddd"))).toBe(true);
  });
  it("is another video when anything else changed", () => {
    expect(sameVideo(live, live.replace("s1", "s2"))).toBe(false);
    expect(sameVideo(file, live)).toBe(false);
    expect(sameVideo("", live)).toBe(false);
  });
  it("swaps in a renewed token", () => {
    expect(tokenOf(live)).toBe("aaa.bbb");
    expect(withToken(live, "new.one")).toBe("https://api.example/api/hls/s1/master.m3u8?t=new.one");
    expect(withToken(file, "new.one")).toBe("https://api.example/api/media/new.one/video.mp4");
    expect(tokenOf("https://cdn.example/a.m3u8")).toBeNull();
  });
});
