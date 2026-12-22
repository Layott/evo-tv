/**
 * The restream watch against the local database: sightings, the alarm and its actions, and the picture watcher with
 * mocked platforms (skipped without DATABASE_URL).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";

const mail = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock("@/lib/email", () => ({
  sendEmail: async (m: { to: string }) => {
    mail.sent.push(m.to);
    return { id: "x", via: "test" };
  },
}));
vi.mock("@/lib/geo/ip-network", () => ({
  networkOf: async (ip: string | null) =>
    ip?.startsWith("5.9.") ? { asn: 24940, org: "Hetzner Online GmbH" } : ip?.startsWith("104.16.") ? { asn: 13335, org: "Cloudflare" } : null,
}));

const run = describe.skipIf(!process.env.DATABASE_URL);
const stamp = `test_rsw_${Date.now()}`;
const admin = `${stamp}_admin`;
const viewer = `${stamp}_viewer`;
const fixture = (n: string) => fs.readFileSync(path.join(__dirname, "..", "fixtures", "restream", `${n}.jpg`));
const STATE_KEYS = ["alert:source", "alert:suspect", "picture-watch", "youtube-quota", "edge-log"];

run("restream watch", () => {
  let dbm: typeof import("@/lib/db");
  let activity: typeof import("@/lib/restream-watch/activity");
  let alarm: typeof import("@/lib/restream-watch/alarm");
  let edge: typeof import("@/lib/restream-watch/edge-log");
  let watcher: typeof import("@/lib/restream-watch/watcher");
  let frames: typeof import("@/lib/restream-watch/frames");
  let suspects: typeof import("@/lib/restream-watch/suspects");
  let setup: typeof import("@/lib/restream-watch/setup");
  let state: typeof import("@/lib/restream-watch/state");
  const log = path.join(__dirname, "..", `${stamp}.log`);

  const forgetState = async () => {
    for (const key of STATE_KEYS) await dbm.db.delete(dbm.schema.restreamState).where(eq(dbm.schema.restreamState.key, key));
  };
  const signIn = (id: string) =>
    dbm.db.insert(dbm.schema.session).values({
      id: `${id}_s${Math.random()}`,
      userId: id,
      token: `${id}_${Math.random()}`,
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  const flagFor = async (subject: string) =>
    (await dbm.db.select().from(dbm.schema.restreamFlags).where(eq(dbm.schema.restreamFlags.subject, subject)))[0];

  beforeAll(async () => {
    dbm = await import("@/lib/db");
    activity = await import("@/lib/restream-watch/activity");
    alarm = await import("@/lib/restream-watch/alarm");
    edge = await import("@/lib/restream-watch/edge-log");
    watcher = await import("@/lib/restream-watch/watcher");
    frames = await import("@/lib/restream-watch/frames");
    suspects = await import("@/lib/restream-watch/suspects");
    setup = await import("@/lib/restream-watch/setup");
    state = await import("@/lib/restream-watch/state");
    await dbm.db.insert(dbm.schema.user).values([
      { id: admin, name: "Watch admin", email: `${admin}@x.test`, role: "admin" },
      { id: viewer, name: "Watch viewer", email: `${viewer}@x.test`, role: "user" },
    ]);
    await forgetState();
  });

  afterAll(async () => {
    const s = dbm.schema;
    fs.rmSync(log, { force: true });
    await forgetState();
    await dbm.db.delete(s.restreamActivity).where(eq(s.restreamActivity.userId, viewer));
    await dbm.db.delete(s.restreamActivity).where(like(s.restreamActivity.userAgent, `%${stamp}%`));
    await dbm.db.delete(s.restreamFlags);
    await dbm.db.delete(s.restreamSuspects).where(like(s.restreamSuspects.externalId, "test%"));
    await dbm.db.delete(s.restreamKeywords).where(like(s.restreamKeywords.term, `${stamp}%`));
    await dbm.db.delete(s.restreamWatches).where(eq(s.restreamWatches.targetId, stamp));
    await dbm.db.delete(s.restreamFrames).where(eq(s.restreamFrames.streamId, stamp));
    await dbm.db.delete(s.notifications).where(eq(s.notifications.linkUrl, "/admin/restream-watch"));
    await dbm.db.delete(s.auditLog).where(like(s.auditLog.actorId, `${stamp}%`));
    await dbm.db.delete(s.userSanctions).where(eq(s.userSanctions.userId, viewer));
    await dbm.db.delete(s.user).where(like(s.user.id, `${stamp}%`));
  });

  it("keeps one row per source, starts a new run after a gap and stores no address", async () => {
    const at = Date.now();
    const sight = (when: number, beats: number) =>
      activity.recordSighting({ userId: viewer, ip: "5.9.1.1", userAgent: `Lavf ${stamp}`, playerBeats: beats, at: when });
    await sight(at - 3600_000, 2);
    await sight(at - 3599_000, 3);
    const rows = () => dbm.db.select().from(dbm.schema.restreamActivity).where(eq(dbm.schema.restreamActivity.userId, viewer));
    expect((await rows())[0]).toMatchObject({ playerBeats: 5, asn: 24940 });
    await sight(at, 1);
    const [row] = await rows();
    expect(await rows()).toHaveLength(1);
    expect(row).toMatchObject({ playerBeats: 1, runStartedAt: new Date(at).toISOString() });
    expect(JSON.stringify(row)).not.toContain("5.9.1.1");
  });

  it("believes Cloudflare about the visitor only when Cloudflare is who connected", async () => {
    const h = (peer: string) => new Headers({ "x-real-ip": peer, "cf-connecting-ip": "1.1.1.1" });
    expect(await activity.requestIp(h("104.16.0.1"))).toBe("1.1.1.1");
    expect(await activity.requestIp(h("5.9.1.1"))).toBe("5.9.1.1");
  });

  it("reads the edge log once, flags the server pulling with a tool and alerts the admins once", async () => {
    const at = Date.now() / 1000;
    const lines = Array.from({ length: 200 }, (_, i) =>
      JSON.stringify({
        ts: at - 200 + i,
        status: 200,
        request: { client_ip: "5.9.9.9", method: "GET", uri: `/hls/x_hi-${i}.ts`, headers: { "User-Agent": [`Lavf/61 ${stamp}`] } },
      }),
    );
    fs.writeFileSync(log, lines.join("\n") + "\n");
    expect(await edge.ingestEdgeLog(log)).toEqual({ read: true, sources: 1 });
    expect(await edge.ingestEdgeLog(log)).toEqual({ read: true, sources: 0 });

    mail.sent.length = 0;
    const first = await alarm.runSourceAlarm();
    expect(first.alerted).toBeGreaterThanOrEqual(1);
    expect(mail.sent).toContain(`${admin}@x.test`);
    expect((await alarm.runSourceAlarm()).alerted).toBe(0);
  });

  it("ends sessions and bans in one step, audited with both sides", async () => {
    await activity.recordSighting({ userId: viewer, ip: "5.9.1.1", userAgent: `Lavf ${stamp}`, masterRequests: 1 });
    await alarm.runSourceAlarm();
    const subject = `user:${viewer}`;
    expect(await flagFor(subject)).toMatchObject({ status: "open", detail: { email: `${viewer}@x.test` } });
    await signIn(viewer);
    await signIn(viewer);

    const actor = { id: admin, role: "admin" };
    expect(await alarm.actOnFlag(actor, subject, "end_sessions")).toEqual({ ok: true, sessionsEnded: 2 });
    await signIn(viewer);
    expect(await alarm.actOnFlag(actor, subject, "ban")).toEqual({ ok: true, sessionsEnded: 1 });
    expect(await alarm.actOnFlag(actor, subject, "ban")).toEqual({ ok: false, refusal: "already_active" });
    expect(await alarm.actOnFlag(actor, "ip:nothing", "dismiss")).toEqual({ ok: false, refusal: "not_found" });

    const audit = await dbm.db.select().from(dbm.schema.auditLog).where(eq(dbm.schema.auditLog.actorId, admin));
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(["restream.sessions.end", "user.sanction.banned", "restream.flag.update"]),
    );
    expect(audit.find((a) => a.action === "restream.sessions.end")).toMatchObject({ before: { activeSessions: 2 }, after: { activeSessions: 0 } });
    expect(await flagFor(subject)).toMatchObject({ status: "actioned" });
  });

  it("asks twice before acting on staff and never acts above the admin's rank", async () => {
    const subject = `user:${viewer}`;
    const actor = { id: admin, role: "admin" };
    const role = (to: "user" | "moderator" | "head_admin") => dbm.db.update(dbm.schema.user).set({ role: to }).where(eq(dbm.schema.user.id, viewer));
    await role("moderator");
    await signIn(viewer);
    expect(await alarm.actOnFlag(actor, subject, "end_sessions")).toEqual({ ok: false, refusal: "staff" });
    expect(await alarm.actOnFlag(actor, subject, "end_sessions", true)).toMatchObject({ ok: true });
    await role("head_admin");
    expect(await alarm.actOnFlag(actor, subject, "end_sessions", true)).toEqual({ ok: false, refusal: "outranked" });
    await role("user");
  });

  it("searches inside a watch window, spends the allowance, matches the picture and waits its turn", async () => {
    const now = Date.now();
    await frames.addFrame(stamp, fixture("c"), now - 60_000);
    await dbm.db.insert(dbm.schema.restreamWatches).values({
      id: `${stamp}_w`,
      kind: "event",
      targetId: stamp,
      label: "Finals",
      startsAt: new Date(now - 3600_000).toISOString(),
      endsAt: new Date(now + 3600_000).toISOString(),
      createdAt: new Date(now).toISOString(),
    });
    expect(await setup.addKeyword(admin, `${stamp} finals`, "tournament")).toBe(true);
    expect(await setup.addKeyword(admin, `${stamp} finals`, "tournament")).toBe(false);

    const asked: string[] = [];
    const fakeFetch = (async (url: string) => {
      asked.push(url);
      if (url.includes("googleapis")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: { videoId: "testcopy1" }, snippet: { title: "not our title at all", channelTitle: "Someone" } },
              { id: { videoId: "testother" }, snippet: { title: "other", channelTitle: "Else" } },
            ],
          }),
        );
      }
      const picture = url.includes("testcopy1") ? "c" : "e";
      return new Response(new Uint8Array(fixture(picture)), { headers: { "content-type": "image/jpeg" } });
    }) as typeof fetch;

    const env = { YOUTUBE_API_KEY: "k" };
    expect(await watcher.runPictureWatcher(now, { fetch: fakeFetch, env: {} })).toMatchObject({ ran: false, why: "off" });
    mail.sent.length = 0;
    const first = await watcher.runPictureWatcher(now, { fetch: fakeFetch, env });
    expect(first).toMatchObject({ ran: true, errors: [], compared: 2 });
    expect(first.alerted).toBeGreaterThanOrEqual(1);
    expect((await state.readState<{ used: number }>("youtube-quota"))!.used).toBe(first.searched * 100);
    expect(await watcher.runPictureWatcher(now + 5 * 60_000, { fetch: fakeFetch, env })).toMatchObject({ why: "not_due" });

    const listed = await suspects.listSuspects(now);
    const copy = listed.find((s) => s.externalId === "testcopy1")!;
    expect(copy.score).toBeGreaterThan(0.9);
    expect(copy.theirImage).toMatch(/^data:image\/jpeg;base64,/);
    expect(copy.ourImage).toMatch(/^data:image\/jpeg;base64,/);
    expect(listed.some((s) => s.externalId === "testother")).toBe(false);

    expect(await suspects.decideSuspect(admin, copy.id, "match")).toBe(true);
    const confirmed = (await suspects.listSuspects(now)).find((s) => s.id === copy.id)!;
    expect(confirmed.takedown?.text).toContain("testcopy1");

    // Today's allowance spent: nothing more is asked of YouTube.
    await state.writeState("youtube-quota", { day: (await state.readState<{ day: string }>("youtube-quota"))!.day, used: 9000 });
    asked.length = 0;
    expect(await watcher.runPictureWatcher(now + 11 * 60_000, { fetch: fakeFetch, env })).toMatchObject({ searched: 0 });
    expect(asked.filter((u) => u.includes("googleapis"))).toEqual([]);
  }, 60_000);

  it("answers the cron and the workers only with their secrets", async () => {
    const { NextRequest } = await import("next/server");
    const cron = await import("@/app/api/cron/restream-watch/route");
    const framesRoute = await import("@/app/api/internal/restream-watch/frames/route");
    const telegramRoute = await import("@/app/api/internal/restream-watch/telegram/route");
    const bare = () => new NextRequest("http://test/x", { headers: { authorization: "Bearer wrong" } });
    for (const route of [cron, framesRoute, telegramRoute]) expect((await route.GET(bare())).status).toBe(403);
  });
});
