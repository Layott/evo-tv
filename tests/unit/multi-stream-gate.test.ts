/**
 * The server side of the Premium Plus gate: nobody else is handed a playback
 * ticket by the multi-stream endpoints, whatever the screen shows.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { decodeMediaToken } from "@/lib/access/token";
import { PLAN_CAPABILITIES, type TierId } from "@/lib/plans/model";

const viewer = vi.hoisted(() => ({ tier: null as string | null }));

vi.mock("@/lib/auth/guards", () => {
  const user = () => (viewer.tier ? { id: `u_${viewer.tier}`, role: "user" } : null);
  return {
    getCurrentUser: async () => user(),
    getSession: async () => (viewer.tier ? { user: user(), session: { id: `sess_${viewer.tier}` } } : null),
  };
});
vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));
vi.mock("@/lib/access/service", async () => ({
  loadPaidBook: async () => (await import("@/lib/access/rules")).EMPTY_BOOK,
}));
vi.mock("@/lib/api/entitlements", () => {
  const forTier = (tier: TierId) => ({
    tier,
    devices: 1,
    ...Object.fromEntries(PLAN_CAPABILITIES.plus.map((c) => [c, PLAN_CAPABILITIES[tier].includes(c)])),
  });
  return { NO_ENTITLEMENTS: forTier("free"), getEntitlements: async () => forTier(viewer.tier as TierId) };
});

const stream = (id: string) => ({
  id,
  title: id,
  streamerName: "s",
  thumbnailUrl: "",
  isPremium: false,
  isLive: id !== "off",
  hlsUrl: `https://origin.test/hls/${id}.m3u8`,
});
vi.mock("@/lib/api/streams", () => ({
  getStreamById: async (id: string) => (id === "missing" ? null : stream(id)),
  listLiveStreams: async () => [stream("a"), stream("b"), stream("c")],
}));

import { GET as tiles } from "@/app/api/multi-stream/tiles/route";
import { GET as home } from "@/app/api/multi-stream/route";

const ask = (query: string) => tiles(new NextRequest(`http://localhost/api/multi-stream/tiles?${query}`));

beforeEach(() => {
  viewer.tier = null;
  process.env.RTMP_HLS_BASE_URL = "https://origin.test/hls";
  process.env.BETTER_AUTH_URL = "http://api.test";
});

describe("multi-stream tickets", () => {
  it("refuses a signed-out caller", async () => {
    const res = await ask("ids=a,b");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it.each(["free", "supporter", "premium"])("refuses %s with no playback URL", async (tier) => {
    viewer.tier = tier;
    const res = await ask("ids=a,b");
    const body = await res.text();
    expect(res.status).toBe(403);
    expect(body).toContain("PLAN_REQUIRED");
    expect(body).not.toContain("m3u8");
  });

  it("gives Premium Plus a ticketed URL and a capped one per live tile", async () => {
    viewer.tier = "plus";
    const res = await ask("ids=a,off,missing,b&device=desktop");
    expect(res.status).toBe(200);
    const out = (await res.json()).data.tiles;
    expect(out.map((t: { state: string }) => t.state)).toEqual(["live", "ended", "gone", "live"]);
    expect(out[0].hlsUrl).toMatch(/\/api\/hls\/a\/master\.m3u8\?t=/);
    // Through the token gate: the address is bound to this account and sign-in, never nginx's own.
    const token = new URL(out[0].hlsUrl).searchParams.get("t");
    expect(decodeMediaToken(token)).toMatchObject({ kind: "stream", id: "a", userId: "u_plus", sessionId: "sess_plus" });
    expect(out[0].cappedUrl).toBe(`${out[0].hlsUrl}&max=480`);
    expect(out[1].hlsUrl).toBeUndefined();
  });

  it("holds a phone to two tiles and a computer to four", async () => {
    viewer.tier = "plus";
    const three = await ask("ids=a,b,c&device=phone");
    expect(three.status).toBe(422);
    expect(await three.json()).toMatchObject({ code: "TOO_MANY_STREAMS" });
    // Saying nothing about the screen gets the stricter limit.
    expect((await ask("ids=a,b,c")).status).toBe(422);
    expect((await ask("ids=a,b,c&device=desktop")).status).toBe(200);
    expect((await ask("ids=a,b,c,d,e&device=desktop")).status).toBe(422);
  });

  it("tells anyone what it is without a single playback URL", async () => {
    const res = await home(new NextRequest("http://localhost/api/multi-stream"));
    const body = await res.text();
    expect(body).not.toContain("m3u8");
    expect(JSON.parse(body).data.access).toMatchObject({ signedIn: false, allowed: false });
  });
});
