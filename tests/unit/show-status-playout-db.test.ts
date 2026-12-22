import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * A show is on the channel while the 24/7 playout schedule has one of its
 * programmes ahead (inbox 85, 22 December 2026). Runs only when
 * SHOWS_TEST_DATABASE_URL points at a migrated database.
 */
const URL_ = process.env.SHOWS_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;

const STAMP = Date.now().toString(36);
const id = (n: string) => `ssp_${n}_${STAMP}`;
const STREAM = id("stream");
const SHOW = id("show");
const OTHER = id("other");
const FILE = id("file");
const LOOSE = id("loose");
const H = 3_600_000;

run("show status from the playout schedule (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let state: typeof import("@/lib/api/show-state");

  const programme = async (itemId: string, fileId: string, startMs: number, durMs: number) =>
    db.insert(schema.playoutScheduleItems).values({
      streamId: STREAM,
      itemId: id(itemId),
      startsAt: new Date(startMs).toISOString(),
      endsAt: new Date(startMs + durMs).toISOString(),
      title: `C06 (${itemId})`,
      kind: "file",
      fileId,
    });

  const clearProgrammes = async () => {
    const { eq } = await import("drizzle-orm");
    await db.delete(schema.playoutScheduleItems).where(eq(schema.playoutScheduleItems.streamId, STREAM));
  };

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    state = await import("@/lib/api/show-state");
    await db.insert(schema.shows).values([
      { id: SHOW, slug: SHOW, title: "Mapped show" },
      { id: OTHER, slug: OTHER, title: "Other show" },
    ]);
    await db.insert(schema.playoutMediaFiles).values([
      { streamId: STREAM, fileId: FILE, folderId: "f", relativePath: "C06 (X).mp4", name: "C06 (X).mp4", showId: SHOW },
      { streamId: STREAM, fileId: LOOSE, folderId: "f", relativePath: "C07 (Y).mp4", name: "C07 (Y).mp4" },
    ]);
  });

  afterAll(async () => {
    const { eq, inArray } = await import("drizzle-orm");
    await clearProgrammes();
    await db.delete(schema.playoutMediaFiles).where(eq(schema.playoutMediaFiles.streamId, STREAM));
    await db.delete(schema.shows).where(inArray(schema.shows.id, [SHOW, OTHER]));
  });

  it("is airing when a programme playing its mapped file is ahead", async () => {
    await clearProgrammes();
    await programme("soon", FILE, Date.now() + 3 * H, H);
    expect(await state.deriveShowStatus(SHOW, null)).toBe("airing");
    // The same programme does not make another show airing.
    expect(await state.deriveShowStatus(OTHER, null)).toBe("upcoming");
  });

  it("is airing while the programme is on air, and on a break once it has ended with nothing ahead", async () => {
    await clearProgrammes();
    await programme("now", FILE, Date.now() - H / 2, H);
    expect(await state.deriveShowStatus(SHOW, null)).toBe("airing");
    await clearProgrammes();
    await programme("past", FILE, Date.now() - 3 * H, H);
    expect(await state.deriveShowStatus(SHOW, null)).toBe("hiatus");
    // A programme of an unmapped file that already aired says nothing about the show.
    await clearProgrammes();
    await programme("pastloose", LOOSE, Date.now() - 3 * H, H);
    expect(await state.deriveShowStatus(SHOW, null)).toBe("upcoming");
  });

  it("ignores a programme more than 14 days out, a deleted one, and an unmapped file", async () => {
    await clearProgrammes();
    await programme("far", FILE, Date.now() + 15 * 24 * H, H);
    await programme("loose", LOOSE, Date.now() + H, H);
    expect(await state.deriveShowStatus(SHOW, null)).toBe("upcoming");

    await clearProgrammes();
    await programme("gone", FILE, Date.now() + H, H);
    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.playoutScheduleItems)
      .set({ deletedAt: new Date().toISOString() })
      .where(eq(schema.playoutScheduleItems.itemId, id("gone")));
    expect(await state.deriveShowStatus(SHOW, null)).toBe("upcoming");
  });

  it("an ended show stays completed whatever is scheduled", async () => {
    await clearProgrammes();
    await programme("ended", FILE, Date.now() + H, H);
    expect(await state.deriveShowStatus(SHOW, new Date().toISOString())).toBe("completed");
  });

  it("refreshAllShowStatuses writes the answer onto the row", async () => {
    await clearProgrammes();
    await programme("bulk", FILE, Date.now() + H, H);
    await state.refreshAllShowStatuses();
    const { eq } = await import("drizzle-orm");
    const row = (await db.select({ status: schema.shows.status }).from(schema.shows).where(eq(schema.shows.id, SHOW)))[0];
    expect(row?.status).toBe("airing");
  });
});
