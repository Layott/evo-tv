import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));
vi.mock("@/lib/sse/bus", () => ({ redisClient: () => undefined, emit: () => {} }));

import { grantFor, planNameFor, getTier } from "@/lib/api/tiers";
import { paystack } from "@/lib/payments/paystack";
import { forgetPlanCodes } from "@/lib/payments/plan-cache";
import { addMonth, nextMonthlyCharge } from "@/lib/subscriptions/period";

beforeAll(() => {
  process.env.PAYSTACK_SECRET_KEY = "sk_test_unit";
});
afterEach(() => {
  forgetPlanCodes();
  vi.unstubAllGlobals();
});

const premium = getTier("premium")!;
const wanted = { name: planNameFor(premium), amountNgn: premium.priceNgn };

/** Paystack's plan endpoints over an in-memory list. Never the real API. */
function planApi(existing: Array<Record<string, unknown>> = []) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push(`${method} ${new URL(url).pathname}`);
    if (method === "GET") return Response.json({ data: existing });
    const body = JSON.parse(String(init!.body));
    expect(body).toEqual({ name: wanted.name, interval: "monthly", amount: 450_000, currency: "NGN" });
    existing.push({ ...body, plan_code: "PLN_new" });
    return Response.json({ data: { plan_code: "PLN_new" } });
  });
  return calls;
}

describe("the monthly plan", () => {
  it("is created once and reused, even by two checkouts at once", async () => {
    const calls = planApi();
    const [a, b] = await Promise.all([paystack.ensurePlan(wanted), paystack.ensurePlan(wanted)]);
    expect([a, b, await paystack.ensurePlan(wanted)]).toEqual(["PLN_new", "PLN_new", "PLN_new"]);
    expect(calls).toEqual(["GET /plan", "POST /plan"]);
  });

  it("is not created when the account already has it", async () => {
    const calls = planApi([
      { plan_code: "PLN_old_price", name: "EVO TV Premium monthly 3000", amount: 300_000, interval: "monthly", currency: "NGN" },
      { plan_code: "PLN_have", name: wanted.name, amount: 450_000, interval: "monthly", currency: "NGN" },
    ]);
    expect(await paystack.ensurePlan(wanted)).toBe("PLN_have");
    expect(calls).toEqual(["GET /plan"]);
  });

  it("limits a plan checkout to cards", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ data: { authorization_url: "u", access_code: "a", reference: "r" } });
    });
    const base = { userId: "u", amountNgn: 4500, email: "a@example.com", reference: "r", callbackUrl: "c" };
    await paystack.initCheckout({ ...base, planCode: "PLN_x" });
    await paystack.initCheckout(base);
    expect(bodies[0]).toMatchObject({ plan: "PLN_x", channels: ["card"] });
    expect(bodies[1]).not.toHaveProperty("plan");
    expect(bodies[1]).not.toHaveProperty("channels");
  });
});

describe("what a plan charge grants", () => {
  const planName = planNameFor(premium);

  it("refuses less than the price the plan was made for", () => {
    expect(grantFor({ planName, amountNgn: premium.priceNgn })?.id).toBe("premium");
    expect(grantFor({ planName, plan: "premium", amountNgn: 100 })).toBeNull();
  });

  it("keeps a member's old price, and ignores plans that are not ours", () => {
    expect(grantFor({ planName: "EVO TV Premium monthly 3000", amountNgn: 3000 })?.id).toBe("premium");
    expect(grantFor({ planName: "Shop club monthly 4500", amountNgn: 4500 })).toBeNull();
  });
});

describe("billing dates", () => {
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  it("moves by calendar month and clamps the end of the month", () => {
    expect(iso(addMonth(new Date("2026-12-22T09:00:00Z")))).toBe("2027-01-22");
    expect(iso(addMonth(new Date("2027-01-31T09:00:00Z")))).toBe("2027-02-28");
    expect(iso(nextMonthlyCharge(new Date("2027-01-31T09:00:00Z")))).toBe("2027-02-28");
  });
});
