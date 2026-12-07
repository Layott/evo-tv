import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret, resolveKey, SecretBoxKeyError } from "@/lib/crypto/secret-box";

const KEY = randomBytes(32);

describe("secret box", () => {
  it("round trips, including empty and non-ascii values", () => {
    for (const v of ["live_123_abcdEFGH", "", "pässwörd-日本"]) {
      expect(decryptSecret(encryptSecret(v, KEY), KEY)).toBe(v);
    }
  });

  it("never stores the plain value and uses a fresh nonce each time", () => {
    const a = encryptSecret("live_secret_value", KEY);
    const b = encryptSecret("live_secret_value", KEY);
    expect(a).not.toContain("live_secret_value");
    expect(a).not.toBe(b);
    expect(a.startsWith("v1:")).toBe(true);
  });

  it("refuses a different key, a flipped bit and an unknown format", () => {
    const enc = encryptSecret("abc12345", KEY);
    expect(() => decryptSecret(enc, randomBytes(32))).toThrow();
    const parts = enc.split(":");
    const ct = Buffer.from(parts[3], "base64url");
    ct[0] ^= 1;
    parts[3] = ct.toString("base64url");
    expect(() => decryptSecret(parts.join(":"), KEY)).toThrow();
    expect(() => decryptSecret("plain", KEY)).toThrow();
    expect(() => decryptSecret("v2:a:b:c", KEY)).toThrow();
  });

  it("reads the key as 64 hex, 32 byte base64 or a passphrase, and refuses a missing one", () => {
    const raw = randomBytes(32);
    expect(resolveKey(raw.toString("hex")).equals(raw)).toBe(true);
    expect(resolveKey(raw.toString("base64")).equals(raw)).toBe(true);
    expect(resolveKey("a long enough passphrase").length).toBe(32);
    expect(() => resolveKey(undefined)).toThrow(SecretBoxKeyError);
    expect(() => resolveKey("short")).toThrow(SecretBoxKeyError);
  });
});
