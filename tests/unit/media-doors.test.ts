/**
 * Every door that answers with a video, asked three ways: signed out, free, premium.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  viewer: "out" as "out" | "free" | "premium",
  vodPremium: false,
}));

vi.mock("@/lib/auth/guards", () => ({
  getCurrentUser: async () => (state.viewer === "out" ? null : { id: state.viewer, role: "user" }),
}));
vi.mock("@/lib/api/entitlements", () => {
  const none = { adFree: false, earlyAccess: false, chatPerks: false, premiumContent: false, hdPlayback: false };
  const all = { adFree: true, earlyAccess: true, chatPerks: true, premiumContent: true, hdPlayback: true };
  return { NO_ENTITLEMENTS: none, getEntitlements: async (id: string) => (id === "premium" ? all : none) };
});

// The database, reduced to what the gates ask it: which clips are paid for, and what a recording is.
vi.mock("@/lib/db", async () => {
  const schema = await import("@/db/schema");
  const rowsFor = (table: unknown) => {
    if (table === schema.clips) {
      return [
        { id: "clip_free", episodeId: null, vod: false, vodPublishAt: null, episode: null, show: null, stream: null },
        { id: "clip_paid", episodeId: null, vod: true, vodPublishAt: null, episode: null, show: null, stream: null },
        { id: "clip_unreleased", episodeId: null, vod: false, vodPublishAt: "2999-01-01T00:00:00Z" },
        { id: "clip_unaired", episodeId: "e1", episode: false, show: false, premiereAt: "2999-01-01T00:00:00Z" },
        { id: "clip_early", episodeId: "e2", episode: false, show: false, releasedAt: "2999-01-01T00:00:00Z" },
      ];
    }
    if (table === schema.vods) return [{ isPremium: state.vodPremium, publishAt: null }];
    return [];
  };
  const select = () => ({
    from: (table: unknown) => {
      const chain: Record<string, unknown> = {
        then: (resolve: (v: unknown) => unknown) => resolve(rowsFor(table)),
      };
      for (const m of ["leftJoin", "where", "limit"]) chain[m] = () => chain;
      return chain;
    },
  });
  return { db: { select }, schema };
});

const url = "https://cdn.example/a.m3u8";
const vod = (id: string, isPremium: boolean) => ({ id, hlsUrl: url, mp4Url: url, isPremium, publishAt: null });
vi.mock("@/lib/api/search", () => ({
  globalSearch: async () => ({
    games: [],
    teams: [],
    players: [],
    events: [],
    streams: [{ id: "s1", hlsUrl: url }],
    vods: [vod("free", false), vod("paid", true)],
  }),
  searchSuggestions: async () => [],
}));

const episode = (id: string, isPremium: boolean) => ({
  id,
  showId: "show",
  hlsUrl: url,
  isPremium,
  premiereAt: new Date(0).toISOString(),
  releasedAt: new Date(0).toISOString(),
});
vi.mock("@/lib/api/shows", () => ({
  listEpisodesForSeason: async () => [episode("free", false), episode("paid", true)],
  getShowById: async () => ({ id: "show", isPremium: false }),
}));

const clip = (id: string) => ({ id, mp4Url: url, viewCount: 1 });
vi.mock("@/lib/api/trending", () => ({ listTrendingClips: async () => ["clip_free", "clip_paid", "clip_unreleased", "clip_unaired", "clip_early"].map(clip) }));

const REC = "rec_0123456789abcdef0123";
vi.mock("@/lib/recordings/service", () => ({
  playableRecording: async () => ({ id: REC, vodId: "vod", streamId: "s1", status: "ready" }),
  rungStatsFor: async () =>
    ["_low", "_hi"].map((rung) => ({ rung, segments: 1, durationMs: 2000, bytes: 1000, peakBps: 4000 })),
  rungSegmentsFor: async () => [{ seq: 0, durationMs: 2000, discontinuity: false, programDateTime: null, storageKey: "k" }],
}));
vi.mock("@/lib/storage", () => ({ storage: { url: (k: string) => `https://cdn.example/${k}` } }));

import { GET as search } from "@/app/api/search/route";
import { GET as episodes } from "@/app/api/seasons/[id]/episodes/route";
import { GET as clips } from "@/app/api/trending/clips/route";
import { GET as master } from "@/app/api/replays/[id]/master.m3u8/route";
import { GET as rung } from "@/app/api/replays/[id]/[playlist]/route";
import { mintReplayTicket } from "@/lib/video/playback-ticket";

const req = (path: string) => new NextRequest(`https://api.example${path}`);
const by = <T extends { id: string }>(rows: T[]) => Object.fromEntries(rows.map((r) => [r.id, r]));

beforeEach(() => {
  state.viewer = "out";
  state.vodPremium = false;
});

describe("search", () => {
  it.each([
    ["out", false, false],
    ["free", true, false],
    ["premium", true, true],
  ] as const)("%s", async (viewer, free, paid) => {
    state.viewer = viewer;
    const body = await (await search(req("/api/search?q=a"))).json();
    const vods = by<{ id: string; hlsUrl: string; mp4Url: string }>(body.vods);
    expect([vods.free!.hlsUrl !== "", vods.free!.mp4Url !== ""]).toEqual([free, free]);
    expect([vods.paid!.hlsUrl !== "", vods.paid!.mp4Url !== ""]).toEqual([paid, paid]);
    expect(body.streams[0].hlsUrl !== "").toBe(viewer !== "out");
  });
});

describe("season episodes", () => {
  it.each([
    ["out", false, false],
    ["free", true, false],
    ["premium", true, true],
  ] as const)("%s", async (viewer, free, paid) => {
    state.viewer = viewer;
    const res = await episodes(req("/api/seasons/x/episodes"), { params: Promise.resolve({ id: "x" }) });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const rows = by<{ id: string; hlsUrl: string }>((await res.json()).episodes);
    expect([rows.free!.hlsUrl !== "", rows.paid!.hlsUrl !== ""]).toEqual([free, paid]);
  });
});

describe("trending clips", () => {
  it.each([
    ["out", false],
    ["free", false],
    ["premium", true],
  ] as const)("%s", async (viewer, paid) => {
    state.viewer = viewer;
    const rows = by<{ id: string; mp4Url: string }>((await (await clips(req("/api/trending/clips"))).json()).clips);
    expect(rows.clip_free!.mp4Url).toBe(url);
    expect(rows.clip_paid!.mp4Url !== "").toBe(paid);
    // Not out yet is nobody's; aired and early is the paying viewer's.
    expect([rows.clip_unreleased!.mp4Url, rows.clip_unaired!.mp4Url]).toEqual(["", ""]);
    expect(rows.clip_early!.mp4Url !== "").toBe(paid);
  });
});

describe("replay playlists", () => {
  const getMaster = (k = "") => master(req(`/m?k=${k}`), { params: Promise.resolve({ id: REC }) });
  const getRung = (name: string, k = "") =>
    rung(req(`/r?k=${k}`), { params: Promise.resolve({ id: REC, playlist: `${name}.m3u8` }) });

  it("signed out with no ticket gets nothing", async () => {
    expect((await getMaster()).status).toBe(401);
    expect((await getRung("_low")).status).toBe(401);
    expect((await getRung("_hi")).status).toBe(401);
    expect((await getRung("_low", "1-9999999999999.forged")).status).toBe(401);
  });

  it("a free viewer gets the free rungs of a free replay and not 720p", async () => {
    state.viewer = "free";
    const text = await (await getMaster()).text();
    expect(text).toContain("_low.m3u8?k=");
    expect(text).not.toContain("_hi.m3u8");
    expect((await getRung("_low")).status).toBe(200);
    expect((await getRung("_hi")).status).toBe(403);
  });

  it("a free viewer gets nothing of a premium replay, a premium viewer everything", async () => {
    state.vodPremium = true;
    state.viewer = "free";
    expect((await getMaster()).status).toBe(403);
    expect((await getRung("_low")).status).toBe(403);
    state.viewer = "premium";
    expect(await (await getMaster()).text()).toContain("_hi.m3u8?k=");
    expect((await getRung("_hi")).status).toBe(200);
  });

  it("the app's player, with only the URL, plays through the ticket it was handed", async () => {
    const free = mintReplayTicket(REC, { hd: false, premium: false });
    const text = await (await getMaster(free)).text();
    const k = /_low\.m3u8\?k=(\S+)/.exec(text)![1]!;
    expect((await getRung("_low", k)).status).toBe(200);
    expect((await getRung("_hi", k)).status).toBe(403);

    state.vodPremium = true;
    expect((await getRung("_low", free)).status).toBe(403);
    expect((await getRung("_low", mintReplayTicket(REC, { hd: true, premium: true }))).status).toBe(200);
    const other = mintReplayTicket("rec_ffffffffffffffffffff", { hd: true, premium: true });
    expect((await getRung("_low", other)).status).toBe(401);
  });
});
