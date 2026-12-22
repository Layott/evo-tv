import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * The Reviews model and its routes against a real Postgres. Runs only when
 * REVIEWS_TEST_DATABASE_URL points at a migrated database; every row it makes
 * carries the `rvt_` prefix and is removed afterwards.
 */
const URL_ = process.env.REVIEWS_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;

const who = vi.hoisted(() => ({ id: null as string | null, role: "user" }));
vi.mock("@/lib/auth/guards", () => ({
  getCurrentUser: async () => (who.id ? { id: who.id, role: who.role } : null),
  requireMinRole: async () => ({ ok: true, user: { id: "rvt_admin" }, role: "moderator" }),
}));

// The proof of work has its own tests; here it either passed or it did not.
const bot = vi.hoisted(() => ({ ok: true }));
vi.mock("@/lib/bot-check", () => ({
  BOT_CHECK_HEADER: "x-bot-check",
  BOT_CHECK_MESSAGES: { BOT_CHECK_REQUIRED: "Required.", BOT_CHECK_FAILED: "Failed." },
  verifyBotCheck: async () => (bot.ok ? { ok: true } : { ok: false, code: "BOT_CHECK_REQUIRED" }),
}));

const STAMP = Date.now().toString(36);
const u = (n: string) => `rvt_${n}_${STAMP}`;
const A = u("a");
const B = u("b");
const BUYER = u("buyer");
// Its own account, so its writes are not already spent against the rate limit.
const C = u("c");
const SHOW = u("show");
const PRODUCT = u("product");

run("reviews (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let list: typeof import("@/app/api/reviews/route");
  let one: typeof import("@/app/api/reviews/[id]/route");
  let admin: typeof import("@/app/api/admin/reviews/[id]/route");
  let seo: typeof import("@/lib/reviews/service")["reviewsForSeo"];
  let reviewId = "";

  const url = "http://localhost/api/reviews";
  const send = (method: string, body?: unknown, at = url) =>
    new NextRequest(at, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const as = (id: string | null) => {
    who.id = id;
  };
  const post = async (id: string | null, body: Record<string, unknown>) => {
    as(id);
    const res = await list.POST(send("POST", body));
    return { status: res.status, json: await res.json() };
  };
  const read = async (targetType: string, targetId: string) => {
    const res = await list.GET(send("GET", undefined, `${url}?targetType=${targetType}&targetId=${targetId}`));
    return (await res.json()).data;
  };
  const params = (id: string) => ({ params: Promise.resolve({ id }) });

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    list = await import("@/app/api/reviews/route");
    one = await import("@/app/api/reviews/[id]/route");
    admin = await import("@/app/api/admin/reviews/[id]/route");
    ({ reviewsForSeo: seo } = await import("@/lib/reviews/service"));
    const t = new Date();
    for (const id of [A, B, C, BUYER, "rvt_admin"]) {
      await db
        .insert(schema.user)
        .values({ id, name: id, email: `${id}@example.invalid`, createdAt: t, updatedAt: t })
        .onConflictDoNothing();
    }
    await db.insert(schema.shows).values({ id: SHOW, slug: SHOW, title: "Review test show" });
    await db.insert(schema.products).values({ id: PRODUCT, slug: PRODUCT, name: "Test shirt", category: "apparel", priceNgn: 1000 });
    await db.insert(schema.orders).values({
      id: u("order"),
      userId: BUYER,
      status: "paid",
      items: [{ productId: PRODUCT, productName: "Test shirt", variantId: null, variantLabel: null, qty: 1, unitPriceNgn: 1000, thumbnailUrl: "" }],
      subtotalNgn: 1000,
      totalNgn: 1000,
      paymentRef: u("ref"),
      createdAt: t.toISOString(),
    });
  });

  afterAll(async () => {
    const { eq, inArray, like } = await import("drizzle-orm");
    await db.delete(schema.reviews).where(like(schema.reviews.userId, "rvt_%"));
    await db.delete(schema.orders).where(eq(schema.orders.userId, BUYER));
    await db.delete(schema.products).where(eq(schema.products.id, PRODUCT));
    await db.delete(schema.shows).where(eq(schema.shows.id, SHOW));
    await db.delete(schema.auditLog).where(eq(schema.auditLog.actorId, "rvt_admin"));
    await db.delete(schema.user).where(inArray(schema.user.id, [A, B, C, BUYER, "rvt_admin"]));
  });

  it("refuses a signed-out writer", async () => {
    const res = await post(null, { targetType: "show", targetId: SHOW, rating: 5 });
    expect(res.status).toBe(401);
    expect(res.json.code).toBe("AUTH_REQUIRED");
  });

  it("refuses a post without the bot check", async () => {
    bot.ok = false;
    const res = await post(A, { targetType: "show", targetId: SHOW, rating: 5 });
    bot.ok = true;
    expect(res.status).toBe(403);
    expect(res.json.code).toBe("BOT_CHECK_REQUIRED");
  });

  it("refuses a rating out of range", async () => {
    const res = await post(A, { targetType: "show", targetId: SHOW, rating: 6 });
    expect(res.status).toBe(422);
    expect(res.json.code).toBe("VALIDATION_FAILED");
  });

  it("takes one review per person per thing", async () => {
    expect(await seo("show", SHOW)).toBeNull();
    const first = await post(A, { targetType: "show", targetId: SHOW, rating: 4, body: "<b>Sharp</b>" });
    expect(first.status).toBe(201);
    reviewId = first.json.data.id;
    const second = await post(A, { targetType: "show", targetId: SHOW, rating: 5 });
    expect(second.status).toBe(409);
    expect(second.json.code).toBe("REVIEW_EXISTS");
    const page = await read("show", SHOW);
    expect(page.summary).toMatchObject({ count: 1, average: 4 });
    expect(page.items[0]).toMatchObject({ body: "<b>Sharp</b>", mine: true });
    expect(await seo("show", SHOW)).toMatchObject({ count: 1, average: 4 });
  });

  it("answers somebody else's review like a missing one", async () => {
    as(B);
    for (const id of [reviewId, "review_does_not_exist"]) {
      const patched = await one.PATCH(send("PATCH", { rating: 99 }), params(id));
      expect(patched.status).toBe(404);
      expect((await patched.json()).code).toBe("REVIEW_NOT_FOUND");
      const deleted = await one.DELETE(send("DELETE"), params(id));
      expect(deleted.status).toBe(404);
    }
    as(null);
    expect((await one.DELETE(send("DELETE"), params(reviewId))).status).toBe(401);
  });

  it("leaves a hidden review out of the list, the average and search", async () => {
    await post(B, { targetType: "show", targetId: SHOW, rating: 2 });
    expect((await read("show", SHOW)).summary).toMatchObject({ count: 2, average: 3 });
    const res = await admin.PATCH(send("PATCH", { status: "hidden", reason: "test" }), params(reviewId));
    expect(res.status).toBe(200);
    as(B);
    const page = await read("show", SHOW);
    expect(page.summary).toMatchObject({ count: 1, average: 2 });
    expect(page.items.map((i: { id: string }) => i.id)).not.toContain(reviewId);
    expect(await seo("show", SHOW)).toMatchObject({ count: 1 });
    as(A);
    expect((await read("show", SHOW)).viewer.mine).toMatchObject({ hidden: true });
    expect((await one.DELETE(send("DELETE"), params(reviewId))).status).toBe(403);
    const { eq } = await import("drizzle-orm");
    const [audit] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.targetId, reviewId));
    expect(audit).toMatchObject({ action: "review.hide", before: { status: "visible" } });
  });

  it("answers a made up page cursor with a refusal, not a crash", async () => {
    const cursor = Buffer.from("2026-99-99 10:00:00+00|x").toString("base64url");
    const res = await list.GET(
      send("GET", undefined, `${url}?targetType=show&targetId=${SHOW}&cursor=${cursor}`),
    );
    expect(res.status).toBe(422);
  });

  it("lets only a buyer review a product, and marks it verified", async () => {
    const refused = await post(C, { targetType: "product", targetId: PRODUCT, rating: 1 });
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("REVIEW_NOT_ELIGIBLE");
    const bought = await post(BUYER, { targetType: "product", targetId: PRODUCT, rating: 5 });
    expect(bought.status).toBe(201);
    expect(bought.json.data.verified).toBe(true);
  });

  it("stops the sixth write in ten minutes", async () => {
    let last = 0;
    for (let i = 0; i < 7; i++) {
      as(u("burst"));
      last = (await list.POST(send("POST", {}))).status;
    }
    expect(last).toBe(429);
  });
});
