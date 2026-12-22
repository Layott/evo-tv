/**
 * The three viewer plans against the real local database (skipped without
 * DATABASE_URL): what each unlocks, how many devices, and changing plan.
 * Paystack is an in-memory stand in; no request leaves the machine.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import { and, eq, like } from "drizzle-orm";
import { NextRequest } from "next/server";

import { PLAN_DEVICES } from "@/lib/plans/model";

vi.mock("@/lib/email", () => ({ sendEmail: async () => {} }));
const me = vi.hoisted(() => ({ user: null as null | { id: string; email: string; role: string } }));
vi.mock("@/lib/auth/guards", () => ({ getCurrentUser: async () => me.user }));

const run = describe.skipIf(!process.env.DATABASE_URL);
const SECRET = "sk_test_viewer_plans";
const stamp = `test_plans_${Date.now()}`;

const PLANS = [
  { plan_code: "PLN_s", name: "EVO TV Supporter monthly 1500", amount: 150_000 },
  { plan_code: "PLN_p", name: "EVO TV Premium monthly 4500", amount: 450_000 },
  { plan_code: "PLN_x", name: "EVO TV Premium Plus monthly 10000", amount: 1_000_000 },
];

/** What Paystack holds: each member's subscriptions by code. */
const remote = {
  subs: new Map<string, { customer: string; plan: (typeof PLANS)[number]; status: string }>(),
  disabled: [] as string[],
  checkout: null as null | Record<string, unknown>,
};

function paystackStandIn() {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    const shape = (code: string) => {
      const s = remote.subs.get(code)!;
      return {
        subscription_code: code,
        email_token: `token-${code}`,
        status: s.status,
        next_payment_date: "2027-02-01T09:00:00.000Z",
        plan: s.plan,
      };
    };
    if (pathname === "/plan") {
      return Response.json({
        data: PLANS.map((p) => ({ ...p, interval: "monthly", currency: "NGN" })),
      });
    }
    if (pathname === "/transaction/initialize") {
      remote.checkout = JSON.parse(String(init!.body));
      return Response.json({ data: { authorization_url: "https://pay.test", access_code: "a", reference: "r" } });
    }
    if (pathname.startsWith("/customer/")) {
      const customer = decodeURIComponent(pathname.split("/")[2]!);
      return Response.json({ data: { id: customer, customer_code: customer, email: `${customer}@x.test` } });
    }
    if (pathname === "/subscription") {
      const who = searchParams.get("customer");
      return Response.json({
        data: [...remote.subs].filter(([, s]) => s.customer === who).map(([code]) => shape(code)),
      });
    }
    if (pathname === "/subscription/disable") {
      const { code } = JSON.parse(String(init!.body)) as { code: string };
      remote.disabled.push(code);
      remote.subs.get(code)!.status = "non-renewing";
      return Response.json({ status: true });
    }
    if (pathname.startsWith("/subscription/")) {
      return Response.json({ data: shape(decodeURIComponent(pathname.split("/")[2]!)) });
    }
    throw new Error(`unexpected ${pathname}`);
  });
}

run("viewer plans", () => {
  let dbm: typeof import("@/lib/db");
  let subs: typeof import("@/lib/api/subscriptions");
  let ent: typeof import("@/lib/api/entitlements");
  let devices: typeof import("@/lib/auth/one-device");
  let pending: typeof import("@/lib/payments/pending");
  let hook: typeof import("@/app/api/payments/paystack/webhook/route");
  let initRoute: typeof import("@/app/api/payments/init/route");
  let parties: typeof import("@/app/api/parties/route");
  let ads: typeof import("@/app/api/ads/serve/route");

  let n = 0;
  async function member() {
    const id = `${stamp}_${++n}`;
    await dbm.db.insert(dbm.schema.user).values({ id, name: "Plan test", email: `${id}@x.test`, role: "user" });
    return id;
  }
  const roleOf = async (id: string) =>
    (await dbm.db.select({ role: dbm.schema.user.role }).from(dbm.schema.user).where(eq(dbm.schema.user.id, id)))[0]!.role;
  const can = async (id: string) => ent.getEntitlements(id, await roleOf(id));
  const rowsOf = (id: string) =>
    dbm.db.select().from(dbm.schema.subscriptions).where(eq(dbm.schema.subscriptions.userId, id));
  const rowOf = async (id: string, tier: "supporter" | "premium" | "plus") =>
    (await rowsOf(id)).find((r) => r.tier === tier)!;

  const send = (event: string, data: unknown) => {
    const body = JSON.stringify({ event, data });
    return hook.POST(
      new Request("http://test/hook", {
        method: "POST",
        headers: { "x-paystack-signature": crypto.createHmac("sha512", SECRET).update(body).digest("hex") },
        body,
      }) as never,
    );
  };

  const checkout = async (id: string, body: Record<string, unknown>) => {
    me.user = { id, email: `${id}@x.test`, role: (await roleOf(id))! };
    await pending.releaseCheckout(id);
    return initRoute.POST(
      new Request("http://test/api/payments/init", { method: "POST", body: JSON.stringify(body) }) as never,
    );
  };

  /** Pays for the plan last put on the checkout and reports the subscription. */
  async function buy(id: string, plan: "supporter" | "premium" | "plus") {
    expect((await checkout(id, { plan, autoRenew: true })).status).toBe(200);
    const sent = remote.checkout as { amount: number; reference: string; metadata: unknown; plan: string };
    const remotePlan = PLANS.find((p) => p.plan_code === sent.plan)!;
    const customer = { customer_code: `CUS_${id}`, email: `${id}@x.test` };
    await send("charge.success", {
      reference: sent.reference,
      status: "success",
      amount: sent.amount,
      metadata: sent.metadata,
      plan: remotePlan,
      customer,
    });
    const code = `SUB_${plan}_${id}`;
    remote.subs.set(code, { customer: customer.customer_code, plan: remotePlan, status: "active" });
    await send("subscription.create", { subscription_code: code, status: "active", plan: remotePlan, customer });
    return code;
  }

  beforeAll(async () => {
    process.env.PAYSTACK_SECRET_KEY = SECRET;
    process.env.PAYMENT_PROVIDER = "paystack";
    process.env.SECRET_BOX_KEY = "unit-test-secret-box-key-0123456789";
    paystackStandIn();
    // Premium Plus is off sale until watch parties and multi-stream are built
    // (lib/api/tiers.ts). These cases test what buying it does, so it is put on
    // sale for this run only; tiers-on-sale.test.ts holds the refusal.
    (await import("@/lib/api/tiers")).TIERS.find((t) => t.id === "plus")!.onSale = true;
    dbm = await import("@/lib/db");
    subs = await import("@/lib/api/subscriptions");
    ent = await import("@/lib/api/entitlements");
    devices = await import("@/lib/auth/one-device");
    pending = await import("@/lib/payments/pending");
    hook = await import("@/app/api/payments/paystack/webhook/route");
    initRoute = await import("@/app/api/payments/init/route");
    parties = await import("@/app/api/parties/route");
    ads = await import("@/app/api/ads/serve/route");
    await dbm.db.insert(dbm.schema.ads).values({
      id: stamp,
      placement: "mid_roll",
      advertiser: "Plan test",
      mediaUrl: "https://x.test/ad.mp4",
      clickUrl: "https://x.test",
      startAt: new Date(Date.now() - 60_000).toISOString(),
      endAt: new Date(Date.now() + 600_000).toISOString(),
      active: true,
    } as never);
  });

  afterAll(async () => {
    await dbm.db.delete(dbm.schema.ads).where(eq(dbm.schema.ads.id, stamp));
    await dbm.db.delete(dbm.schema.parties).where(like(dbm.schema.parties.hostUserId, `${stamp}%`));
    await dbm.db.delete(dbm.schema.user).where(like(dbm.schema.user.id, `${stamp}%`));
    await dbm.db.delete(dbm.schema.auditLog).where(like(dbm.schema.auditLog.actorId, `${stamp}%`));
    vi.unstubAllGlobals();
  });

  const EXPECTED = {
    supporter: ["adFreeVod", "memberPolls", "noSlowMode", "supporterBadge"],
    premium: ["adFree", "adFreeVod", "earlyAccess", "hdPlayback", "memberPolls", "noSlowMode", "premiumContent", "supporterBadge"],
    plus: ["adFree", "adFreeVod", "earlyAccess", "hdPlayback", "hostWatchParty", "memberPolls", "multiStream", "noSlowMode", "premiumContent", "supporterBadge"],
  } as const;

  it.each(["supporter", "premium", "plus"] as const)("%s unlocks exactly its own list", async (plan) => {
    const id = await member();
    await buy(id, plan);
    const got = await can(id);
    expect(
      Object.entries(got).filter(([, v]) => v === true).map(([k]) => k).sort(),
    ).toEqual([...EXPECTED[plan]]);
    expect(got.devices).toBe(PLAN_DEVICES[plan]);
    // The premium role unlocks all of Premium by itself: Supporter never gets it.
    expect(await roleOf(id)).toBe(plan === "supporter" ? "user" : "premium");

    // The live channel's ad, and watch party hosting.
    const served = await (await ads.GET(new NextRequest("http://test/api/ads/serve?placement=mid_roll"))).json();
    expect(Boolean(served.ad)).toBe(plan === "supporter");
    const party = await parties.POST(
      new NextRequest("http://test/api/parties", { method: "POST", body: JSON.stringify({ name: "Watch" }) }),
    );
    // The body names nothing to watch, so a member who may host gets as far as validation and no further.
    expect((await party.json()).code).toBe(plan === "plus" ? "VALIDATION_FAILED" : "PLAN_REQUIRED");
  });

  it("keeps the newest session on Supporter, two on Premium and three on Premium Plus", async () => {
    for (const [plan, keep] of [["supporter", 1], ["premium", 2], ["plus", 3]] as const) {
      const id = await member();
      await buy(id, plan);
      const ids = [1, 2, 3, 4, 5].map((i) => `${id}_session_${i}`);
      await dbm.db.insert(dbm.schema.session).values(
        ids.map((sid, i) => ({
          id: sid,
          userId: id,
          token: sid,
          expiresAt: new Date(Date.now() + 600_000),
          createdAt: new Date(Date.now() - (5 - i) * 1000),
          updatedAt: new Date(),
        })),
      );
      await devices.endOtherSessions(id, ids[4]!);
      const left = await dbm.db
        .select({ id: dbm.schema.session.id })
        .from(dbm.schema.session)
        .where(eq(dbm.schema.session.userId, id));
      expect(left.map((r) => r.id).sort()).toEqual(ids.slice(5 - keep));
    }
  });

  it("upgrades now and stops the old subscription only once the new payment lands", async () => {
    const id = await member();
    const old = await buy(id, "premium");
    remote.disabled.length = 0;
    expect((await checkout(id, { plan: "plus", autoRenew: true })).status).toBe(200);
    // An abandoned payment page must leave the old plan renewing.
    expect(remote.disabled).toEqual([]);

    const added = await buy(id, "plus");
    expect(remote.disabled).toEqual([old]);
    expect(remote.subs.get(added)!.status).toBe("active");
    expect((await can(id)).tier).toBe("plus");
    expect(await rowOf(id, "premium")).toMatchObject({ status: "canceled", autoRenew: false });
    expect(await rowOf(id, "plus")).toMatchObject({ status: "active", autoRenew: true });
    const audit = await dbm.db
      .select()
      .from(dbm.schema.auditLog)
      .where(and(eq(dbm.schema.auditLog.actorId, id), eq(dbm.schema.auditLog.action, "subscription.plan_change")));
    expect(audit).toHaveLength(1);
  });

  it("downgrades when the paid period ends, never charging both", async () => {
    const id = await member();
    const old = await buy(id, "premium");
    const premiumEnd = (await rowOf(id, "premium")).currentPeriodEnd;
    remote.disabled.length = 0;
    await buy(id, "supporter");
    expect(remote.disabled).toEqual([old]);

    expect((await can(id)).tier).toBe("premium");
    const state = await subs.getPlanState(id);
    expect(state.subscription).toMatchObject({ tier: "premium", autoRenew: true });
    expect(state.renewing).toMatchObject({ tier: "supporter", priceNgn: 1500 });
    expect(state.then).toMatchObject({ tier: "supporter", from: premiumEnd });
    // A month of Supporter on top of the Premium already paid for.
    const days = (Date.parse(state.then!.until) - Date.parse(premiumEnd)) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(28);
    expect(days).toBeLessThanOrEqual(31);

    await dbm.db
      .update(dbm.schema.subscriptions)
      .set({ currentPeriodEnd: new Date(Date.now() - 1000).toISOString() })
      .where(and(eq(dbm.schema.subscriptions.userId, id), eq(dbm.schema.subscriptions.tier, "premium")));
    await subs.lapseEndedSubscriptions();
    expect((await can(id)).tier).toBe("supporter");
    expect(await roleOf(id)).toBe("user");
  });

  it("switches off a plan reported after the member moved on", async () => {
    const id = await member();
    const old = await buy(id, "premium");
    await buy(id, "plus");
    // Paystack reports the old one again, as if it were still charging.
    remote.subs.get(old)!.status = "active";
    remote.disabled.length = 0;
    await send("subscription.create", {
      subscription_code: old,
      status: "active",
      plan: PLANS[1],
      customer: { customer_code: `CUS_${id}` },
    });
    expect(remote.disabled).toEqual([old]);
    expect(await rowOf(id, "premium")).toMatchObject({ status: "canceled", autoRenew: false });
  });

  it("waits for the payment before judging a subscription reported first", async () => {
    const id = await member();
    await buy(id, "premium");
    await buy(id, "supporter");
    expect((await checkout(id, { plan: "premium", autoRenew: true })).status).toBe(200);
    const code = `SUB_again_${id}`;
    const customer = { customer_code: `CUS_${id}` };
    remote.subs.set(code, { customer: customer.customer_code, plan: PLANS[1]!, status: "active" });
    remote.disabled.length = 0;
    const early = await send("subscription.create", { subscription_code: code, status: "active", plan: PLANS[1], customer });
    expect(early.status).toBe(503);
    expect(remote.disabled).toEqual([]);
    await pending.releaseCheckout(id);
  });

  it("signs out the extra devices when a cancelled Premium Plus ends", async () => {
    const id = await member();
    await buy(id, "plus");
    await subs.cancelSubscription(id);
    await dbm.db.insert(dbm.schema.session).values(
      [1, 2, 3].map((i) => ({
        id: `${id}_s${i}`,
        userId: id,
        token: `${id}_s${i}`,
        expiresAt: new Date(Date.now() + 600_000),
        createdAt: new Date(Date.now() - (4 - i) * 1000),
        updatedAt: new Date(),
      })),
    );
    await dbm.db
      .update(dbm.schema.subscriptions)
      .set({ currentPeriodEnd: new Date(Date.now() - 1000).toISOString() })
      .where(eq(dbm.schema.subscriptions.userId, id));
    await subs.lapseEndedSubscriptions();
    const left = await dbm.db
      .select({ id: dbm.schema.session.id })
      .from(dbm.schema.session)
      .where(eq(dbm.schema.session.userId, id));
    expect(left.map((r) => r.id)).toEqual([`${id}_s3`]);
  });

  it("refuses an older screen that would add a second charge", async () => {
    const id = await member();
    await buy(id, "plus");
    const res = await checkout(id, { plan: "premium" });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("ALREADY_RENEWING");
  });
});
