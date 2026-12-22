import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * A show's rating is what its visible reviews say (R90). Runs only when
 * REVIEWS_TEST_DATABASE_URL points at a migrated database.
 */
const URL_ = process.env.REVIEWS_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;

const STAMP = Date.now().toString(36);
const id = (n: string) => `srt_${n}_${STAMP}`;
const RATED = id("rated");
const UNRATED = id("unrated");
const PEOPLE = [id("a"), id("b"), id("c")];

run("show rating (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let shows: typeof import("@/lib/api/shows");

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    shows = await import("@/lib/api/shows");
    const now = new Date();
    for (const who of PEOPLE) {
      await db.insert(schema.user).values({ id: who, name: who, email: `${who}@example.invalid`, createdAt: now, updatedAt: now });
    }
    // The retired column holds a big number on the unreviewed show: nothing may show it.
    await db.insert(schema.shows).values([
      { id: UNRATED, slug: UNRATED, title: "A unrated", rating: 9.9 },
      { id: RATED, slug: RATED, title: "B rated" },
    ]);
    await db.insert(schema.reviews).values(
      [4, 5, 1].map((rating, i) => ({
        id: id(`review${i}`),
        targetType: "show" as const,
        targetId: RATED,
        userId: PEOPLE[i],
        rating,
        body: "",
        status: i === 2 ? ("hidden" as const) : ("visible" as const),
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      })),
    );
  });

  afterAll(async () => {
    const { inArray } = await import("drizzle-orm");
    await db.delete(schema.reviews).where(inArray(schema.reviews.userId, PEOPLE));
    await db.delete(schema.shows).where(inArray(schema.shows.id, [RATED, UNRATED]));
    await db.delete(schema.user).where(inArray(schema.user.id, PEOPLE));
  });

  it("is null for a show with no reviews", async () => {
    expect(await shows.getShowById(UNRATED)).toMatchObject({ rating: null, ratingCount: 0 });
  });

  it("goes over the API as 0 with no count, which installed app builds can format", async () => {
    expect(shows.forApi((await shows.getShowById(UNRATED))!)).toMatchObject({ rating: 0, ratingCount: 0 });
  });

  it("averages the visible reviews and leaves the hidden one out", async () => {
    expect(await shows.getShowBySlug(RATED)).toMatchObject({ rating: 4.5, ratingCount: 2 });
  });

  it("orders a list by that average, unreviewed shows last", async () => {
    const list = (await shows.listShows()).map((s) => s.id);
    expect(list.indexOf(RATED)).toBeLessThan(list.indexOf(UNRATED));
  });
});
