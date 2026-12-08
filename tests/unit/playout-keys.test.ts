import { describe, expect, it } from "vitest";
import { bearerFrom, generateKey, hashKey, keyHint, parseKey, verifyKey } from "@/lib/playout/key-format";

describe("playout key format", () => {
  it("makes evtv_pk_ keys that parse back to their prefix", () => {
    const { key, prefix, hash } = generateKey();
    expect(key).toMatch(/^evtv_pk_[0-9a-f]{8}_[0-9a-f]{64}$/);
    expect(parseKey(key)).toEqual({ prefix });
    expect(hash).toBe(hashKey(key));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
  it("never repeats", () => {
    const seen = new Set(Array.from({ length: 200 }, () => generateKey().key));
    expect(seen.size).toBe(200);
  });
  it("verifies the right key and refuses every other", () => {
    const a = generateKey();
    const b = generateKey();
    expect(verifyKey(a.key, a.hash)).toBe(true);
    expect(verifyKey(b.key, a.hash)).toBe(false);
    expect(verifyKey(a.key, "")).toBe(false);
    expect(verifyKey(a.key, "zz")).toBe(false);
    expect(verifyKey(a.key, a.hash.slice(0, 10))).toBe(false);
  });
  it("rejects malformed keys", () => {
    for (const bad of ["", "evtv_pk_", "evtv_pk_abcd_xyz", "sk_live_123", `evtv_pk_${"g".repeat(8)}_${"a".repeat(64)}`]) {
      expect(parseKey(bad)).toBeNull();
    }
  });
  it("reads a bearer header", () => {
    expect(bearerFrom("Bearer abc")).toBe("abc");
    expect(bearerFrom("bearer abc")).toBe("abc");
    expect(bearerFrom("Basic abc")).toBeNull();
    expect(bearerFrom("Bearer ")).toBeNull();
    expect(bearerFrom(null)).toBeNull();
  });
  it("shows a hint that is not the key", () => {
    const { key, prefix } = generateKey();
    expect(keyHint(prefix)).not.toContain(key.slice(-20));
  });
});
