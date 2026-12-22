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
vi.mock("@/lib/api/subscriptions", () => ({ isRenewing: async () => false, stopRenewal: async () => {} }));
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

describe("tiers that are not on sale", () => {
  it.each(["supporter", "pro"])("refuses to start a payment for %s", async (plan) => {
    const res = await init(plan);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      status: "error",
      code: "TIER_NOT_ON_SALE",
      message: "That plan is not available right now.",
    });
    expect(getProvider).not.toHaveBeenCalled();
    expect(initCheckout).not.toHaveBeenCalled();
  });

  it("still starts a Premium payment", async () => {
    const res = await init("premium");
    expect(res.status).toBe(200);
    expect(initCheckout).toHaveBeenCalledTimes(1);
  });

  it.each(["supporter", "pro"])("never grants %s from a payment", (plan) => {
    expect(paidTier({ plan, amountNgn: 1_000_000 })).toBeNull();
  });

  it("says on every tier whether it is on sale", () => {
    expect(listTiers().map((t) => [t.id, t.onSale])).toEqual([
      ["free", true],
      ["supporter", false],
      ["premium", true],
      ["pro", false],
    ]);
  });
});
