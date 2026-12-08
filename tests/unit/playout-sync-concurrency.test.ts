import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Database-backed checks of the sync cursor under concurrency, paging, and the
 * latest-wins rules a one-way publisher must not break. Runs only when
 * PLAYOUT_TEST_DATABASE_URL points at a throwaway Postgres (`drizzle-kit push`).
 */
const URL_ = process.env.PLAYOUT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;

vi.mock("@/lib/api/admin", () => ({
  requireCapability: async () => ({ ok: true, user: { id: "user_cc_admin" }, role: "head_admin" }),
}));

const C = "stream_cc_c";
type Handler = (req: NextRequest) => Promise<Response>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

run("playout sync cursor and paging (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let keys: typeof import("@/lib/playout/keys");
  let store: typeof import("@/lib/playout/schedule-store");
  let changes: typeof import("@/app/api/playout/v1/schedule/changes/route");
  let sched: typeof import("@/app/api/playout/v1/schedule/route");
  let resetLimits: () => void;
  let key = "";

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    keys = await import("@/lib/playout/keys");
    store = await import("@/lib/playout/schedule-store");
    changes = await import("@/app/api/playout/v1/schedule/changes/route");
    sched = await import("@/app/api/playout/v1/schedule/route");
    ({ resetLimits } = await import("@/lib/playout/rate-limit"));
    await db.insert(schema.streams).values({ id: C, title: "Cursor Channel", streamerName: "x", createdAt: new Date().toISOString(), streamKeyHash: "cc_h1" });
    key = (await keys.createKey({ label: "cc pc", streamId: C, scopes: ["schedule", "sync"], createdBy: null })).key;
  });

  afterAll(async () => {
    const { eq } = await import("drizzle-orm");
    await db.delete(schema.playoutScheduleItems).where(eq(schema.playoutScheduleItems.streamId, C));
    await db.delete(schema.playoutScheduleWindows).where(eq(schema.playoutScheduleWindows.streamId, C));
    await db.delete(schema.playoutKeys).where(eq(schema.playoutKeys.streamId, C));
    await db.delete(schema.streams).where(eq(schema.streams.id, C));
  });

  const call = (h: Handler, path: string, body?: unknown, method = "POST") =>
    h(
      new NextRequest(`http://localhost${path}`, {
        method,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "x-forwarded-for": "8.8.8.8" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
  const pull = async (since: string | null, from: string, to: string) => {
    const r = await call(changes.GET as Handler, `/api/playout/v1/schedule/changes?${since ? `since=${encodeURIComponent(since)}&` : ""}from=${from}&to=${to}`, undefined, "GET");
    return (await r.json()).data as { cursor: string; items: { id: string; deletedAt: string | null }[] };
  };
  const prog = (title: string, start: string) => ({
    start,
    end: new Date(Date.parse(start) + 600_000).toISOString(),
    title,
    subtitle: "",
    kind: "file" as const,
    fileId: null,
    inPointMs: 0,
    outPointMs: 0,
    scene: null,
  });

  it("a change numbered below a handed-out cursor can never commit after it (two interleaved transactions)", async () => {
    resetLimits();
    const W = ["2030-01-01T00:00:00Z", "2030-02-01T00:00:00Z"] as const;
    const first = await pull(null, W[0], W[1]);

    // Transaction X takes the lock and a change number, then stays open.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let numbered!: () => void;
    const hasNumber = new Promise<void>((r) => (numbered = r));
    const x = db.transaction(async (tx) => {
      await store.lockChannelChanges(tx, C);
      await tx.insert(schema.playoutScheduleItems).values({
        streamId: C, itemId: "cc_x", startsAt: "2030-01-10T10:00:00.000Z", endsAt: "2030-01-10T10:10:00.000Z", title: "X first number",
        subtitle: "", kind: "file", updatedAt: new Date().toISOString(), origin: "website",
      });
      numbered();
      await gate;
    });
    await hasNumber;

    // Transaction Y (the website editor) starts after X took its number. It must wait for X to commit.
    let yDone = false;
    const y = store.createProgramme(C, prog("Y second number", "2030-01-11T10:00:00.000Z")).then((r) => ((yDone = true), r));
    await sleep(400);
    expect(yDone).toBe(false); // without the channel lock Y commits here, with the higher number, before X

    // A reader in the gap sees neither, and is handed a cursor that sits below both.
    const gap = await pull(first.cursor, W[0], W[1]);
    expect(gap.items).toEqual([]);

    release();
    await x;
    const yRow = await y;
    expect(yDone).toBe(true);

    // Whatever cursor the reader holds from before, both changes arrive, X (committed first) numbered below Y.
    const later = await pull(gap.cursor, W[0], W[1]);
    expect(later.items.map((i) => i.id)).toEqual(["cc_x", yRow.id]);
    const rows = await store.changesSince({ streamId: C, from: W[0], to: W[1], since: null, limit: 10 });
    expect(rows.map((r) => r.id)).toEqual(["cc_x", yRow.id]);
    expect(rows[0].seq).toBeLessThan(rows[1].seq);
  });

  it("many concurrent writers and a polling reader: the reader ends up with every change exactly once", async () => {
    resetLimits();
    const W = ["2030-03-01T00:00:00Z", "2030-04-01T00:00:00Z"] as const;
    const base = await pull(null, W[0], W[1]);
    let cursor = base.cursor;
    const seen = new Map<string, number>();
    let writing = true;
    const poller = (async () => {
      while (writing) {
        const p = await pull(cursor, W[0], W[1]);
        cursor = p.cursor;
        for (const i of p.items) seen.set(i.id, (seen.get(i.id) ?? 0) + 1);
        await sleep(5);
      }
    })();
    const made: string[] = [];
    await Promise.all(
      Array.from({ length: 24 }, async (_, n) => {
        for (let k = 0; k < 4; k++) {
          const row = await store.createProgramme(C, prog(`w${n}-${k}`, new Date(Date.parse("2030-03-02T00:00:00Z") + (n * 4 + k) * 700_000).toISOString()));
          made.push(row.id);
        }
      }),
    );
    writing = false;
    await poller;
    const tail = await pull(cursor, W[0], W[1]);
    for (const i of tail.items) seen.set(i.id, (seen.get(i.id) ?? 0) + 1);
    expect(made.length).toBe(96);
    expect([...seen.keys()].sort()).toEqual([...made].sort());
  });

  it("GET returns at most 5000 oldest-first with a cursor that continues (12000 changes)", async () => {
    resetLimits();
    const W = ["2031-01-01T00:00:00Z", "2031-02-20T00:00:00Z"] as const;
    const t0 = Date.parse("2031-01-02T00:00:00Z");
    const stamp = new Date().toISOString();
    for (let i = 0; i < 12000; i += 2000) {
      await db.insert(schema.playoutScheduleItems).values(
        Array.from({ length: 2000 }, (_, k) => {
          const n = i + k;
          return {
            streamId: C, itemId: `pg_${String(n).padStart(5, "0")}`, startsAt: new Date(t0 + n * 300_000).toISOString(),
            endsAt: new Date(t0 + n * 300_000 + 240_000).toISOString(), title: `p${n}`, subtitle: "", kind: "file" as const,
            updatedAt: stamp, origin: "plugin" as const,
          };
        }),
      );
    }
    const sizes: number[] = [];
    const all: string[] = [];
    let since: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const p: Awaited<ReturnType<typeof pull>> = await pull(since, W[0], W[1]);
      sizes.push(p.items.length);
      all.push(...p.items.map((i) => i.id));
      since = p.cursor;
      if (p.items.length < 5000) break;
    }
    expect(sizes).toEqual([5000, 5000, 2000]);
    expect(new Set(all).size).toBe(12000);
    expect(all).toEqual([...all].sort()); // inserted in id order, so oldest change first is id order
    // A change made now is the only thing after the last cursor.
    await store.deleteProgrammes(C, ["pg_00007"]);
    const next = await pull(since, W[0], W[1]);
    expect(next.items.map((i) => [i.id, !!i.deletedAt])).toEqual([["pg_00007", true]]);
  });

  it("a one-way v1 window cannot tombstone or overwrite what was edited after it was generated", async () => {
    resetLimits();
    const W = { from: "2032-01-01T00:00:00Z", to: "2032-01-08T00:00:00Z" };
    const gen = new Date(Date.now() - 60_000).toISOString();
    const item = (id: string, start: string, title: string) => ({ id, start, end: new Date(Date.parse(start) + 600_000).toISOString(), title, subtitle: "", kind: "file" });
    const body = (items: unknown[], generatedAt = gen) => ({ format: "evotv-playout-schedule", version: 1, generatedAt, ...W, items });
    const send = async (b: unknown) => (await call(sched.POST as Handler, "/api/playout/v1/schedule", b)).status;
    expect(await send(body([item("v1_a", "2032-01-02T10:00:00Z", "A"), item("v1_b", "2032-01-02T11:00:00Z", "B")], new Date(Date.now() - 3_600_000).toISOString()))).toBe(200);

    // The website edits A and deletes B after the window below was generated.
    const [edit] = await store.updateProgrammes(C, [{ id: "v1_a", changes: { title: "A edited on the website" } }]);
    expect(edit.after.origin).toBe("website");
    expect(Date.parse(edit.after.updatedAt)).toBeGreaterThan(Date.parse(gen));
    await store.deleteProgrammes(C, ["v1_b"]);

    // A stale one-way body (generated before the edits) lists A under its old title and omits B and adds nothing.
    expect(await send(body([item("v1_a", "2032-01-02T10:00:00Z", "A")]))).toBe(200);
    const live = await store.listBetween(C, "2032-01-01T00:00:00Z", "2032-01-08T00:00:00Z");
    expect(live.map((i) => i.title)).toEqual(["A edited on the website"]);

    // A stale body that omits A does not tombstone it either, and B stays deleted.
    expect(await send(body([]))).toBe(200);
    expect((await store.listBetween(C, "2032-01-01T00:00:00Z", "2032-01-08T00:00:00Z")).map((i) => i.id)).toEqual(["v1_a"]);

    // A body generated after the edits does win, and omitting A then removes it.
    expect(await send(body([], new Date().toISOString()))).toBe(200);
    expect(await store.listBetween(C, "2032-01-01T00:00:00Z", "2032-01-08T00:00:00Z")).toEqual([]);
  });
});
