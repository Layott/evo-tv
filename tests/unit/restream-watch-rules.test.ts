import { describe, expect, it } from "vitest";

import { isNonPlayerClient, networkKind } from "@/lib/restream-watch/networks";
import { ALERT_SOURCE_SCORE, FLAG_SCORE, scoreActivity, type ActivityRow } from "@/lib/restream-watch/scoring";
import { isSearchDue, isWatchActive } from "@/lib/restream-watch/schedule";
import { budgetFrom, quotaDay, searchesAllowed, usedToday } from "@/lib/restream-watch/quota";
import { parseEdgeLog } from "@/lib/restream-watch/edge-parse";
import { decodeMediaToken, mintMediaToken } from "@/lib/access/token";
import { takedownKit } from "@/lib/restream-watch/takedown";
import { watcherConfig } from "@/lib/restream-watch/config";
import { fetchPreview, searchTwitch, searchYouTube } from "@/lib/restream-watch/platforms";

const NOW = Date.parse("2026-12-22T20:00:00Z");
const PHONE_UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36";
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const row = (over: Partial<ActivityRow> = {}): ActivityRow => ({
  userId: "u1",
  ipHash: "ip1",
  userAgent: PHONE_UA,
  asn: 29465,
  asOrg: "MTN Nigeria",
  runStartedAt: ago(30),
  lastSeenAt: ago(1),
  playerBeats: 30,
  masterRequests: 1,
  segmentRequests: 0,
  ...over,
});
const score = (rows: ActivityRow[]) => scoreActivity(rows, NOW).find((s) => s.subject === "user:u1")?.score ?? 0;

describe("source alarm scoring", () => {
  it("leaves a normal phone viewer alone, also moving from wifi to mobile data", () => {
    expect(score([row()])).toBe(0);
    expect(score([row({ segmentRequests: 900, runStartedAt: ago(120) })])).toBe(0);
    expect(score([row(), row({ ipHash: "ip2", asn: 37148, asOrg: "Globacom" })])).toBe(0);
  });

  it("keeps a long evening at home under the line", () => {
    expect(score([row({ runStartedAt: ago(8 * 60) })])).toBeLessThan(FLAG_SCORE);
  });

  it("scores long continuous play", () => {
    expect(score([row({ runStartedAt: ago(4 * 60) })])).toBe(20);
    expect(score([row({ runStartedAt: ago(7 * 60) })])).toBe(40);
  });

  it("scores a rented server and a VPN network", () => {
    expect(score([row({ asn: 14061, asOrg: "DigitalOcean, LLC" })])).toBe(35);
    expect(score([row({ asn: 9009, asOrg: "M247 Europe SRL" })])).toBe(15);
    expect(networkKind({ asn: 13335, org: "Cloudflare" })).toBe("unknown");
    expect(networkKind({ asn: 999, org: "Acme Cloud Hosting" })).toBe("hosting");
    expect(networkKind(null)).toBe("unknown");
  });

  it("scores a video tool enough on its own to be listed", () => {
    for (const ua of ["Lavf/61.7.100", "streamlink/7.0", "yt-dlp/2026.01", "VLC/3.0.20 LibVLC/3.0.20", "OBS-Studio/31"]) {
      expect(isNonPlayerClient(ua), ua).toBe(true);
    }
    for (const ua of [PHONE_UA, "ExoPlayerLib/2.19", "AppleCoreMedia/1.0", "okhttp/4.12"]) {
      expect(isNonPlayerClient(ua), ua).toBe(false);
    }
    expect(score([row({ userAgent: "Lavf/61.7.100", segmentRequests: 100 })])).toBe(50);
  });

  it("scores video fetched with no player behind it, unless a player on that address is playing", () => {
    const fetcher = row({ userId: null, userAgent: "something", playerBeats: 0, segmentRequests: 400 });
    expect(scoreActivity([fetcher], NOW)[0]).toMatchObject({ subject: "ip:ip1", score: 30 });
    expect(score([row(), fetcher])).toBe(0);
  });

  it("scores one account on three networks at once", () => {
    const three = [row(), row({ ipHash: "ip2", asn: 37148 }), row({ ipHash: "ip3", asn: 36873 })];
    expect(score(three)).toBe(50);
  });

  it("does not take moving between networks for sharing, or count networks it cannot name", () => {
    const moved = [
      row({ runStartedAt: ago(9), lastSeenAt: ago(7) }),
      row({ ipHash: "ip2", asn: 37148, runStartedAt: ago(6), lastSeenAt: ago(4) }),
      row({ ipHash: "ip3", asn: 36873, runStartedAt: ago(3), lastSeenAt: ago(1) }),
    ];
    expect(score(moved)).toBe(0);
    const unnamed = ["a", "b", "c", "d"].map((ipHash) => row({ ipHash, asn: null, asOrg: null }));
    expect(score(unnamed)).toBe(0);
  });

  it("never blames an account for a stranger on the same mobile carrier address", () => {
    const stranger = row({ userId: null, playerBeats: 0, userAgent: "Lavf/61", segmentRequests: 900, runStartedAt: ago(7 * 60) });
    const found = scoreActivity([row(), stranger], NOW);
    expect(found.find((s) => s.subject === "user:u1")?.score).toBe(0);
    expect(found.find((s) => s.subject === "ip:ip1")?.score).toBeLessThan(ALERT_SOURCE_SCORE + 30);
  });

  it("adds up a server pulling with ffmpeg to an alert, tied to the account on that address", () => {
    const server = { ipHash: "vps", asn: 24940, asOrg: "Hetzner Online GmbH" };
    const [found] = scoreActivity(
      [
        row({ ...server, playerBeats: 0, userAgent: "Lavf/61" }),
        row({ ...server, userId: null, playerBeats: 0, userAgent: "Lavf/61", segmentRequests: 900 }),
      ],
      NOW,
    );
    expect(found).toMatchObject({ subject: "user:u1", userId: "u1" });
    expect(found!.score).toBeGreaterThanOrEqual(ALERT_SOURCE_SCORE);
  });

  it("ignores what stopped a while ago", () => {
    expect(scoreActivity([row({ userAgent: "Lavf/61", lastSeenAt: ago(30) })], NOW)).toEqual([]);
  });
});

describe("watch windows and the YouTube allowance", () => {
  const live = new Set(["s1"]);
  const watch = { kind: "event" as const, targetId: "e1", startsAt: ago(60), endsAt: ago(-60), enabled: true };

  it("is on inside the window only", () => {
    expect(isWatchActive(watch, live, NOW)).toBe(true);
    expect(isWatchActive(watch, live, NOW - 2 * 3600_000)).toBe(false);
    expect(isWatchActive(watch, live, NOW + 3600_000)).toBe(false);
    expect(isWatchActive({ ...watch, enabled: false }, live, NOW)).toBe(false);
    const channel = { kind: "stream" as const, targetId: "s1", startsAt: null, endsAt: null, enabled: true };
    expect(isWatchActive(channel, live, NOW)).toBe(true);
    expect(isWatchActive({ ...channel, targetId: "s2" }, live, NOW)).toBe(false);
  });

  it("searches every ten minutes", () => {
    expect(isSearchDue(null, NOW)).toBe(true);
    expect(isSearchDue(NOW - 5 * 60_000, NOW)).toBe(false);
    expect(isSearchDue(NOW - 10 * 60_000 + 5_000, NOW)).toBe(true);
  });

  it("stops before the daily allowance, which turns over at midnight in California", () => {
    expect(budgetFrom(undefined)).toBe(9000);
    expect(budgetFrom("50000")).toBe(10000);
    expect(searchesAllowed(20, 0, 9000)).toBe(5);
    expect(searchesAllowed(20, 8800, 9000)).toBe(2);
    expect(searchesAllowed(20, 8999, 9000)).toBe(0);
    expect(searchesAllowed(20, 9500, 9000)).toBe(0);
    expect(quotaDay(Date.parse("2026-12-23T07:59:00Z"))).toBe("2026-12-22");
    expect(quotaDay(Date.parse("2026-12-23T08:01:00Z"))).toBe("2026-12-23");
    expect(usedToday({ day: "2026-12-21", used: 9000 }, NOW)).toBe(0);
    expect(usedToday({ day: "2026-12-22", used: 300 }, NOW)).toBe(300);
  });

  it("is off without keys", () => {
    expect(watcherConfig({})).toEqual({ youtube: null, twitch: null, telegram: false });
    expect(watcherConfig({ TWITCH_CLIENT_ID: "a" }).twitch).toBeNull();
    expect(watcherConfig({ YOUTUBE_API_KEY: "k" }).youtube).toEqual({ apiKey: "k" });
  });
});

describe("edge log, platforms and takedown", () => {
  const line = (uri: string, over: Record<string, unknown> = {}, ts = NOW / 1000) =>
    JSON.stringify({ ts, status: 200, request: { client_ip: "102.89.1.2", method: "GET", uri, headers: { "User-Agent": ["Lavf/61"] } }, ...over });

  it("adds up video requests per address and client and skips the rest", () => {
    const hits = parseEdgeLog(
      [
        line("/hls/s_hi-1.ts", {}, NOW / 1000),
        line("/hls/s_hi-2.ts", {}, NOW / 1000 + 2),
        line("/hls/s_hi.m3u8"),
        line("/hls/s_hi-3.ts", { status: 404 }),
        line("/api/health"),
        "not json",
      ].join("\n"),
    );
    expect(hits).toEqual([{ userId: null, ip: "102.89.1.2", userAgent: "Lavf/61", segments: 2, playlists: 1, from: NOW, at: NOW + 2000 }]);
  });

  it("names the account a segment request belongs to from the token in its address", () => {
    const token = (userId: string) => mintMediaToken({ kind: "stream", id: "s", userId, sessionId: `${userId}_s`, hd: false });
    const account = (t: string) => decodeMediaToken(t)?.userId || null;
    const [alice, bola] = [token("u_alice"), token("u_bola")];
    const hits = parseEdgeLog(
      [
        line(`/hls/t/${alice}/s_hi-1.ts`),
        line(`/hls/t/${alice}/s_hi-2.ts`),
        line(`/hls/t/${bola}/s_hi-1.ts`),
        // A made up token names nobody.
        line(`/hls/t/${alice.slice(0, -2)}xx/s_hi-3.ts`),
      ].join("\n"),
      account,
    );
    expect(hits.map((h) => [h.userId, h.segments])).toEqual([["u_alice", 2], ["u_bola", 1], [null, 1]]);
  });

  const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

  it("asks YouTube for live videos and takes its live preview picture first", async () => {
    let asked = "";
    const found = await searchYouTube("free fire finals", "k", (async (url: string) => {
      asked = url;
      return answer({ items: [{ id: { videoId: "abc123XYZ_-" }, snippet: { title: "t", channelTitle: "c", channelId: "UC1" } }] });
    }) as typeof fetch);
    expect(asked).toContain("eventType=live");
    expect(found[0]!.images[0]).toBe("https://i.ytimg.com/vi/abc123XYZ_-/hqdefault_live.jpg");
  });

  it("never puts the key in an error", async () => {
    const failing = (async () => new Response("no", { status: 403 })) as typeof fetch;
    await expect(searchYouTube("x", "SECRETKEY", failing)).rejects.toThrow("www.googleapis.com answered 403");
  });

  it("finds Twitch channels, then their live previews", async () => {
    const found = await searchTwitch(["evo"], { clientId: "id", clientSecret: "s" }, (async (url: string) => {
      if (url.includes("oauth2")) return answer({ access_token: "t", expires_in: 3600 });
      if (url.includes("search/channels")) return answer({ data: [{ id: "7" }] });
      return answer({
        data: [{ user_id: "7", user_login: "copycat", user_name: "CopyCat", title: "t", thumbnail_url: "https://static-cdn.jtvnw.net/p-{width}x{height}.jpg" }],
      });
    }) as typeof fetch);
    expect(found).toMatchObject([{ externalId: "copycat", url: "https://www.twitch.tv/copycat", images: ["https://static-cdn.jtvnw.net/p-640x360.jpg"] }]);
  });

  it("fetches pictures only from the platforms' picture hosts", async () => {
    const asked: string[] = [];
    const picture = await fetchPreview(
      ["http://i.ytimg.com/a.jpg", "https://evil.example/a.jpg", "https://i.ytimg.com/b.jpg"],
      (async (url: string) => {
        asked.push(url);
        return new Response("img", { headers: { "content-type": "image/jpeg" } });
      }) as typeof fetch,
    );
    expect(asked).toEqual(["https://i.ytimg.com/b.jpg"]);
    expect(picture?.toString()).toBe("img");
  });

  it("writes a notice with the address and the match", () => {
    const kit = takedownKit({ platform: "youtube", url: "https://youtu.be/x", channelName: "c", firstSeenAt: ago(5), score: 0.91 });
    expect(kit.text).toContain("https://youtu.be/x");
    expect(kit.text).toContain("91%");
    expect(kit.address).toContain("youtube.com");
  });
});
