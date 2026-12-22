import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));

import { paidTier } from "@/lib/api/tiers";
import {
  sendPremiumEndingReminders,
  type EndingSubscription,
  type ReminderStore,
} from "@/lib/subscriptions/premium-ending";

const NOW = new Date("2026-12-22T10:00:00.000Z");
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000).toISOString();

function sub(over: Partial<EndingSubscription> = {}): EndingSubscription {
  return {
    id: "sub_1",
    userId: "u1",
    email: "viewer@example.com",
    tier: "premium",
    status: "active",
    currentPeriodEnd: inDays(2),
    ...over,
  };
}

function fakeStore(rows: EndingSubscription[], fail = false) {
  const claims = new Set<string>();
  const sends: string[] = [];
  const store: ReminderStore = {
    candidates: async () => rows,
    claim: async (id) => (claims.has(id) ? false : (claims.add(id), true)),
    release: async (id) => void claims.delete(id),
    send: async (s) => {
      if (fail) throw new Error("mail down");
      sends.push(s.email);
    },
  };
  return { store, sends, claims };
}

describe("premium ending reminder", () => {
  it("sends once for a subscription ending within 3 days", async () => {
    const f = fakeStore([sub()]);
    await sendPremiumEndingReminders(NOW, f.store);
    await sendPremiumEndingReminders(NOW, f.store);
    expect(f.sends).toEqual(["viewer@example.com"]);
  });

  it.each([
    ["ending in 10 days", { currentPeriodEnd: inDays(10) }],
    ["canceled", { status: "canceled" }],
    ["already ended", { currentPeriodEnd: inDays(-1) }],
  ])("sends nothing for one %s", async (_name, over) => {
    const f = fakeStore([sub(over)]);
    await sendPremiumEndingReminders(NOW, f.store);
    expect(f.sends).toEqual([]);
  });

  it("tells a member who renews about the charge, not the end date", async () => {
    const due = fakeStore([sub({ autoRenew: true, currentPeriodEnd: inDays(20), nextChargeAt: inDays(2) })]);
    await sendPremiumEndingReminders(NOW, due.store);
    expect(due.sends).toEqual(["viewer@example.com"]);
    const notYet = fakeStore([sub({ autoRenew: true, currentPeriodEnd: inDays(2), nextChargeAt: inDays(20) })]);
    await sendPremiumEndingReminders(NOW, notYet.store);
    expect(notYet.sends).toEqual([]);
  });

  it("releases the claim when the email fails, so the next run retries", async () => {
    const f = fakeStore([sub()], true);
    const result = await sendPremiumEndingReminders(NOW, f.store);
    expect(result).toEqual({ sent: 0, failed: 1 });
    expect(f.claims.size).toBe(0);
  });
});

describe("what a payment buys", () => {
  it("refuses a shop order and an amount under the price", () => {
    expect(paidTier({ plan: "premium", amountNgn: 4500 })?.id).toBe("premium");
    expect(paidTier({ plan: "premium", amountNgn: 100 })).toBeNull();
    expect(paidTier({ amountNgn: 90_000 })).toBeNull();
  });
});
