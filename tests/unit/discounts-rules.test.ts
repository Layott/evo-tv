import { describe, expect, it } from "vitest";
import { amountOff, normalizeCode, refusalFor, type CodeTerms } from "@/lib/discounts/rules";
import { createDiscountBody, termsProblem } from "@/lib/discounts/schema";

const now = new Date("2026-12-22T12:00:00Z");
const open: CodeTerms = {
  active: true,
  startsAt: null,
  endsAt: null,
  minOrderNgn: null,
  maxUses: null,
  maxUsesPerUser: null,
};
const none = { total: 0, mine: 0, minePending: 0 };
const why = (t: Partial<CodeTerms>, uses = none, subtotal = 10_000) =>
  refusalFor({ ...open, ...t }, uses, subtotal, now);

describe("discount rules", () => {
  it("works out percent and naira amounts from the items", () => {
    expect(amountOff("percent", 10, 12_345)).toBe(1_235);
    expect(amountOff("fixed", 2_000, 12_000)).toBe(2_000);
  });

  it("never takes the items below the smallest charge", () => {
    expect(amountOff("fixed", 50_000, 3_000)).toBe(2_900);
    expect(amountOff("fixed", 500, 50)).toBe(0);
  });

  it("refuses with the reason", () => {
    expect(why({})).toBeNull();
    expect(why({ active: false })).toBe("CODE_PAUSED");
    expect(why({ startsAt: new Date("2026-12-23T00:00:00Z") })).toBe("CODE_NOT_STARTED");
    expect(why({ endsAt: now })).toBe("CODE_EXPIRED");
    expect(why({ minOrderNgn: 10_001 })).toBe("CODE_MIN_ORDER");
    expect(why({ maxUses: 2 }, { total: 2, mine: 0, minePending: 0 })).toBe("CODE_USED_UP");
    expect(why({ maxUsesPerUser: 1 }, { total: 1, mine: 1, minePending: 0 })).toBe("CODE_ALREADY_USED");
    expect(why({ maxUsesPerUser: 1 }, { total: 1, mine: 1, minePending: 1 })).toBe("CODE_PENDING");
  });

  it("stores codes in capitals and checks the terms", () => {
    expect(normalizeCode("  save-10 ")).toBe("SAVE-10");
    expect(createDiscountBody.parse({ code: "save10", kind: "percent", value: 10 }).code).toBe("SAVE10");
    expect(createDiscountBody.safeParse({ code: "a b", kind: "percent", value: 10 }).success).toBe(false);
    expect(termsProblem({ kind: "percent", value: 100, startsAt: null, endsAt: null })).not.toBeNull();
    expect(termsProblem({ kind: "fixed", value: 100, startsAt: now, endsAt: now })).not.toBeNull();
  });
});
