import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Database-backed checks of playout phase 2: the media library, the two-way
 * schedule sync and the website's schedule editor. Runs only when
 * PLAYOUT_TEST_DATABASE_URL points at a throwaway Postgres whose tables exist
 * (`drizzle-kit push`). Skipped everywhere else.
 */
const URL_ = process.env.PLAYOUT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;

vi.mock("@/lib/api/admin", () => ({
  requireCapability: async () => ({ ok: true, user: { id: "user_sy_admin" }, role: "head_admin" }),
}));

const A = "stream_sy_a";
const B = "stream_sy_b";
const SHOW = "show_sy_1";
const SEASON = "season_sy_1";
const EPS = ["ep_sy_1", "ep_sy_2", "ep_sy_3"];

type Handler = (req: NextRequest) => Promise<Response>;
type IdHandler = (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;

run("playout phase 2 (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let keys: typeof import("@/lib/playout/keys");
  let store: typeof import("@/lib/playout/schedule-store");
  let lib: typeof import("@/lib/playout/library-store");
  let libraryRoute: typeof import("@/app/api/playout/v1/library/route");
  let changes: typeof import("@/app/api/playout/v1/schedule/changes/route");
  let sched: typeof import("@/app/api/playout/v1/schedule/route");
  let whoami: typeof import("@/app/api/playout/v1/whoami/route");
  let adminLib: typeof import("@/app/api/admin/playout-library/route");
  let adminMatch: typeof import("@/app/api/admin/playout-library/match/route");
  let adminTargets: typeof import("@/app/api/admin/playout-library/targets/route");
  let adminSched: typeof import("@/app/api/admin/playout-schedule/route");
  let adminItem: typeof import("@/app/api/admin/playout-schedule/[id]/route");
  let adminChain: typeof import("@/app/api/admin/playout-schedule/chain/route");
  let adminCopy: typeof import("@/app/api/admin/playout-schedule/copy-day/route");
  let resetLimits: () => void;
  let fullKey = "";
  let schedOnlyKey = "";

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    keys = await import("@/lib/playout/keys");
    store = await import("@/lib/playout/schedule-store");
    lib = await import("@/lib/playout/library-store");
    libraryRoute = await import("@/app/api/playout/v1/library/route");
    changes = await import("@/app/api/playout/v1/schedule/changes/route");
    sched = await import("@/app/api/playout/v1/schedule/route");
    whoami = await import("@/app/api/playout/v1/whoami/route");
    adminLib = await import("@/app/api/admin/playout-library/route");
    adminMatch = await import("@/app/api/admin/playout-library/match/route");
    adminTargets = await import("@/app/api/admin/playout-library/targets/route");
    adminSched = await import("@/app/api/admin/playout-schedule/route");
    adminItem = await import("@/app/api/admin/playout-schedule/[id]/route");
    adminChain = await import("@/app/api/admin/playout-schedule/chain/route");
    adminCopy = await import("@/app/api/admin/playout-schedule/copy-day/route");
    ({ resetLimits } = await import("@/lib/playout/rate-limit"));

    const t = new Date();
    await db.insert(schema.user).values({ id: "user_sy_admin", email: "playout-sync-admin@example.invalid", createdAt: t, updatedAt: t } as never).onConflictDoNothing();
    const base = { streamerName: "x", createdAt: new Date().toISOString() };
    await db.insert(schema.streams).values([
      { id: A, title: "Sync Channel A", ...base, streamKeyHash: "sy_h1" },
      { id: B, title: "Sync Channel B", ...base, streamKeyHash: "sy_h2" },
    ]);
    await db.insert(schema.shows).values({ id: SHOW, slug: "sy-one-piece", title: "One Piece" } as never);
    await db.insert(schema.seasons).values({ id: SEASON, showId: SHOW, seasonNumber: 1 } as never);
    await db.insert(schema.episodes).values(
      EPS.map((id, i) => ({ id, showId: SHOW, seasonId: SEASON, seasonNumber: 1, episodeNumber: i + 1, title: `Chapter ${i + 1}`, runtimeSec: 1440 })) as never,
    );
    fullKey = (await keys.createKey({ label: "sync pc", streamId: A, scopes: ["schedule", "now-airing", "library", "sync"], createdBy: null })).key;
    schedOnlyKey = (await keys.createKey({ label: "old pc", streamId: A, scopes: ["schedule"], createdBy: null })).key;
  });

  afterAll(async () => {
    const { inArray, like, eq, and, or } = await import("drizzle-orm");
    const ids = [A, B];
    await db.delete(schema.playoutScheduleItems).where(inArray(schema.playoutScheduleItems.streamId, ids));
    await db.delete(schema.playoutScheduleWindows).where(inArray(schema.playoutScheduleWindows.streamId, ids));
    await db.delete(schema.playoutMediaFiles).where(inArray(schema.playoutMediaFiles.streamId, ids));
    await db.delete(schema.playoutMediaFolders).where(inArray(schema.playoutMediaFolders.streamId, ids));
    await db.delete(schema.playoutScenes).where(inArray(schema.playoutScenes.streamId, ids));
    await db.delete(schema.playoutKeys).where(inArray(schema.playoutKeys.streamId, ids));
    await db.delete(schema.auditLog).where(and(like(schema.auditLog.action, "playout.%"), or(eq(schema.auditLog.actorId, "user_sy_admin"), inArray(schema.auditLog.targetId, ids))));
    await db.delete(schema.episodes).where(eq(schema.episodes.showId, SHOW));
    await db.delete(schema.seasons).where(eq(schema.seasons.showId, SHOW));
    await db.delete(schema.shows).where(eq(schema.shows.id, SHOW));
    await db.delete(schema.streams).where(inArray(schema.streams.id, ids));
    await db.delete(schema.user).where(inArray(schema.user.id, ["user_sy_admin"]));
  });

  const call = (h: Handler, path: string, key: string | null, body?: unknown, method = "POST") =>
    h(
      new NextRequest(`http://localhost${path}`, {
        method,
        headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json", "x-forwarded-for": "8.8.8.8" },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
  const admin = (h: unknown, path: string, body?: unknown, method = "POST") =>
    (h as Handler)(new NextRequest(`http://localhost${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }));
  const adminId = (h: unknown, id: string, method: string, body?: unknown, q = "") =>
    (h as IdHandler)(new NextRequest(`http://localhost/api/admin/playout-schedule/${id}${q}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), {
      params: Promise.resolve({ id }),
    });

  const file = (n: number, folderId = "f1", extra: Record<string, unknown> = {}) => ({
    id: `file_sy_${n}`,
    folderId,
    relativePath: `Season 1/One Piece ${String(n).padStart(3, "0")}.mp4`,
    name: `One Piece ${String(n).padStart(3, "0")}.mp4`,
    durationMs: 24 * 60_000,
    sizeBytes: 700_000_000,
    modifiedAt: "2026-12-01T10:00:00.000Z",
    ...extra,
  });
  const library = (files: unknown[], over: Record<string, unknown> = {}) => ({
    format: "evotv-playout-library",
    version: 1,
    folders: [
      { id: "f1", label: "One Piece" },
      { id: "f2", label: "Extras" },
    ],
    scenes: ["Live Studio", "Match Desk"],
    files,
    ...over,
  });
  const pull = async (key: string, since: string | null, from = "2027-03-01T00:00:00Z", to = "2027-04-01T00:00:00Z") => {
    const r = await call(changes.GET as Handler, `/api/playout/v1/schedule/changes?${since ? `since=${encodeURIComponent(since)}&` : ""}from=${from}&to=${to}`, key, undefined, "GET");
    return { status: r.status, body: await r.json() };
  };

  it("scopes: library and sync are enforced, whoami lists them", async () => {
    resetLimits();
    const w = await (await call(whoami.GET as Handler, "/x", fullKey, undefined, "GET")).json();
    expect(w.data.scopes).toEqual(["schedule", "now-airing", "library", "sync"]);

    const noLib = await call(libraryRoute.POST, "/x", schedOnlyKey, library([]));
    expect(noLib.status).toBe(403);
    expect((await noLib.json()).code).toBe("FORBIDDEN_CHANNEL");
    expect((await pull(schedOnlyKey, null)).status).toBe(403);
    expect((await call(changes.POST, "/x", schedOnlyKey, { items: [], deletions: [] })).status).toBe(403);
    expect((await call(libraryRoute.POST, "/x", null, library([]))).status).toBe(401);
    expect((await pull("evtv_pk_00000000_" + "0".repeat(64), null)).status).toBe(401);
  });

  it("library: full replace marks unlisted files missing, keeps mappings, refuses bad bodies", async () => {
    resetLimits();
    const first = await call(libraryRoute.POST, "/x", fullKey, library([file(1), file(2), file(3), file(9, "f2", { relativePath: "Extras/Trailer.mp4", name: "Trailer.mp4" })]));
    expect(first.status).toBe(200);
    expect((await first.json()).data).toEqual({ files: 4, missing: 0 });
    expect(await lib.listScenes(A)).toEqual(["Live Studio", "Match Desk"]);

    // An admin maps file 1; a re-send must not undo it.
    await lib.writeMappings(A, [{ fileId: "file_sy_1", mapping: { showId: SHOW, seasonId: SEASON, episodeId: EPS[0] } }]);

    const second = await call(libraryRoute.POST, "/x", fullKey, library([file(1), file(2)], { scenes: ["Live Studio"] }));
    expect((await second.json()).data).toEqual({ files: 2, missing: 2 });
    expect(await lib.listScenes(A)).toEqual(["Live Studio"]);
    const view = await lib.readLibrary(A);
    const all = view.folders.flatMap((f) => f.files);
    expect(all.find((f) => f.fileId === "file_sy_3")).toMatchObject({ missing: true });
    expect(all.find((f) => f.fileId === "file_sy_1")).toMatchObject({ missing: false, showTitle: "One Piece", episodeNumber: 1, episodeTitle: "Chapter 1" });

    // A mapped file that went missing keeps its mapping; when it returns it loses the flag.
    await lib.writeMappings(A, [{ fileId: "file_sy_3", mapping: { showId: SHOW, seasonId: SEASON, episodeId: EPS[2] } }]);
    await call(libraryRoute.POST, "/x", fullKey, library([file(1), file(2)]));
    expect((await lib.filesByIds(A, ["file_sy_3"]))[0]).toMatchObject({ missing: true, episodeNumber: 3 });
    await call(libraryRoute.POST, "/x", fullKey, library([file(1), file(2), file(3), file(9, "f2", { relativePath: "Extras/Trailer.mp4", name: "Trailer.mp4" })], { scenes: ["Live Studio", "Match Desk"] }));
    expect((await lib.filesByIds(A, ["file_sy_3"]))[0]).toMatchObject({ missing: false, episodeNumber: 3 });
    await lib.writeMappings(A, [{ fileId: "file_sy_3", mapping: { showId: null, seasonId: null, episodeId: null } }]);

    // Channel B never sees channel A's files.
    expect((await lib.readLibrary(B)).folders).toEqual([]);

    // Refusals: a drive letter, an unknown folder, oversize, not JSON.
    expect((await call(libraryRoute.POST, "/x", fullKey, library([file(5, "f1", { relativePath: "C:/Videos/x.mp4" })]))).status).toBe(422);
    expect((await call(libraryRoute.POST, "/x", fullKey, library([file(5, "nope")]))).status).toBe(422);
    const big = await call(libraryRoute.POST, "/x", fullKey, "x".repeat(9 * 1024 * 1024));
    expect(big.status).toBe(422);
    expect((await call(libraryRoute.POST, "/x", fullKey, "{nope")).status).toBe(422);
  });

  it("admin library: mapping is validated, audited with before and after, and the auto-match proposes episodes", async () => {
    resetLimits();
    const { like } = await import("drizzle-orm");
    const listed = await (await admin(adminLib.GET, `/api/admin/playout-library?streamId=${A}`, undefined, "GET")).json();
    expect(listed.folders.map((f: { label: string }) => f.label).sort()).toEqual(["Extras", "One Piece"]);
    const found = await (await admin(adminLib.GET, `/api/admin/playout-library?streamId=${A}&search=chapter`, undefined, "GET")).json();
    expect(found.files.map((f: { fileId: string }) => f.fileId)).toEqual(["file_sy_1"]);
    // The editor's picker opens with an empty search box and the client drops an empty search=, so it asks with
    // view=files: that must be the flat list of every file, not the folder view (which crashed Add programme).
    const opened = await (await admin(adminLib.GET, `/api/admin/playout-library?streamId=${A}&view=files`, undefined, "GET")).json();
    expect(Array.isArray(opened.files)).toBe(true);
    expect(opened.files.length).toBeGreaterThanOrEqual(3);
    expect(opened.folders).toBeUndefined();

    const shows = await (await admin(adminTargets.GET, "/api/admin/playout-library/targets?q=one", undefined, "GET")).json();
    expect(shows.shows.map((s: { id: string }) => s.id)).toContain(SHOW);
    const tree = await (await admin(adminTargets.GET, `/api/admin/playout-library/targets?showId=${SHOW}`, undefined, "GET")).json();
    expect(tree.episodes.length).toBe(3);

    // Proposals for the whole folder, writing nothing.
    const prop = await (await admin(adminMatch.POST, "/x", { streamId: A, folderId: "f1", showId: SHOW, seasonId: SEASON })).json();
    expect(prop.files.map((f: { fileId: string; episodeId: string | null; reason: string }) => [f.fileId, f.episodeId, f.reason])).toEqual([
      ["file_sy_1", EPS[0], "matched"],
      ["file_sy_2", EPS[1], "matched"],
      ["file_sy_3", EPS[2], "matched"],
    ]);
    expect((await lib.filesByIds(A, ["file_sy_2"]))[0].showId).toBeNull();

    // Confirm them in one write.
    const apply = await admin(
      adminLib.PATCH,
      "/x",
      {
        streamId: A,
        mappings: prop.files.map((f: { fileId: string; episodeId: string }) => ({ fileId: f.fileId, showId: SHOW, seasonId: SEASON, episodeId: f.episodeId })),
      },
      "PATCH",
    );
    expect(await apply.json()).toEqual({ mapped: 3, changed: 2 });
    expect((await lib.filesByIds(A, ["file_sy_2"]))[0]).toMatchObject({ showTitle: "One Piece", episodeNumber: 2 });

    // Wrong combinations are refused, and nothing changes.
    expect((await admin(adminLib.PATCH, "/x", { streamId: A, mappings: [{ fileId: "file_sy_1", showId: SHOW, seasonId: "season_nope", episodeId: null }] }, "PATCH")).status).toBe(422);
    expect((await admin(adminLib.PATCH, "/x", { streamId: A, mappings: [{ fileId: "file_sy_1", showId: null, seasonId: SEASON }] }, "PATCH")).status).toBe(422);

    // Re-saving the same mapping changes nothing and writes no audit row; clearing one does.
    const again = await admin(adminLib.PATCH, "/x", { streamId: A, mappings: [{ fileId: "file_sy_1", showId: SHOW, seasonId: SEASON, episodeId: EPS[0] }] }, "PATCH");
    expect(await again.json()).toEqual({ mapped: 1, changed: 0 });
    await admin(adminLib.PATCH, "/x", { streamId: A, mappings: [{ fileId: "file_sy_3", showId: null, seasonId: null, episodeId: null }] }, "PATCH");

    const rows = await db.select().from(schema.auditLog).where(like(schema.auditLog.action, "playout.library.map"));
    expect(rows.length).toBe(2);
    const first = rows.find((r) => Object.keys(r.after ?? {}).length === 2)!;
    expect(first.before).toMatchObject({ file_sy_2: { showId: null, episodeId: null } });
    expect(first.after).toMatchObject({ file_sy_2: { showId: SHOW, episodeId: EPS[1] } });
    const clear = rows.find((r) => r !== first)!;
    expect(clear.before).toMatchObject({ file_sy_3: { showId: SHOW } });
    expect(clear.after).toMatchObject({ file_sy_3: { showId: null } });
    // Map file 3 again for the editor steps.
    await lib.writeMappings(A, [{ fileId: "file_sy_3", mapping: { showId: SHOW, seasonId: SEASON, episodeId: EPS[2] } }]);
  });

  let itemA = "";
  let itemLive = "";

  it("editor: a programme is built from the file, audited, and flows out through the changes feed", async () => {
    resetLimits();
    const { like } = await import("drizzle-orm");
    expect((await pull(fullKey, null)).body.data.items).toEqual([]);

    const made = await admin(adminSched.POST, "/x", { streamId: A, kind: "file", fileId: "file_sy_1", start: "2027-03-10T18:00:00.000Z" });
    expect(made.status).toBe(201);
    const m = (await made.json()).item;
    itemA = m.id;
    expect(m).toMatchObject({ title: "One Piece", subtitle: "S1E1 - Chapter 1", end: "2027-03-10T18:24:00.000Z", origin: "website", fileId: "file_sy_1" });

    const liveMade = await admin(adminSched.POST, "/x", { streamId: A, kind: "live", title: "Match Day", start: "2027-03-10T19:00:00.000Z", end: "2027-03-10T20:00:00.000Z", scene: "Live Studio" });
    expect(liveMade.status).toBe(201);
    itemLive = (await liveMade.json()).item.id;
    // An unreported scene, an unknown file and a start-less draft are refused.
    expect((await admin(adminSched.POST, "/x", { streamId: A, kind: "live", title: "x", start: "2027-03-10T19:00:00.000Z", end: "2027-03-10T20:00:00.000Z", scene: "Nope" })).status).toBe(422);
    expect((await admin(adminSched.POST, "/x", { streamId: A, kind: "file", fileId: "ghost", start: "2027-03-10T19:00:00.000Z" })).status).toBe(422);
    expect((await admin(adminSched.POST, "/x", { streamId: A, kind: "file", fileId: "file_sy_1" })).status).toBe(422);

    // The day view reads them back with their file.
    const day = await (await admin(adminSched.GET, `/api/admin/playout-schedule?streamId=${A}&date=2027-03-10`, undefined, "GET")).json();
    expect(day.items.map((i: { id: string }) => i.id)).toEqual([itemA, itemLive]);
    expect(day.items[0].file).toMatchObject({ name: "One Piece 001.mp4", missing: false });
    expect(day.scenes).toEqual(["Live Studio", "Match Desk"]);

    // The plugin pulls them.
    const p = await pull(fullKey, null);
    expect(p.body.data.items.map((i: { id: string }) => i.id).sort()).toEqual([itemA, itemLive].sort());
    const got = p.body.data.items.find((i: { id: string }) => i.id === itemA);
    expect(got).toMatchObject({ kind: "file", fileId: "file_sy_1", inPointMs: 0, outPointMs: 0, scene: null, deletedAt: null, origin: "website" });
    const cursor = p.body.data.cursor as string;
    // Nothing new since: same cursor, no items.
    expect((await pull(fullKey, cursor)).body.data).toEqual({ cursor, items: [] });

    const rows = await db.select().from(schema.auditLog).where(like(schema.auditLog.action, "playout.schedule.add"));
    expect(rows.length).toBe(2);
    expect(rows[0].before).toBeNull();
    expect(rows[0].after).toHaveProperty("title");
  });

  it("changes feed: pages by cursor, carries tombstones, and refuses a foreign cursor", async () => {
    resetLimits();
    const head = await store.headSeq(A);
    // Page through everything one at a time.
    const seen: string[] = [];
    let since: number | null = null;
    for (let i = 0; i < 10; i++) {
      const page: Awaited<ReturnType<typeof store.changesSince>> = await store.changesSince({ streamId: A, from: "2027-03-01T00:00:00Z", to: "2027-04-01T00:00:00Z", since, limit: 1 });
      if (!page.length) break;
      seen.push(...page.map((p) => p.id));
      since = page[page.length - 1].seq;
    }
    expect(seen.sort()).toEqual([itemA, itemLive].sort());
    expect(since).toBeLessThanOrEqual(head);

    const cursor = (await pull(fullKey, null)).body.data.cursor as string;
    // Delete from the website: the feed now shows a tombstone, and only that item.
    expect((await adminId(adminItem.DELETE, itemLive, "DELETE", undefined, `?streamId=${A}`)).status).toBe(200);
    const after = await pull(fullKey, cursor);
    expect(after.body.data.items.map((i: { id: string; deletedAt: string | null }) => [i.id, !!i.deletedAt])).toEqual([[itemLive, true]]);
    // A second delete finds nothing.
    expect((await adminId(adminItem.DELETE, itemLive, "DELETE", undefined, `?streamId=${A}`)).status).toBe(404);
    // A full pull includes the tombstone too.
    const full = await pull(fullKey, null);
    expect(full.body.data.items.find((i: { id: string }) => i.id === itemLive).deletedAt).toBeTruthy();

    expect((await pull(fullKey, "not-a-cursor")).status).toBe(422);
    expect((await call(changes.GET as Handler, "/api/playout/v1/schedule/changes?from=2027-03-01T00:00:00Z", fullKey, undefined, "GET")).status).toBe(422);
    // Another channel's key sees none of this.
    const other = (await keys.createKey({ label: "b", streamId: B, scopes: ["sync"], createdBy: null })).key;
    expect((await pull(other, null)).body.data.items).toEqual([]);
  });

  it("latest change wins in both directions, ties keep the server copy", async () => {
    resetLimits();
    const cur = (await store.getItems(A, [itemA]))[0];
    const serverAt = Date.parse(cur.updatedAt);
    const edit = (over: Record<string, unknown>) => ({
      id: itemA,
      start: cur.start,
      end: cur.end,
      title: "Plugin title",
      subtitle: "S1E1",
      kind: "file",
      fileId: "file_sy_1",
      inPointMs: 0,
      outPointMs: 0,
      scene: null,
      updatedAt: new Date(serverAt + 1000).toISOString(),
      ...over,
    });
    const push = async (body: unknown) => (await call(changes.POST, "/x", fullKey, body)).json();

    // Older plugin edit: rejected, with the server's copy.
    const older = await push({ items: [edit({ updatedAt: new Date(serverAt - 5000).toISOString() })] });
    expect(older.data.applied).toEqual([]);
    expect(older.data.rejected).toEqual([{ id: itemA, reason: "older", current: expect.objectContaining({ title: "One Piece", origin: "website" }) }]);
    // Exact tie: the server copy stays.
    const tie = await push({ items: [edit({ updatedAt: cur.updatedAt })] });
    expect(tie.data.rejected.map((r: { id: string }) => r.id)).toEqual([itemA]);
    expect((await store.getItems(A, [itemA]))[0].title).toBe("One Piece");

    // Newer plugin edit: applied, origin plugin, and it appears in the feed.
    const before = await pull(fullKey, null);
    const newer = await push({ items: [edit({})] });
    expect(newer.data.applied).toEqual([itemA]);
    expect(newer.data.rejected).toEqual([]);
    expect(typeof newer.data.cursor).toBe("string");
    expect((await store.getItems(A, [itemA]))[0]).toMatchObject({ title: "Plugin title", origin: "plugin" });
    const feed = await pull(fullKey, before.body.data.cursor);
    expect(feed.body.data.items.map((i: { id: string; origin: string }) => [i.id, i.origin])).toEqual([[itemA, "plugin"]]);

    // The website edits after: its later stamp wins, back to origin website.
    expect((await adminId(adminItem.PATCH, itemA, "PATCH", { streamId: A, title: "Website title" })).status).toBe(200);
    expect(await store.getItems(A, [itemA])).toEqual([expect.objectContaining({ title: "Website title", origin: "website" })]);

    // Delete vs edit. An older plugin deletion loses to the website edit...
    const site = (await store.getItems(A, [itemA]))[0];
    const oldDel = await push({ deletions: [{ id: itemA, deletedAt: new Date(Date.parse(site.updatedAt) - 1000).toISOString() }] });
    expect(oldDel.data.rejected.map((r: { id: string }) => r.id)).toEqual([itemA]);
    expect((await store.getLive(A, itemA))?.title).toBe("Website title");
    // ...a newer one deletes it...
    const newDel = await push({ deletions: [{ id: itemA, deletedAt: new Date(Date.parse(site.updatedAt) + 2000).toISOString() }] });
    expect(newDel.data.applied).toEqual([itemA]);
    expect(await store.getLive(A, itemA)).toBeUndefined();
    const tomb = (await store.getItems(A, [itemA]))[0];
    expect(tomb.deletedAt).toBeTruthy();
    // ...an edit older than the tombstone cannot revive it, a newer one does.
    const stale = await push({ items: [edit({ title: "Zombie", updatedAt: new Date(Date.parse(tomb.deletedAt!) - 500).toISOString() })] });
    expect(stale.data.rejected.map((r: { id: string }) => r.id)).toEqual([itemA]);
    expect(await store.getLive(A, itemA)).toBeUndefined();
    const revive = await push({ items: [edit({ title: "Back", updatedAt: new Date(Date.parse(tomb.deletedAt!) + 500).toISOString() })] });
    expect(revive.data.applied).toEqual([itemA]);
    expect((await store.getLive(A, itemA))?.title).toBe("Back");
    // Deleting what never existed converges quietly.
    const ghost = await push({ deletions: [{ id: "never-heard-of-it", deletedAt: new Date().toISOString() }] });
    expect(ghost.data.applied).toEqual(["never-heard-of-it"]);

    // A future timestamp is clamped to now: it wins now but cannot beat a later website edit.
    await new Promise((r) => setTimeout(r, 20));
    const future = await push({ items: [edit({ title: "Future", updatedAt: "2099-01-01T00:00:00.000Z" })] });
    expect(future.data.applied).toEqual([itemA]);
    expect(Date.parse((await store.getLive(A, itemA))!.updatedAt)).toBeLessThan(Date.now() + 5_000);
    await adminId(adminItem.PATCH, itemA, "PATCH", { streamId: A, title: "Website again" });
    expect((await store.getLive(A, itemA))?.title).toBe("Website again");
  });

  it("the plugin may only name scenes it reported, and holds to the same programme rules", async () => {
    resetLimits();
    const live = { id: "plug-live", start: "2027-03-10T21:00:00.000Z", end: "2027-03-10T22:00:00.000Z", title: "Live", subtitle: "", kind: "live", fileId: null, inPointMs: 0, outPointMs: 0, updatedAt: new Date().toISOString() };
    const bad = await call(changes.POST, "/x", fullKey, { items: [{ ...live, scene: "Not Reported" }] });
    expect(bad.status).toBe(422);
    expect((await bad.json()).message).toContain("Not Reported");
    expect(await store.getItems(A, ["plug-live"])).toEqual([]);
    const good = await call(changes.POST, "/x", fullKey, { items: [{ ...live, scene: "Live Studio" }] });
    expect((await good.json()).data.applied).toEqual(["plug-live"]);
    expect(await store.getItems(A, ["plug-live"])).toEqual([expect.objectContaining({ scene: "Live Studio", kind: "live", origin: "plugin" })]);
    expect((await call(changes.POST, "/x", fullKey, { items: [{ ...live, id: "x", end: live.start, scene: "Live Studio" }] })).status).toBe(422);
  });

  it("the v1 window publish still works and republishing the same window is quiet", async () => {
    resetLimits();
    const body = {
      format: "evotv-playout-schedule",
      version: 1,
      from: "2027-04-01T00:00:00.000Z",
      to: "2027-04-02T00:00:00.000Z",
      items: [{ id: "w1", start: "2027-04-01T10:00:00.000Z", end: "2027-04-01T10:30:00.000Z", title: "Window", subtitle: "", kind: "file", updatedAt: "2026-12-01T00:00:00.000Z" }],
    };
    expect((await call(sched.POST, "/x", fullKey, body)).status).toBe(200);
    const head = await store.headSeq(A);
    await call(sched.POST, "/x", fullKey, body);
    expect(await store.headSeq(A)).toBe(head);
    const feed = await pull(fullKey, null, "2027-04-01T00:00:00Z", "2027-04-02T00:00:00Z");
    expect(feed.body.data.items).toEqual([expect.objectContaining({ id: "w1", origin: "plugin", fileId: null, inPointMs: 0, outPointMs: 0, scene: null })]);
  });

  it("editor: moving, re-timing, chaining, copying a day and handing it back to the rotation", async () => {
    resetLimits();
    const { eq, like } = await import("drizzle-orm");
    const mk = async (fileId: string, start: string) => (await (await admin(adminSched.POST, "/x", { streamId: A, kind: "file", fileId, start })).json()).item as { id: string; end: string };
    const p1 = await mk("file_sy_1", "2027-03-15T10:00:00.000Z");
    const p2 = await mk("file_sy_2", "2027-03-15T10:30:00.000Z");
    const p3 = await mk("file_sy_3", "2027-03-15T11:00:00.000Z");

    // Cut p1 down (In 1 min, Out 11 min): it is 10 minutes now, leaving a gap before p2.
    const cut = await adminId(adminItem.PATCH, p1.id, "PATCH", { streamId: A, inPointMs: 60_000, outPointMs: 11 * 60_000 });
    expect((await cut.json()).item).toMatchObject({ end: "2027-03-15T10:10:00.000Z", inPointMs: 60_000, outPointMs: 660_000 });
    // Chain: p2 and p3 close the gap.
    expect(await (await admin(adminChain.POST, "/x", { streamId: A, date: "2027-03-15", fromId: p1.id })).json()).toEqual({ moved: 2 });
    expect(await store.getLive(A, p2.id)).toMatchObject({ start: "2027-03-15T10:10:00.000Z", end: "2027-03-15T10:34:00.000Z" });
    expect(await store.getLive(A, p3.id)).toMatchObject({ start: "2027-03-15T10:34:00.000Z", end: "2027-03-15T10:58:00.000Z" });
    expect(await (await admin(adminChain.POST, "/x", { streamId: A, date: "2027-03-15", fromId: p1.id })).json()).toEqual({ moved: 0 });
    // A move keeps the length; a bad time is refused; a missing programme is a 404.
    const moved = await adminId(adminItem.PATCH, p3.id, "PATCH", { streamId: A, start: "2027-03-15T12:00:00.000Z" });
    expect((await moved.json()).item).toMatchObject({ start: "2027-03-15T12:00:00.000Z", end: "2027-03-15T12:24:00.000Z" });
    expect((await adminId(adminItem.PATCH, p3.id, "PATCH", { streamId: A, start: "garbage" })).status).toBe(422);
    expect((await adminId(adminItem.PATCH, "nope", "PATCH", { streamId: A, title: "x" })).status).toBe(404);

    // Copy 15 March onto 16 and 17 March; a busy target is refused unless replace is set.
    expect(await (await admin(adminCopy.POST, "/x", { streamId: A, from: "2027-03-15", to: ["2027-03-16", "2027-03-17"] })).json()).toEqual({ created: 6, removed: 0, days: 2 });
    const d16 = await store.listBetween(A, "2027-03-15T23:00:00.000Z", "2027-03-16T23:00:00.000Z");
    expect(d16.map((i) => i.start)).toEqual(["2027-03-16T10:00:00.000Z", "2027-03-16T10:10:00.000Z", "2027-03-16T12:00:00.000Z"]);
    expect(d16.map((i) => i.id)).not.toContain(p1.id);
    const busy = await admin(adminCopy.POST, "/x", { streamId: A, from: "2027-03-15", to: ["2027-03-16"] });
    expect(busy.status).toBe(409);
    expect((await busy.json()).busy).toEqual(["2027-03-16"]);
    expect(await (await admin(adminCopy.POST, "/x", { streamId: A, from: "2027-03-15", to: ["2027-03-16"], replace: true })).json()).toEqual({ created: 3, removed: 3, days: 1 });
    expect((await store.listBetween(A, "2027-03-15T23:00:00.000Z", "2027-03-16T23:00:00.000Z")).length).toBe(3);

    // Every write above was audited with both sides where there is one.
    const audits = await db.select().from(schema.auditLog).where(like(schema.auditLog.action, "playout.schedule.%"));
    const edit = audits.find((r) => r.action === "playout.schedule.edit" && (r.after as Record<string, unknown> | null)?.outPointMs === 660_000)!;
    expect(edit.before).toMatchObject({ end: "2027-03-15T10:24:00.000Z" });
    expect(edit.after).toMatchObject({ end: "2027-03-15T10:10:00.000Z" });
    expect(audits.some((r) => r.action === "playout.schedule.chain" && r.before && r.after)).toBe(true);
    expect(audits.filter((r) => r.action === "playout.schedule.copy_day").length).toBe(2);
    const del = audits.filter((r) => r.action === "playout.schedule.delete");
    expect(del[0].before).toMatchObject({ title: expect.any(String) });
    expect(del[0].after).toBeNull();

    // Hand 17 March back: its programmes are tombstoned, and the plugin hears of it.
    const cursor = (await pull(fullKey, null)).body.data.cursor as string;
    expect(await (await admin(adminSched.DELETE, `/api/admin/playout-schedule?streamId=${A}&date=2027-03-17`, undefined, "DELETE")).json()).toEqual({ removed: 3 });
    const heard = await pull(fullKey, cursor);
    expect(heard.body.data.items.length).toBe(3);
    expect(heard.body.data.items.every((i: { deletedAt: string | null }) => !!i.deletedAt)).toBe(true);
    expect(await store.listBetween(A, "2027-03-16T23:00:00.000Z", "2027-03-17T23:00:00.000Z")).toEqual([]);
    const rel = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "playout.schedule.release_day"));
    expect(rel[0].after).toBeNull();
  });

  it("a day touched on the website or by sync is a published day, until it is handed back", async () => {
    resetLimits();
    // 10 March (Lagos) was written by the editor; 11 March nobody touched.
    expect(await store.coverageBetween(A, "2027-03-09T00:00:00.000Z", "2027-03-13T00:00:00.000Z")).toEqual([{ from: "2027-03-09T23:00:00.000Z", to: "2027-03-10T23:00:00.000Z" }]);
    // 17 March was released: no mark left. 15 and 16 March merge into one range.
    expect(await store.coverageBetween(A, "2027-03-17T00:00:00.000Z", "2027-03-17T23:00:00.000Z")).toEqual([]);
    expect(await store.coverageBetween(A, "2027-03-14T00:00:00.000Z", "2027-03-17T00:00:00.000Z")).toEqual([{ from: "2027-03-14T23:00:00.000Z", to: "2027-03-16T23:00:00.000Z" }]);
    expect(await store.coverageBetween(B, "2027-03-01T00:00:00.000Z", "2027-04-01T00:00:00.000Z")).toEqual([]);
  });
});
