import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { initCheckout, getProvider } = vi.hoisted(() => {
  const initCheckout = vi.fn(async (input: { reference: string }) => ({
    redirectUrl: "https://pay.example/x",
    reference: input.reference,
  }));
  return {
    initCheckout,
    getProvider: vi.fn(() => ({ id: "paystack", initCheckout })),
  };
});

vi.mock("@/lib/payments/provider", () => ({ getProvider }));
vi.mock("@/lib/api/subscriptions", () => ({ renewingTiers: async () => [], stopRenewal: async () => {} }));
vi.mock("@/lib/auth/guards", () => ({
  getCurrentUser: async () => ({ id: "u1", email: "viewer@example.com" }),
}));

import { POST } from "@/app/api/payments/init/route";
import { listTiers, paidTier } from "@/lib/api/tiers";

const init = (plan: string) =>
  POST(
    new NextRequest("http://localhost/api/payments/init", {
      method: "POST",
      body: JSON.stringify({ plan }),
    }),
  );

beforeEach(() => {
  getProvider.mockClear();
  initCheckout.mockClear();
});

describe("what can be bought", () => {
  it.each(["free", "pro", "gold"])("refuses to start a payment for %s", async (plan) => {
    const res = await init(plan);
    expect(res.status).toBe(422);
    expect(getProvider).not.toHaveBeenCalled();
    expect(initCheckout).not.toHaveBeenCalled();
  });

  it.each([
    ["supporter", 1500],
    ["premium", 4500],
  ])("charges %s at the server's price", async (plan, price) => {
    const res = await init(plan as string);
    expect(res.status).toBe(200);
    expect(initCheckout).toHaveBeenCalledWith(expect.objectContaining({ amountNgn: price }));
    expect(paidTier({ plan: plan as string, amountNgn: price as number })?.id).toBe(plan);
    expect(paidTier({ plan: plan as string, amountNgn: (price as number) - 1 })).toBeNull();
  });

  // Premium Plus is listed but not sold until watch parties and multi-stream
  // exist (owner, 22 December 2026: "We go with C").
  it("refuses Premium Plus while it is off sale, and never charges for it", async () => {
    const res = await init("plus");
    expect(res.status).toBe(409);
    expect(initCheckout).not.toHaveBeenCalled();
    expect(paidTier({ plan: "plus", amountNgn: 10000 })).toBeNull();
  });

  it("lists three paid plans, sells two, and no Pro", () => {
    expect(listTiers().map((t) => [t.id, t.name, t.priceNgn, t.onSale])).toEqual([
      ["free", "Free", 0, true],
      ["supporter", "Supporter", 1500, true],
      ["premium", "Premium", 4500, true],
      ["plus", "Premium Plus", 10000, false],
    ]);
  });
});
