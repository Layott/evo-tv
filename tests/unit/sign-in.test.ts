import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/auth/safe-next";
import { signInErrorMessage } from "@/lib/auth/sign-in-errors";

describe("safeNext", () => {
  it("keeps a path on this site", () => {
    expect(safeNext("/settings?tab=billing")).toBe("/settings?tab=billing");
    expect(safeNext("/")).toBe("/");
  });

  it("drops anything that could leave it", () => {
    for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "/\t/evil.example", "home"]) {
      expect(safeNext(bad)).toBeNull();
    }
  });
});

describe("signInErrorMessage", () => {
  it("has a sentence for a code, for a bare 429 and for the unknown", () => {
    expect(signInErrorMessage({ code: "INVALID_EMAIL_OR_PASSWORD" })).toMatch(/do not match/);
    expect(signInErrorMessage({ status: 429 })).toMatch(/Too many tries/);
    expect(signInErrorMessage({ code: "SOMETHING_NEW" })).toMatch(/did not work/);
  });
});
