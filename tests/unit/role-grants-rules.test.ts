import { describe, expect, it } from "vitest";
import { mayApply, type Proof } from "@/lib/auth/invite-proof";

const PROOFS: Proof[] = ["password", "inbox_code_in_session", "other"];

describe("what counts as proof of an invited address", () => {
  it("never accepts a bare email match from an unverified account without the link", () => {
    for (const proof of PROOFS) {
      for (const hasPassword of [true, false]) {
        expect(mayApply({ foreignSignIn: false, tokenMatches: false, emailVerified: false, hasPassword, proof })).toBe(false);
      }
    }
  });

  it("accepts a verified address on an account with no password (Google)", () => {
    expect(mayApply({ foreignSignIn: false, tokenMatches: false, emailVerified: true, hasPassword: false, proof: "other" })).toBe(true);
  });

  it("does not trust a verified flag on a password somebody else may have set", () => {
    const base = { foreignSignIn: false, tokenMatches: false, emailVerified: true, hasPassword: true };
    expect(mayApply({ ...base, proof: "other" })).toBe(false);
    expect(mayApply({ ...base, proof: "password" })).toBe(false);
    expect(mayApply({ ...base, proof: "inbox_code_in_session" })).toBe(true);
  });

  it("accepts the link from whoever holds the password, not from a side door into it", () => {
    const linked = { foreignSignIn: false, tokenMatches: true, emailVerified: true, hasPassword: true };
    expect(mayApply({ ...linked, proof: "password" })).toBe(true);
    expect(mayApply({ ...linked, proof: "other" })).toBe(false);
    expect(mayApply({ ...linked, emailVerified: false, proof: "other" })).toBe(true);
    expect(mayApply({ ...linked, hasPassword: false, proof: "other" })).toBe(true);
  });

  it("refuses everything while a login for another address is linked", () => {
    for (const proof of PROOFS) {
      for (const hasPassword of [true, false]) {
        expect(
          mayApply({ foreignSignIn: true, tokenMatches: true, emailVerified: true, hasPassword, proof }),
        ).toBe(false);
      }
    }
  });
});
