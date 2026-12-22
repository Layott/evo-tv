/**
 * Automatic renewal end to end against the real local database (skipped without
 * DATABASE_URL): the checkout, every webhook event through the real route, and
 * turning renewal off. Paystack is an in-memory stand in; no request leaves the
 * machine and no email is sent.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import { eq, like } from "drizzle-orm";

const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string; text?: string }> }));
vi.mock("@/lib/email", () => ({
  sendEmail: async (m: { to: string; subject: string; text?: string }) => void mail.sent.push(m),
}));
const me = vi.hoisted(() => ({ user: null as null | { id: string; email: string; role: string } }));
vi.mock("@/lib/auth/guards", () => ({ getCurrentUser: async () => me.user }));

const run = describe.skipIf(!process.env.DATABASE_URL);
const SECRET = "sk_test_auto_renew";
const userId = `test_renew_${Date.now()}`;
const email = `${userId}@example.com`;
const CODE = `SUB_${userId}`;
const CUSTOMER = `CUS_${userId}`;
const TOKEN = "email-token-9f3a";
const PLAN = { plan_code: "PLN_t", name: "EVO TV Premium monthly 4500" };

/** What Paystack holds, and what it was asked to do. */
const remote = { status: "active", disabled: [] as unknown[], inits: [] as Record<string, unknown>[], down: false };

function paystackStandIn() {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    if (remote.down) return new Response("down", { status: 500 });
    const subscription = {
      subscription_code: CODE,
      email_token: TOKEN,
      status: remote.status,
      next_payment_date: "2027-02-01T09:00:00.000Z",
      plan: PLAN,
    };
    if (pathname === "/plan") {
      return Response.json({ data: [{ ...PLAN, amount: 450_000, interval: "monthly", currency: "NGN" }] });
    }
    if (pathname === "/transaction/initialize") {
      remote.inits.push(JSON.parse(String(init!.body)));
      return Response.json({ data: { authorization_url: "https://pay.test", access_code: "a", reference: "r" } });
    }
    if (pathname.startsWith("/customer/")) {
      return Response.json({ data: { id: 1, customer_code: CUSTOMER, email } });
    }
    if (pathname === "/subscription") return Response.json({ data: [subscription] });
    if (pathname === "/subscription/disable") {
      remote.disabled.push(JSON.parse(String(init!.body)));
      remote.status = "non-renewing";
      return Response.json({ status: true });
    }
    if (pathname.startsWith("/subscription/")) {
      const subscription_code = decodeURIComponent(pathname.split("/")[2]!);
      return Response.json({ data: { ...subscription, subscription_code } });
    }
    throw new Error(`unexpected ${pathname}`);
  });
}

run("automatic renewal", () => {
  let dbm: typeof import("@/lib/db");
  let subs: typeof import("@/lib/api/subscriptions");
  let ent: typeof import("@/lib/api/entitlements");
  let hook: typeof import("@/app/api/payments/paystack/webhook/route");
  let initRoute: typeof import("@/app/api/payments/init/route");
  let cancelRoute: typeof import("@/app/api/subscriptions/cancel/route");
  let box: typeof import("@/lib/crypto/secret-box");

  const rows = () =>
    dbm.db.select().from(dbm.schema.subscriptions).where(eq(dbm.schema.subscriptions.userId, userId));
  const row = async () => (await rows())[0]!;
  const set = (values: Record<string, unknown>) =>
    dbm.db.update(dbm.schema.subscriptions).set(values).where(eq(dbm.schema.subscriptions.userId, userId));
  const role = async () =>
    (await dbm.db.select({ role: dbm.schema.user.role }).from(dbm.schema.user).where(eq(dbm.schema.user.id, userId)))[0]!.role;

  const send = (event: string, data: unknown, secret = SECRET) => {
    const body = JSON.stringify({ event, data });
    const signature = crypto.createHmac("sha512", secret).update(body).digest("hex");
    return hook.POST(
      new Request("http://test/api/payments/paystack/webhook", {
        method: "POST",
        headers: { "x-paystack-signature": signature },
        body,
      }) as never,
    );
  };
  const charge = (ref: string, over: Record<string, unknown> = {}) => ({
    reference: `${userId}_${ref}`,
    status: "success",
    amount: 450_000,
    paid_at: new Date().toISOString(),
    plan: PLAN,
    customer: { customer_code: CUSTOMER, email },
    ...over,
  });
  const first = () => charge("first", { metadata: { userId, plan: "premium" } });
  const created = () => ({
    subscription_code: CODE,
    status: "active",
    plan: PLAN,
    customer: { customer_code: CUSTOMER, email },
    next_payment_date: "2027-02-01T09:00:00.000Z",
  });
  const invoice = () => ({
    invoice_code: `INV_${userId}`,
    status: "failed",
    amount: 450_000,
    subscription: { subscription_code: CODE },
    customer: { customer_code: CUSTOMER, email },
  });
  const checkout = (body: Record<string, unknown>) =>
    initRoute.POST(
      new Request("http://test/api/payments/init", { method: "POST", body: JSON.stringify(body) }) as never,
    );

  beforeAll(async () => {
    process.env.PAYSTACK_SECRET_KEY = SECRET;
    process.env.PAYMENT_PROVIDER = "paystack";
    process.env.SECRET_BOX_KEY = "unit-test-secret-box-key-0123456789";
    paystackStandIn();
    dbm = await import("@/lib/db");
    subs = await import("@/lib/api/subscriptions");
    ent = await import("@/lib/api/entitlements");
    hook = await import("@/app/api/payments/paystack/webhook/route");
    initRoute = await import("@/app/api/payments/init/route");
    cancelRoute = await import("@/app/api/subscriptions/cancel/route");
    box = await import("@/lib/crypto/secret-box");
    await dbm.db.insert(dbm.schema.user).values({ id: userId, name: "Renewal test", email });
    me.user = { id: userId, email, role: "user" };
  });

  afterAll(async () => {
    await dbm.db.delete(dbm.schema.user).where(eq(dbm.schema.user.id, userId));
    await dbm.db.delete(dbm.schema.auditLog).where(like(dbm.schema.auditLog.targetId, `%${userId}%`));
    vi.unstubAllGlobals();
  });

  it("puts the plan on the checkout only when the box was ticked", async () => {
    await checkout({ plan: "premium", autoRenew: true });
    await checkout({ plan: "premium", autoRenew: false });
    await checkout({ plan: "premium" });
    expect(remote.inits[0]).toMatchObject({ plan: "PLN_t", channels: ["card"] });
    for (const body of remote.inits.slice(1)) expect(body).not.toHaveProperty("plan");
  });

  it("refuses a second automatic checkout while one is open", async () => {
    const inits = remote.inits.length;
    const res = await checkout({ plan: "premium", autoRenew: true });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("CHECKOUT_PENDING");
    expect(remote.inits).toHaveLength(inits);
  });

  it("writes nothing for a bad signature", async () => {
    expect((await send("charge.success", first(), "sk_test_wrong")).status).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it("asks for the subscription again until the payment has landed", async () => {
    expect((await send("subscription.create", created())).status).toBe(503);
    expect(await rows()).toHaveLength(0);
  });

  it("refuses a charge under the price", async () => {
    await send("charge.success", charge("cheap", { amount: 10_000, metadata: { userId, plan: "premium" } }));
    expect(await rows()).toHaveLength(0);
  });

  it("grants one month per reference and stores the token encrypted", async () => {
    await send("charge.success", first());
    const granted = (await row()).currentPeriodEnd;
    await send("charge.success", first());
    expect((await row()).currentPeriodEnd).toBe(granted);
    expect((await row()).autoRenew).toBe(true);

    expect((await send("subscription.create", created())).status).toBe(200);
    const stored = await row();
    expect(stored.providerSubscriptionCode).toBe(CODE);
    expect(stored.providerEmailTokenEnc).toBeTruthy();
    expect(stored.providerEmailTokenEnc).not.toContain(TOKEN);
    expect(box.decryptSecret(stored.providerEmailTokenEnc!)).toBe(TOKEN);
    await send("subscription.create", created());
    expect((await row()).providerEmailTokenEnc).toBe(stored.providerEmailTokenEnc);

    // Nothing an API or the audit log reads carries the token or the code.
    const shown = JSON.stringify([
      await subs.getActiveSubscription(userId),
      await subs.getSubscriptionById(stored.id),
      await subs.listAllSubscriptions({ limit: 200 }),
    ]);
    expect(shown).not.toContain(stored.providerEmailTokenEnc!);
    expect(shown).not.toContain(CODE);

    expect((await checkout({ plan: "premium", autoRenew: true })).status).toBe(409);
  });

  it("refuses a one-off from somebody who already renews", async () => {
    for (const body of [{ plan: "premium", autoRenew: false }, { plan: "premium" }]) {
      const inits = remote.inits.length;
      const res = await checkout(body);
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({
        code: "ALREADY_RENEWING",
        message: "You already renew every month. Turn it off in Billing first.",
      });
      expect(remote.inits).toHaveLength(inits);
    }
    expect(remote.disabled).toHaveLength(0);
  });

  it("switches off a second subscription for the same plan at once", async () => {
    await send("subscription.create", { ...created(), subscription_code: "SUB_second" });
    expect(remote.disabled).toEqual([{ code: "SUB_second", token: TOKEN }]);
    expect((await row()).providerSubscriptionCode).toBe(CODE);
    expect((await row()).autoRenew).toBe(true);
    remote.disabled.length = 0;
    remote.status = "active";
  });

  it("extends a renewal that carries no account id, once", async () => {
    const before = Date.parse((await row()).currentPeriodEnd);
    await send("charge.success", charge("second"));
    await send("charge.success", charge("second"));
    const after = Date.parse((await row()).currentPeriodEnd);
    expect(after - before).toBeGreaterThanOrEqual(28 * 86_400_000);
    expect(after - before).toBeLessThanOrEqual(31 * 86_400_000);
    expect(await rows()).toHaveLength(1);
  });

  it("keeps Premium for a few days after the end date while it renews", async () => {
    await set({ currentPeriodEnd: new Date(Date.now() - 86_400_000).toISOString() });
    await subs.lapseEndedSubscriptions();
    expect((await row()).status).toBe("active");
    expect(await role()).toBe("premium");
  });

  it("marks a declined card past_due, mails once, and gives up after 3 days", async () => {
    await send("invoice.payment_failed", invoice());
    await send("invoice.payment_failed", invoice());
    expect((await row()).status).toBe("past_due");
    expect(mail.sent.map((m) => m.to)).toEqual([email]);
    expect(mail.sent[0]!.subject).toBe("Your card was declined");
    await subs.lapseEndedSubscriptions();
    expect((await ent.getEntitlements(userId, await role())).adFree).toBe(true);

    await set({ currentPeriodEnd: new Date(Date.now() - 2 * 86_400_000).toISOString() });
    await subs.lapseEndedSubscriptions();
    expect((await row()).status).toBe("past_due");

    await set({ currentPeriodEnd: new Date(Date.now() - 4 * 86_400_000).toISOString() });
    await subs.lapseEndedSubscriptions();
    expect(await role()).toBe("user");
    // Switched off at Paystack too, so nobody is charged for what they lost.
    expect(remote.disabled).toEqual([{ code: CODE, token: TOKEN }]);
    expect(await row()).toMatchObject({ status: "canceled", autoRenew: false });
    remote.disabled.length = 0;
    remote.status = "active";

    // A charge that lands later brings the same row back.
    await send("charge.success", charge("late"));
    expect(await rows()).toHaveLength(1);
    expect(await row()).toMatchObject({ status: "active", autoRenew: true });
    await set({ providerSubscriptionCode: CODE });
  });

  it("stops a declined subscription before starting another payment", async () => {
    await set({ status: "past_due", currentPeriodEnd: new Date(Date.now() - 86_400_000).toISOString() });
    remote.down = true;
    const inits = remote.inits.length;
    expect((await checkout({ plan: "premium" })).status).toBe(502);
    expect(remote.inits).toHaveLength(inits);
    remote.down = false;

    expect((await checkout({ plan: "premium", autoRenew: false })).status).toBe(200);
    expect(remote.disabled).toEqual([{ code: CODE, token: TOKEN }]);
    // The 3 days still run after renewal is off.
    await subs.lapseEndedSubscriptions();
    expect(await row()).toMatchObject({ status: "past_due", autoRenew: false });
    expect((await ent.getEntitlements(userId, await role())).adFree).toBe(true);
    const off = await dbm.db
      .select()
      .from(dbm.schema.auditLog)
      .where(eq(dbm.schema.auditLog.actorId, userId));
    expect(off.map((a) => a.action)).toContain("subscription.renewal_off");

    remote.disabled.length = 0;
    remote.status = "active";
    await set({ status: "active", autoRenew: true });
  });

  it("does not claim renewal is off when Paystack cannot be told", async () => {
    remote.down = true;
    const res = await cancelRoute.POST();
    remote.down = false;
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("RENEWAL_STOP_FAILED");
    expect(await row()).toMatchObject({ status: "active", autoRenew: true });
  });

  it("turns renewal off with the code and the token, keeping the paid days", async () => {
    const end = (await row()).currentPeriodEnd;
    expect((await cancelRoute.POST()).status).toBe(200);
    expect(remote.disabled).toEqual([{ code: CODE, token: TOKEN }]);
    expect(await row()).toMatchObject({ status: "canceled", autoRenew: false, currentPeriodEnd: end });
    expect((await ent.getEntitlements(userId, await role())).adFree).toBe(true);
    // A late redelivery of the create event does not switch it back on.
    await send("subscription.create", created());
    expect((await row()).autoRenew).toBe(false);
  });

  it.each(["subscription.not_renew", "subscription.disable"])(
    "%s switches renewal off and leaves the period alone",
    async (event) => {
      await set({ status: "active", autoRenew: true, providerSubscriptionCode: CODE });
      const end = (await row()).currentPeriodEnd;
      await send(event, created());
      await send(event, created());
      expect(await row()).toMatchObject({ status: "canceled", autoRenew: false, currentPeriodEnd: end });
      expect((await ent.getEntitlements(userId, await role())).adFree).toBe(true);
    },
  );

  it("leaves the new subscription alone when an old one reports late", async () => {
    await set({ status: "active", autoRenew: true, providerSubscriptionCode: null });
    remote.status = "active";
    await send("subscription.disable", { ...created(), subscription_code: "SUB_replaced" });
    expect(await row()).toMatchObject({ status: "active", autoRenew: true });
  });

  it("never matches an event to a member by email alone", async () => {
    await set({ status: "active", autoRenew: true, providerSubscriptionCode: null });
    const before = (await row()).currentPeriodEnd;
    await send("charge.success", charge("stranger", { customer: { customer_code: "CUS_nobody", email } }));
    expect((await row()).currentPeriodEnd).toBe(before);
  });

  it("acknowledges an event it does not know", async () => {
    expect((await send("transfer.success", { reference: "x", amount: 1 })).status).toBe(200);
  });
});
