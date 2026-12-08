import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Database-backed checks of the playout API: keys, window replace, the guide,
 * the admin routes and the audit rows. Runs only when PLAYOUT_TEST_DATABASE_URL
 * points at a throwaway Postgres whose tables exist (`drizzle-kit push`).
 * Skipped everywhere else, so `pnpm test` never needs a database.
 */
const URL_ = process.env.PLAYOUT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;

vi.mock("@/lib/api/admin", () => ({
  requireCapability: async () => ({ ok: true, user: { id: "user_admin" }, role: "head_admin" }),
}));

const MAIN = "stream_pt_main";
const OTHER = "stream_pt_other";
const NOW = Date.now();
const iso = (offsetH: number) => new Date(NOW + offsetH * 3_600_000).toISOString();

run("playout api (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let keys: typeof import("@/lib/playout/keys");
  let store: typeof import("@/lib/playout/schedule-store");
  let sched: typeof import("@/app/api/playout/v1/schedule/route");
  let whoami: typeof import("@/app/api/playout/v1/whoami/route");
  let airing: typeof import("@/app/api/playout/v1/now-airing/route");
  let adminKeys: typeof import("@/app/api/admin/playout-keys/route");
  let adminKey: typeof import("@/app/api/admin/playout-keys/[id]/route");
  let guide: typeof import("@/lib/api/schedule");
  let resetLimits: () => void;

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    keys = await import("@/lib/playout/keys");
    store = await import("@/lib/playout/schedule-store");
    sched = await import("@/app/api/playout/v1/schedule/route");
    whoami = await import("@/app/api/playout/v1/whoami/route");
    airing = await import("@/app/api/playout/v1/now-airing/route");
    adminKeys = await import("@/app/api/admin/playout-keys/route");
    adminKey = await import("@/app/api/admin/playout-keys/[id]/route");
    guide = await import("@/lib/api/schedule");
    ({ resetLimits } = await import("@/lib/playout/rate-limit"));
    const base = { streamerName: "x", streamKeyHash: "h", createdAt: new Date().toISOString() };
    const t = new Date();
    await db.insert(schema.user).values({ id: "user_admin", email: "playout-test-admin@example.invalid", createdAt: t, updatedAt: t } as never).onConflictDoNothing();
    await db.insert(schema.streams).values([
      { id: MAIN, title: "EVO TV Channel", isMainChannel: true, ...base, streamKeyHash: "pt_h1" },
      { id: OTHER, title: "Side Stream", ...base, streamKeyHash: "pt_h2" },
    ]);
  });
  afterAll(async () => {
    const { inArray, like, and, or, eq } = await import("drizzle-orm");
    await db.delete(schema.playoutScheduleItems).where(inArray(schema.playoutScheduleItems.streamId, [MAIN, OTHER]));
    await db.delete(schema.playoutScheduleWindows).where(inArray(schema.playoutScheduleWindows.streamId, [MAIN, OTHER]));
    await db.delete(schema.playoutKeys).where(inArray(schema.playoutKeys.streamId, [MAIN, OTHER]));
    await db.delete(schema.auditLog).where(and(like(schema.auditLog.action, "playout.%"), or(eq(schema.auditLog.actorId, "user_admin"), inArray(schema.auditLog.targetId, [MAIN, OTHER]))));
    await db.delete(schema.streams).where(inArray(schema.streams.id, [MAIN, OTHER]));
    await db.delete(schema.user).where(inArray(schema.user.id, ["user_admin"]));
  });

  const call = (h: (r: NextRequest) => Promise<Response>, path: string, key: string | null, body?: unknown, method = "POST") =>
    h(
      new NextRequest(`http://localhost${path}`, {
        method,
        headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json", "x-forwarded-for": "7.7.7.7" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  const item = (id: string, startH: number, mins = 30, title = id) => ({
    id,
    start: iso(startH),
    end: new Date(Date.parse(iso(startH)) + mins * 60_000).toISOString(),
    title,
    subtitle: "",
    kind: "file",
  });
  const window = (items: unknown[], fromH = 0, toH = 48, extra: Record<string, unknown> = {}) => ({
    format: "evotv-playout-schedule",
    version: 1,
    from: iso(fromH),
    to: iso(toH),
    items,
    ...extra,
  });

  it("creates, resolves and revokes a key; stores no key", async () => {
    resetLimits();
    const { row, key } = await keys.createKey({ label: "t", streamId: MAIN, scopes: ["schedule"], createdBy: null });
    expect(row.keyHash).not.toContain(key);
    expect(JSON.stringify(row)).not.toContain(key.slice(-30));
    expect((await keys.resolveKey(key))?.stream.id).toBe(MAIN);
    expect(await keys.resolveKey(key.slice(0, -1) + (key.endsWith("0") ? "1" : "0"))).toBeNull();
    await keys.revokeKey(row.id);
    expect(await keys.resolveKey(key)).toBeNull();
    expect(await keys.revokeKey(row.id)).toBeUndefined();
  });

  it("whoami, schedule replace, outside-window refusal, wrong channel, now-airing", async () => {
    resetLimits();
    const { key } = await keys.createKey({ label: "Office PC", streamId: MAIN, scopes: ["schedule", "now-airing"], createdBy: null });

    const w = await (await call(whoami.GET as never, "/api/playout/v1/whoami", key, undefined, "GET")).json();
    expect(w).toMatchObject({ status: "ok", data: { channel: { id: MAIN, name: "EVO TV Channel" }, keyLabel: "Office PC", scopes: ["schedule", "now-airing"] } });

    const first = await call(sched.POST, "/x", key, window([item("a", 1), item("b", 2), item("c", 3)], 0, 24));
    expect((await first.json()).data.stored).toBe(3);
    // Replace only [0,24): a, b, c go; an item at +30h stays; new one arrives.
    await call(sched.POST, "/x", key, window([item("far", 30)], 24, 48));
    await call(sched.POST, "/x", key, window([item("d", 4)], 0, 24));
    const items = await store.itemsBetween(MAIN, iso(0), iso(48));
    expect(items.map((i) => i.itemId)).toEqual(["d", "far"]);

    const outside = await call(sched.POST, "/x", key, window([item("z", 30)], 0, 24));
    expect(outside.status).toBe(422);
    expect((await outside.json()).code).toBe("INVALID_BODY");
    expect((await store.itemsBetween(MAIN, iso(0), iso(48))).length).toBe(2);

    const wrong = await call(sched.POST, "/x", key, window([], 0, 24, { channel: "Side Stream" }));
    expect(wrong.status).toBe(403);
    expect((await wrong.json()).code).toBe("FORBIDDEN_CHANNEL");
    const right = await call(sched.POST, "/x", key, window([item("d", 4)], 0, 24, { channel: "EVO TV Channel" }));
    expect(right.status).toBe(200);

    const bad = await call(sched.POST, "/x", key, "{not json");
    expect(bad.status).toBe(422);

    const on = await call(airing.POST, "/x", key, { live: true, title: "One Piece", subtitle: "S1E1", itemId: "d", kind: "file" });
    expect((await on.json()).data).toEqual({ ok: true });
    const { eq } = await import("drizzle-orm");
    const row = (await db.select().from(schema.streams).where(eq(schema.streams.id, MAIN)))[0];
    expect(row.isLive).toBe(true);
    expect(row.nowAiringTitle).toBe("One Piece");
    await call(airing.POST, "/x", key, { live: false });
    const off = (await db.select().from(schema.streams).where(eq(schema.streams.id, MAIN)))[0];
    expect(off.isLive).toBe(false);
    expect(off.nowAiringTitle).toBeNull();

    const used = await keys.listKeys();
    expect(used.find((k) => k.label === "Office PC")?.lastUsedAt).toBeTruthy();
  });

  it("phase 2: tombstones, newest change wins per programme, readers ignore tombstones", async () => {
    resetLimits();
    const { eq, and } = await import("drizzle-orm");
    await db.delete(schema.playoutScheduleItems).where(eq(schema.playoutScheduleItems.streamId, MAIN));
    const { key } = await keys.createKey({ label: "p2", streamId: MAIN, scopes: ["schedule"], createdBy: null });
    const rows = () => db.select().from(schema.playoutScheduleItems).where(eq(schema.playoutScheduleItems.streamId, MAIN));
    const t0 = new Date(Date.now() - 3_600_000).toISOString();
    const t1 = new Date(Date.now() - 1_800_000).toISOString();
    const withAt = (it: ReturnType<typeof item>, updatedAt: string) => ({ ...it, updatedAt });

    await call(sched.POST, "/x", key, window([withAt(item("m1", 1, 30, "One"), t0), withAt(item("m2", 2, 30, "Two"), t0)], 0, 24));
    // m2 dropped from the window: tombstoned, not deleted; readers skip it.
    await call(sched.POST, "/x", key, window([item("m1", 1, 30, "One v2")], 0, 24));
    const all = await rows();
    expect(all.length).toBe(2);
    expect(all.find((r) => r.itemId === "m2")!.deletedAt).toBeTruthy();
    expect((await store.itemsBetween(MAIN, iso(0), iso(24))).map((i) => i.title)).toEqual(["One v2"]);

    // A stale publisher (older updatedAt) cannot overwrite the newer m1, nor revive the tombstoned m2.
    const stale = await call(sched.POST, "/x", key, window([withAt(item("m1", 1, 30, "STALE"), t0), withAt(item("m2", 2, 30, "Two"), t0)], 0, 24, { generatedAt: t0 }));
    expect(stale.status).toBe(200);
    expect((await store.itemsBetween(MAIN, iso(0), iso(24))).map((i) => i.title)).toEqual(["One v2"]);

    // A body generated before m1's last change cannot tombstone it.
    await call(sched.POST, "/x", key, window([], 0, 24, { generatedAt: t0 }));
    expect((await store.itemsBetween(MAIN, iso(0), iso(24))).map((i) => i.itemId)).toEqual(["m1"]);

    // A newer change revives the tombstone.
    await call(sched.POST, "/x", key, window([item("m1", 1, 30, "One v2"), withAt(item("m2", 2, 30, "Two back"), new Date().toISOString())], 0, 24));
    expect((await store.itemsBetween(MAIN, iso(0), iso(24))).map((i) => i.title)).toEqual(["One v2", "Two back"]);
    expect((await rows()).filter((r) => r.deletedAt).length).toBe(0);

    // A future updatedAt is clamped to the received time; a duplicate id in one body is refused.
    const future = await call(sched.POST, "/x", key, window([withAt(item("m3", 3), "2099-01-01T00:00:00.000Z")], 0, 24));
    expect(future.status).toBe(200);
    const m3 = (await rows()).find((r) => r.itemId === "m3")!;
    expect(Date.parse(m3.updatedAt)).toBeLessThan(Date.now() + 5_000);
    const dup = await call(sched.POST, "/x", key, window([item("d1", 1), item("d1", 2)], 0, 24));
    expect(dup.status).toBe(422);
    void and;
  });

  it("an empty published window still counts as published", async () => {
    resetLimits();
    const { key } = await keys.createKey({ label: "e", streamId: MAIN, scopes: ["schedule"], createdBy: null });
    await call(sched.POST, "/x", key, window([], 100, 110));
    const cov = await store.coverageBetween(MAIN, iso(99), iso(111));
    expect(cov.length).toBe(1);
  });

  it("the guide follows published items and falls back to the grid elsewhere", async () => {
    resetLimits();
    const { eq } = await import("drizzle-orm");
    await db.delete(schema.playoutScheduleItems).where(eq(schema.playoutScheduleItems.streamId, MAIN));
    await db.delete(schema.playoutScheduleWindows).where(eq(schema.playoutScheduleWindows.streamId, MAIN));
    // Weekly grid: one slot every hour, every day.
    await db.delete(schema.epgSlots);
    const slots = [];
    for (let dow = 1; dow <= 7; dow++) {
      for (let h = 0; h < 24; h++) {
        slots.push({ id: `pt_slot_${dow}_${h}`, dayOfWeek: dow, startMinute: h * 60, durationMin: 60, title: `Grid ${h}` });
      }
    }
    await db.insert(schema.epgSlots).values(slots);
    const { key } = await keys.createKey({ label: "g", streamId: MAIN, scopes: ["schedule"], createdBy: null });

    const from = new Date(Date.now() + 3 * 86_400_000);
    from.setUTCHours(0, 0, 0, 0);
    const to = new Date(from.getTime() + 86_400_000);
    const before = await guide.listScheduleBetween(from.toISOString(), to.toISOString());
    expect(before.every((r) => r.kind === "grid")).toBe(true);
    expect(before.length).toBeGreaterThanOrEqual(23);

    // Publish only the first half of that day.
    const mid = new Date(from.getTime() + 12 * 3_600_000);
    const res = await call(sched.POST, "/x", key, {
      format: "evotv-playout-schedule",
      version: 1,
      from: from.toISOString(),
      to: mid.toISOString(),
      items: [
        { id: "p1", start: new Date(from.getTime() + 3_600_000).toISOString(), end: new Date(from.getTime() + 5_400_000).toISOString(), title: "Real Show", subtitle: "Ep 1", kind: "file" },
      ],
    });
    expect(res.status).toBe(200);
    const after = await guide.listScheduleBetween(from.toISOString(), to.toISOString());
    const published = after.filter((r) => r.kind === "playout");
    expect(published.map((r) => r.title)).toEqual(["Real Show"]);
    expect(published[0].durationMin).toBe(30);
    const grid = after.filter((r) => r.kind === "grid");
    // Nothing from the grid inside the published half, the grid still there for the rest.
    expect(grid.every((r) => r.airsAt >= mid.toISOString())).toBe(true);
    expect(grid.length).toBeGreaterThanOrEqual(11);

    // The same decision reaches the other reader (landing page week grid, getNowAndNext).
    const { getSchedule } = await import("@/lib/api/epg");
    const days = await getSchedule(from, 1);
    const entries = days.flatMap((d) => d.entries).filter((e) => e.startsAt >= from.toISOString() && e.startsAt < to.toISOString());
    expect(entries.some((e) => e.title === "Real Show")).toBe(true);
    expect(entries.filter((e) => e.source === "grid").every((e) => e.startsAt >= mid.toISOString())).toBe(true);
    await db.delete(schema.epgSlots);
  });

  it("the guide shows programmes written on the website, and the weekly grid for days nobody touched", async () => {
    resetLimits();
    const { eq } = await import("drizzle-orm");
    await db.delete(schema.playoutScheduleItems).where(eq(schema.playoutScheduleItems.streamId, MAIN));
    await db.delete(schema.playoutScheduleWindows).where(eq(schema.playoutScheduleWindows.streamId, MAIN));
    await db.delete(schema.epgSlots);
    const slots = [];
    for (let dow = 1; dow <= 7; dow++) {
      for (let h = 0; h < 24; h++) slots.push({ id: `pt_slot_w${dow}_${h}`, dayOfWeek: dow, startMinute: h * 60, durationMin: 60, title: `Grid ${h}` });
    }
    await db.insert(schema.epgSlots).values(slots);
    // 20 March 2027, 20:00 Lagos (19:00 UTC): a website programme, no window anywhere.
    await store.createProgramme(MAIN, {
      start: "2027-03-20T19:00:00.000Z",
      end: "2027-03-20T19:30:00.000Z",
      title: "Website Show",
      subtitle: "S1E1",
      kind: "file",
      fileId: null,
      inPointMs: 0,
      outPointMs: 0,
      scene: null,
    });
    const day = await guide.listScheduleBetween("2027-03-19T23:00:00.000Z", "2027-03-20T23:00:00.000Z");
    expect(day.filter((r) => r.kind === "playout").map((r) => r.title)).toEqual(["Website Show"]);
    expect(day.filter((r) => r.kind === "grid")).toEqual([]);
    const next = await guide.listScheduleBetween("2027-03-20T23:00:00.000Z", "2027-03-21T23:00:00.000Z");
    expect(next.filter((r) => r.kind === "grid").length).toBeGreaterThanOrEqual(23);
    expect(next.filter((r) => r.kind === "playout")).toEqual([]);
    // Handing the day back brings the grid home.
    await store.releaseDay(MAIN, "2027-03-20");
    const back = await guide.listScheduleBetween("2027-03-19T23:00:00.000Z", "2027-03-20T23:00:00.000Z");
    expect(back.filter((r) => r.kind === "playout")).toEqual([]);
    expect(back.filter((r) => r.kind === "grid").length).toBeGreaterThanOrEqual(23);
    await db.delete(schema.epgSlots);
  });

  it("admin routes create and revoke a key, audited without the hash", async () => {
    resetLimits();
    const { like } = await import("drizzle-orm");
    const res = await adminKeys.POST(
      new NextRequest("http://localhost/api/admin/playout-keys", {
        method: "POST",
        body: JSON.stringify({ label: "Admin made", streamId: MAIN, scopes: ["schedule", "now-airing"] }),
      }),
    );
    expect(res.status).toBe(201);
    const made = await res.json();
    expect(made.key).toMatch(/^evtv_pk_/);
    const list = await (await adminKeys.GET()).json();
    const rec = list.keys.find((k: { id: string }) => k.id === made.record.id);
    expect(rec.status).toBe("active");
    expect(JSON.stringify(list)).not.toContain(made.key);
    expect(list.channels.map((c: { id: string }) => c.id)).toContain(MAIN);

    expect((await adminKeys.POST(new NextRequest("http://x", { method: "POST", body: JSON.stringify({ label: "", streamId: MAIN, scopes: ["schedule"] }) }))).status).toBe(400);
    expect((await adminKeys.POST(new NextRequest("http://x", { method: "POST", body: JSON.stringify({ label: "a", streamId: "nope", scopes: ["schedule"] }) }))).status).toBe(400);
    expect((await adminKeys.POST(new NextRequest("http://x", { method: "POST", body: JSON.stringify({ label: "a", streamId: MAIN, scopes: ["root"] }) }))).status).toBe(400);

    const del = await adminKey.DELETE(new NextRequest("http://x", { method: "DELETE" }), { params: Promise.resolve({ id: made.record.id }) });
    expect(del.status).toBe(200);
    expect((await adminKey.DELETE(new NextRequest("http://x", { method: "DELETE" }), { params: Promise.resolve({ id: made.record.id }) })).status).toBe(409);
    expect(await keys.resolveKey(made.key)).toBeNull();

    const rows = await db.select().from(schema.auditLog).where(like(schema.auditLog.action, "playout.key.%"));
    expect(rows.map((r) => r.action).sort()).toEqual(["playout.key.create", "playout.key.revoke"]);
    const text = JSON.stringify(rows);
    expect(text).not.toContain(made.key);
    expect(text).not.toMatch(/"keyHash"\s*:\s*"[0-9a-f]{20,}/);
    const created = rows.find((r) => r.action === "playout.key.create")!;
    expect(created.before).toBeNull();
    expect(created.after).toMatchObject({ label: "Admin made", streamId: MAIN });
    expect(rows.find((r) => r.action === "playout.key.revoke")!.after).toHaveProperty("revokedAt");
  });
});
