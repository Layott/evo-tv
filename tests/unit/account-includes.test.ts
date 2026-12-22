import { describe, expect, it } from "vitest";

import { accountIncludes } from "@/lib/plans/model";

describe("accountIncludes", () => {
  it("hides what the account already carries and offers what it does not", () => {
    expect(accountIncludes("plus", "premium")).toBe(true);
    expect(accountIncludes("premium", "premium")).toBe(true);
    expect(accountIncludes("premium", "plus")).toBe(false);
    expect(accountIncludes("free", "supporter")).toBe(false);
  });
});
