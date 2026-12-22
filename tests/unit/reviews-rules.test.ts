import { describe, expect, it } from "vitest";
import { createReviewSchema, moderateReviewSchema, updateReviewSchema } from "@/lib/reviews/schema";
import { byRating, summarize, summarizeByTarget } from "@/lib/reviews/summary";
import { JsonLd, tvSeries, withReviews } from "@/lib/seo/json-ld";

/** The rules of the Reviews model that need no database. The rest is in reviews-db.test.ts. */

const base = { targetType: "show", targetId: "show_1", rating: 4, body: "Good." };

describe("review input", () => {
  it("takes a whole rating from 1 to 5 and nothing else", () => {
    for (const rating of [1, 5]) expect(createReviewSchema.safeParse({ ...base, rating }).success).toBe(true);
    for (const rating of [0, 6, 3.5, "5", undefined]) {
      expect(createReviewSchema.safeParse({ ...base, rating }).success).toBe(false);
    }
  });

  it("caps the text at 2,000 characters and trims it", () => {
    expect(createReviewSchema.safeParse({ ...base, body: "a".repeat(2001) }).success).toBe(false);
    expect(createReviewSchema.parse({ ...base, body: "  fine  " }).body).toBe("fine");
  });

  it("refuses an unknown kind of thing and an over-long id", () => {
    expect(createReviewSchema.safeParse({ ...base, targetType: "user" }).success).toBe(false);
    expect(createReviewSchema.safeParse({ ...base, targetId: "x".repeat(129) }).success).toBe(false);
  });

  it("needs something to change, and a reason to hide", () => {
    expect(updateReviewSchema.safeParse({}).success).toBe(false);
    expect(moderateReviewSchema.safeParse({ status: "hidden" }).success).toBe(false);
    expect(moderateReviewSchema.safeParse({ status: "hidden", reason: "abuse" }).success).toBe(true);
    expect(moderateReviewSchema.safeParse({ status: "visible" }).success).toBe(true);
  });
});

describe("average and count", () => {
  it("is one decimal, with a bar per star", () => {
    expect(summarize([{ rating: 5, n: 2 }, { rating: 4, n: 1 }])).toEqual({
      average: 4.7,
      count: 3,
      distribution: { "1": 0, "2": 0, "3": 0, "4": 1, "5": 2 },
    });
  });

  it("has no average with no reviews", () => {
    expect(summarize([])).toMatchObject({ average: null, count: 0 });
  });
});

describe("structured data", () => {
  const node = () => tvSeries({ name: "A show", path: "/show/a" });
  const one = { count: 1, average: 5, items: [{ rating: 5, body: "", author: "Ada", createdAt: "2026-12-22T10:00:00Z" }] };

  it("says nothing about ratings when there are none", () => {
    for (const none of [null, { count: 0, average: null, items: [] }]) {
      const out = withReviews(node(), none);
      expect(out).not.toHaveProperty("aggregateRating");
      expect(out).not.toHaveProperty("review");
    }
  });

  it("carries the rating once one is stored", () => {
    const out = withReviews(node(), one);
    expect(out.aggregateRating).toMatchObject({ ratingValue: 5, reviewCount: 1 });
    expect(out.review).toHaveLength(1);
    expect(JsonLd({ data: out })).toBeTruthy();
  });
});

describe("ratings for many things", () => {
  it("averages each thing on its own", () => {
    const all = summarizeByTarget([
      { targetId: "a", rating: 4, n: 1 },
      { targetId: "b", rating: 2, n: 3 },
      { targetId: "a", rating: 5, n: 1 },
    ]);
    expect(all.get("a")).toMatchObject({ average: 4.5, count: 2 });
    expect(all.get("b")).toMatchObject({ average: 2, count: 3 });
    expect(all.get("c")).toBeUndefined();
  });

  it("sorts best first and the unreviewed last", () => {
    const list = [
      { id: "none", rating: null, ratingCount: 0 },
      { id: "good", rating: 4, ratingCount: 1 },
      { id: "best", rating: 5, ratingCount: 1 },
      { id: "liked", rating: 4, ratingCount: 9 },
    ];
    expect(list.sort(byRating).map((s) => s.id)).toEqual(["best", "liked", "good", "none"]);
  });
});
