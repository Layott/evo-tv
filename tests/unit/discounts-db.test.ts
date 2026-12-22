import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import crypto from "node:crypto";

/**
 * Codes, quote, order, callback and webhook against a real Postgres. Runs only
 * when DISCOUNTS_TEST_DATABASE_URL points at a migrated database; every row it
 * makes carries the `dct` prefix and is removed afterwards. Paystack is faked.
 */
const URL_ = process.env.DISCOUNTS_TEST_DATABASE_URL;
const run = URL_ ? describe : describe.skip;
if (URL_) process.env.DATABASE_URL = URL_;
process.env.PAYSTACK_SECRET_KEY = "sk_test_discounts";

const who = vi.hoisted(() => ({ id: "" as string }));
vi.mock("@/lib/auth/guards", () => ({
  getCurrentUser: async () => (who.id ? { id: who.id, email: `${who.id}@example.invalid` } : null),
}));
vi.mock("@/lib/api/admin", () => ({
  requireCapability: async () => ({ ok: true, user: { id: who.id }, role: "admin" }),
}));
vi.mock("@/lib/email", () => ({ sendEmail: vi.fn(async () => {}) }));
vi.mock("@/lib/api/notifications", () => ({ createNotification: vi.fn(async () => {}) }));

const pay = vi.hoisted(() => ({
  charged: [] as { reference: string; amountNgn: number }[],
  result: { status: "success", amountNgn: 0 } as { status: string; amountNgn: number },
  down: false,
}));
vi.mock("@/lib/payments/provider", async (original) => ({
  ...(await original<typeof import("@/lib/payments/provider")>()),
  getProvider: () => ({
    id: "mock",
    initCheckout: async (i: { reference: string; amountNgn: number }) => {
      if (pay.down) throw new Error("down");
      pay.charged.push(i);
      return { redirectUrl: "http://pay.invalid", reference: i.reference };
    },
    verify: async (reference: string) => ({ reference, ...pay.result }),
  }),
}));

const STAMP = Date.now().toString(36).toUpperCase();
const PRODUCT = `dct_product_${STAMP}`;
const ADMIN = `dct_admin_${STAMP}`;
const PRICE = 10_000;

run("discount codes (database)", () => {
  let db: typeof import("@/lib/db").db;
  let schema: typeof import("@/lib/db").schema;
  let orders: typeof import("@/app/api/orders/route");
  let quote: typeof import("@/app/api/orders/quote/route");
  let callback: typeof import("@/app/api/orders/[id]/confirm-payment/route");
  let webhook: typeof import("@/app/api/payments/paystack/webhook/route");
  let adminList: typeof import("@/app/api/admin/discounts/route");
  let adminOne: typeof import("@/app/api/admin/discounts/[id]/route");
  let users = 0;

  const send = (path: string, body: unknown, method = "POST", headers: Record<string, string> = {}) =>
    new NextRequest(`http://localhost${path}`, {
      method,
      headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID(), ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  const items = [{ productId: PRODUCT, variantId: null, qty: 1 }];
  const shipping = {
    fullName: "Test Buyer", phone: "+234 800 000 0000", address1: "1 Test Road",
    city: "Lagos", state: "Lagos", country: "Nigeria",
  };

  async function buyer(): Promise<string> {
    const id = `dct_user_${STAMP}_${++users}`;
    const t = new Date();
    await db.insert(schema.user).values({ id, name: id, email: `${id}@example.invalid`, createdAt: t, updatedAt: t });
    return id;
  }
  async function order(userId: string, discountCode?: string, extra: object = {}) {
    who.id = userId;
    const res = await orders.POST(send("/api/orders", { items, shipping, discountCode, ...extra }));
    return { status: res.status, json: await res.json() };
  }
  async function ask(userId: string, discountCode: string) {
    who.id = userId;
    const res = await quote.POST(send("/api/orders/quote", { items, discountCode }));
    return { status: res.status, json: await res.json() };
  }
  async function make(code: string, over: object = {}) {
    who.id = ADMIN;
    const res = await adminList.POST(
      send("/api/admin/discounts", { code: `${code}${STAMP}`, kind: "percent", value: 10, maxUsesPerUser: null, ...over }),
    );
    expect(res.status).toBe(201);
    return (await res.json()).discount as { id: string; code: string };
  }
  const confirm = async (id: string) =>
    (await callback.GET(new Request(`http://localhost/api/orders/${id}/confirm-payment`), {
      params: Promise.resolve({ id }),
    })).headers.get("location")!;
  const statusOf = async (id: string) => {
    const { eq } = await import("drizzle-orm");
    return (await db.select().from(schema.orders).where(eq(schema.orders.id, id)))[0]!.status;
  };

  beforeAll(async () => {
    ({ db, schema } = await import("@/lib/db"));
    orders = await import("@/app/api/orders/route");
    quote = await import("@/app/api/orders/quote/route");
    callback = await import("@/app/api/orders/[id]/confirm-payment/route");
    webhook = await import("@/app/api/payments/paystack/webhook/route");
    adminList = await import("@/app/api/admin/discounts/route");
    adminOne = await import("@/app/api/admin/discounts/[id]/route");
    const t = new Date();
    await db.insert(schema.user).values({ id: ADMIN, name: ADMIN, email: `${ADMIN}@example.invalid`, createdAt: t, updatedAt: t });
    await db.insert(schema.products).values({
      id: PRODUCT, slug: PRODUCT.toLowerCase(), name: "Test shirt", category: "apparel", priceNgn: PRICE, inventory: 1000,
    });
  });

  beforeEach(() => {
    pay.down = false;
    pay.charged.length = 0;
  });

  afterAll(async () => {
    const { like, eq } = await import("drizzle-orm");
    await db.delete(schema.discountRedemptions).where(like(schema.discountRedemptions.userId, `dct_user_${STAMP}%`));
    await db.delete(schema.discountCodes).where(like(schema.discountCodes.code, `%${STAMP}`));
    await db.delete(schema.idempotencyKeys).where(like(schema.idempotencyKeys.userId, `dct_user_${STAMP}%`));
    await db.delete(schema.orders).where(like(schema.orders.userId, `dct_user_${STAMP}%`));
    await db.delete(schema.products).where(eq(schema.products.id, PRODUCT));
    await db.delete(schema.auditLog).where(eq(schema.auditLog.actorId, ADMIN));
    await db.delete(schema.user).where(like(schema.user.id, `dct_%${STAMP}%`));
  });

  it("charges the discounted amount for a percent and a naira code, typed in any case", async () => {
    const pct = await make("PCT");
    const flat = await make("FLAT", { kind: "fixed", value: 1_500 });
    const u = await buyer();
    const a = await order(u, pct.code.toLowerCase());
    expect(a.status).toBe(200);
    expect(a.json.order).toMatchObject({ subtotalNgn: PRICE, discountNgn: 1_000, totalNgn: PRICE - 1_000 + 2_500 });
    const b = await order(u, flat.code);
    expect(b.json.order.totalNgn).toBe(PRICE - 1_500 + 2_500);
    expect(pay.charged.map((c) => c.amountNgn)).toEqual([11_500, 11_000]);
    const q = await ask(u, pct.code);
    expect(q.json.data).toMatchObject({ discountNgn: 1_000, totalNgn: 11_500 });
  });

  it("ignores every price a client sends", async () => {
    const u = await buyer();
    const res = await order(u, undefined, {
      totalNgn: 1, discountNgn: 9_999, amountOff: 9_999,
      items: [{ productId: PRODUCT, qty: 1, priceNgn: 1, unitPriceNgn: 1 }],
    });
    expect(res.json.order.totalNgn).toBe(PRICE + 2_500);
    expect(pay.charged[0]!.amountNgn).toBe(PRICE + 2_500);
  });

  it("refuses with a code: unknown, expired, not started, paused, minimum", async () => {
    const u = await buyer();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const cases: [string, string][] = [
      [`NOPE${STAMP}`, "CODE_NOT_FOUND"],
      [(await make("OLD", { endsAt: past })).code, "CODE_EXPIRED"],
      [(await make("SOON", { startsAt: future })).code, "CODE_NOT_STARTED"],
      [(await make("OFF", { active: false })).code, "CODE_PAUSED"],
      [(await make("BIG", { minOrderNgn: PRICE + 1 })).code, "CODE_MIN_ORDER"],
    ];
    for (const [code, expected] of cases) {
      const q = await ask(u, code);
      expect([q.status, q.json.code]).toEqual([422, expected]);
      expect(q.json.message.length).toBeGreaterThan(5);
      expect((await order(u, code)).json.code).toBe(expected);
    }
    expect(pay.charged).toEqual([]);
  });

  it("holds the total and per person limits", async () => {
    const once = await make("ONCE", { maxUsesPerUser: 1 });
    const u = await buyer();
    const first = await order(u, once.code);
    expect((await order(u, once.code)).json.code).toBe("CODE_PENDING");
    pay.result = { status: "success", amountNgn: first.json.order.totalNgn };
    await confirm(first.json.order.id);
    expect((await order(u, once.code)).json.code).toBe("CODE_ALREADY_USED");

    const single = await make("SINGLE", { maxUses: 1 });
    expect((await order(await buyer(), single.code)).status).toBe(200);
    expect((await order(await buyer(), single.code)).json.code).toBe("CODE_USED_UP");
  });

  it("gives the last use to exactly one of many checkouts at once", async () => {
    const last = await make("LAST", { maxUses: 1 });
    const buyers = await Promise.all(Array.from({ length: 8 }, buyer));
    // `who` is read when each handler starts, so set it per call.
    const results = await Promise.all(buyers.map((b) => order(b, last.code)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.json.code === "CODE_USED_UP")).toHaveLength(7);
    const { eq } = await import("drizzle-orm");
    const rows = await db.select().from(schema.discountRedemptions).where(eq(schema.discountRedemptions.codeId, last.id));
    expect(rows).toHaveLength(1);
  });

  it("releases the use when the payment fails, the provider is down, or the order is abandoned", async () => {
    const code = await make("REL", { maxUses: 1 });
    const first = await order(await buyer(), code.code);
    pay.result = { status: "failed", amountNgn: 0 };
    expect(await confirm(first.json.order.id)).toContain("payment=failed");
    expect(await statusOf(first.json.order.id)).toBe("cancelled");

    pay.down = true;
    const down = await order(await buyer(), code.code);
    expect([down.status, down.json.code]).toEqual([502, "PAYMENT_UNAVAILABLE"]);
    pay.down = false;

    const abandoned = await order(await buyer(), code.code);
    expect(abandoned.status).toBe(200);
    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.discountRedemptions)
      .set({ createdAt: new Date(Date.now() - 31 * 60_000) })
      .where(eq(schema.discountRedemptions.orderId, abandoned.json.order.id));
    expect((await order(await buyer(), code.code)).status).toBe(200);
  });

  it("honours a late payment at its price and flags it only when the limit is passed", async () => {
    const { eq } = await import("drizzle-orm");
    const lapse = (orderId: string) =>
      db
        .update(schema.discountRedemptions)
        .set({ createdAt: new Date(Date.now() - 31 * 60_000) })
        .where(eq(schema.discountRedemptions.orderId, orderId));
    const settle = async (o: { id: string; totalNgn: number }) => {
      pay.result = { status: "success", amountNgn: o.totalNgn };
      expect(await confirm(o.id)).toContain("payment=success");
      expect(await statusOf(o.id)).toBe("paid");
    };
    const flagOf = async (orderId: string) =>
      (await db.select().from(schema.discountRedemptions).where(eq(schema.discountRedemptions.orderId, orderId)))[0]!
        .overLimit;
    const listed = async (id: string) => {
      who.id = ADMIN;
      const res = await adminList.GET();
      return ((await res.json()).discounts as { id: string; uses: number; overLimit: number }[]).find((d) => d.id === id);
    };

    // Late, and nobody else took the use: nothing to flag.
    const free = await make("LATEOK", { maxUses: 1 });
    const alone = (await order(await buyer(), free.code)).json.order;
    await lapse(alone.id);
    await settle(alone);
    expect(await flagOf(alone.id)).toBe(false);

    const code = await make("LATE", { maxUses: 1 });
    const late = (await order(await buyer(), code.code)).json.order;
    await lapse(late.id);
    const next = (await order(await buyer(), code.code)).json.order;
    await settle(next);
    await settle(late);
    expect([await flagOf(late.id), await flagOf(next.id)]).toEqual([true, false]);
    expect(await listed(code.id)).toMatchObject({ uses: 2, overLimit: 1 });

    // A declined attempt releases the use, and a retry on the same page can still pay.
    const declined = await make("RETRY", { maxUses: 1 });
    const first = (await order(await buyer(), declined.code)).json.order;
    pay.result = { status: "failed", amountNgn: 0 };
    await confirm(first.id);
    expect((await order(await buyer(), declined.code)).status).toBe(200);
    await settle(first);
    expect(await flagOf(first.id)).toBe(true);
  });

  it("answers a repeated checkout with the first order, charging and redeeming once", async () => {
    const code = await make("IDEM");
    const u = await buyer();
    const key = { "idempotency-key": crypto.randomUUID() };
    who.id = u;
    const go = async () =>
      (await orders.POST(send("/api/orders", { items, shipping, discountCode: code.code }, "POST", key))).json();
    const a = await go();
    const b = await go();
    expect(b.order.id).toBe(a.order.id);
    expect(pay.charged).toHaveLength(1);
    expect(await (async () => {
      const { eq } = await import("drizzle-orm");
      return db.select().from(schema.discountRedemptions).where(eq(schema.discountRedemptions.codeId, code.id));
    })()).toHaveLength(1);
  });

  it("refuses a wrong paid amount on the callback and the webhook, and accepts the right one", async () => {
    const code = await make("AMT");
    const res = await order(await buyer(), code.code);
    const { id, totalNgn, paymentRef } = res.json.order;
    pay.result = { status: "success", amountNgn: totalNgn - 1 };
    expect(await confirm(id)).toContain("payment=failed");
    expect(await statusOf(id)).toBe("pending");

    const hook = async (amountNgn: number) => {
      const body = JSON.stringify({
        event: "charge.success",
        data: { reference: paymentRef, status: "success", amount: amountNgn * 100 },
      });
      const sig = crypto.createHmac("sha512", "sk_test_discounts").update(body).digest("hex");
      return webhook.POST(send("/api/payments/paystack/webhook", body, "POST", { "x-paystack-signature": sig }));
    };
    await hook(totalNgn + 2_500);
    expect(await statusOf(id)).toBe("pending");
    expect((await hook(totalNgn)).status).toBe(200);
    expect(await statusOf(id)).toBe("paid");

    // The callback arriving after the webhook changes nothing twice.
    pay.result = { status: "success", amountNgn: totalNgn };
    expect(await confirm(id)).toContain("payment=success");
    const { eq } = await import("drizzle-orm");
    const [p] = await db.select().from(schema.products).where(eq(schema.products.id, PRODUCT));
    expect(p!.inventory).toBeLessThan(1000);
    const stock = p!.inventory;
    await confirm(id);
    const [again] = await db.select().from(schema.products).where(eq(schema.products.id, PRODUCT));
    expect(again!.inventory).toBe(stock);
  });

  it("audits create and pause with both sides, refuses a taken code, and limits guessing", async () => {
    const code = await make("AUD");
    who.id = ADMIN;
    const dup = await adminList.POST(send("/api/admin/discounts", { code: code.code.toLowerCase(), kind: "percent", value: 5 }));
    expect(dup.status).toBe(409);
    const patched = await adminOne.PATCH(send(`/api/admin/discounts/${code.id}`, { active: false, code: "HIJACK" }, "PATCH"), {
      params: Promise.resolve({ id: code.id }),
    });
    expect((await patched.json()).discount).toMatchObject({ active: false, code: code.code });
    const { and, eq } = await import("drizzle-orm");
    const [row] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.targetId, code.id), eq(schema.auditLog.action, "discount.update")));
    expect(row).toMatchObject({ before: { active: true }, after: { active: false }, capability: "commerce" });

    const guesser = await buyer();
    const answers: number[] = [];
    for (let i = 0; i < 21; i++) answers.push((await ask(guesser, `GUESS${i}`)).status);
    expect(answers.slice(0, 20).every((s) => s === 422)).toBe(true);
    expect(answers[20]).toBe(429);
    expect((await order(guesser, "GUESSAGAIN")).status).toBe(429);
  });
});
