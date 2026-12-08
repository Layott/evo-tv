import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The media library is written in one transaction (`replaceLibrary`) and must be
 * read from one snapshot (`readLibrary`). Found on 8 December 2026 by the plugin's
 * end to end test against this server: a read that landed during the plugin's
 * first send listed the files under a bare folder id with no scenes, because the
 * three reads ran on three pool connections either side of the commit.
 *
 * Two lists alternate while readers run in parallel; every read must be wholly
 * one list or the other. Runs only when PLAYOUT_TEST_DATABASE_URL points at a
 * throwaway Postgres (`drizzle-kit push`).
 */
const URL_ = process.env.PLAYOUT_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;

const S = "stream_snap_s";

run("playout library reads one snapshot (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let lib: typeof import("@/lib/playout/library-store");

  const file = (n: number, folderId: string) => ({
    id: `file_snap_${n}`,
    folderId,
    relativePath: `Season 1/ep${n}.mp4`,
    name: `ep${n}.mp4`,
    durationMs: 60000,
    sizeBytes: 1000,
    modifiedAt: null,
  });
  // List A: folder fa, files 1 to 40, scene "Scene A". List B: folder fb, files 41 to 80, scene "Scene B".
  const listA = { folders: [{ id: "fa", label: "Folder A" }], scenes: ["Scene A"], files: Array.from({ length: 40 }, (_, i) => file(i + 1, "fa")) };
  const listB = { folders: [{ id: "fb", label: "Folder B" }], scenes: ["Scene B"], files: Array.from({ length: 40 }, (_, i) => file(i + 41, "fb")) };

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    lib = await import("@/lib/playout/library-store");
    await db.insert(schema.streams).values({ id: S, title: "Snapshot Channel", streamerName: "x", createdAt: new Date().toISOString(), streamKeyHash: "snap_h1" });
  });

  afterAll(async () => {
    const { eq } = await import("drizzle-orm");
    await db.delete(schema.playoutMediaFiles).where(eq(schema.playoutMediaFiles.streamId, S));
    await db.delete(schema.playoutMediaFolders).where(eq(schema.playoutMediaFolders.streamId, S));
    await db.delete(schema.playoutScenes).where(eq(schema.playoutScenes.streamId, S));
    await db.delete(schema.streams).where(eq(schema.streams.id, S));
  });

  it("every read is wholly one list or the other while the list is replaced", async () => {
    await lib.replaceLibrary(S, listA);
    let writing = true;
    const writer = (async () => {
      for (let i = 0; i < 30; i++) await lib.replaceLibrary(S, i % 2 === 0 ? listB : listA);
      writing = false;
    })();
    const torn: string[] = [];
    let reads = 0;
    const reader = async () => {
      while (writing) {
        const v = await lib.readLibrary(S);
        reads++;
        const live = v.folders.flatMap((f) => f.files.filter((x) => !x.missing).map((x) => `${f.label}:${x.fileId}`));
        const scene = v.scenes.join(",");
        const fromA = live.length === 40 && live.every((x) => x.startsWith("Folder A:"));
        const fromB = live.length === 40 && live.every((x) => x.startsWith("Folder B:"));
        const ok = (scene === "Scene A" && fromA) || (scene === "Scene B" && fromB);
        if (!ok) torn.push(`scenes=${scene} live=${live.length} first=${live[0] ?? "-"}`);
      }
    };
    await Promise.all([writer, reader(), reader(), reader(), reader()]);
    expect(reads).toBeGreaterThan(20);
    expect(torn.slice(0, 5)).toEqual([]);
  }, 60000);
});
