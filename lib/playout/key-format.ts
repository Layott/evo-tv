import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * The shape of a playout key, decided once and free of the database so it can be
 * tested alone.
 *
 *   evtv_pk_<prefix 8 hex>_<secret 64 hex>
 *
 * The prefix is public: it is stored in clear and used to find the row. The
 * secret half carries 256 bits of randomness, so a plain SHA-256 of the whole
 * key is a sound thing to store (there is nothing to brute force).
 */
export const KEY_HEAD = "evtv_pk_";
const KEY_RE = /^evtv_pk_([0-9a-f]{8})_([0-9a-f]{64})$/;

export const SCOPES = ["schedule", "now-airing", "library", "sync"] as const;
export type PlayoutScope = (typeof SCOPES)[number];

export function isScope(v: unknown): v is PlayoutScope {
  return typeof v === "string" && (SCOPES as readonly string[]).includes(v);
}

export function generateKey(): { key: string; prefix: string; hash: string } {
  const prefix = randomBytes(4).toString("hex");
  const key = `${KEY_HEAD}${prefix}_${randomBytes(32).toString("hex")}`;
  return { key, prefix, hash: hashKey(key) };
}

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** The prefix of a well-formed key, or null for anything else. */
export function parseKey(key: string): { prefix: string } | null {
  const m = KEY_RE.exec(key);
  return m ? { prefix: m[1] } : null;
}

/** Constant-time comparison of a presented key against a stored hash. */
export function verifyKey(key: string, storedHash: string): boolean {
  const a = Buffer.from(hashKey(key), "hex");
  let b: Buffer;
  try {
    b = Buffer.from(storedHash, "hex");
  } catch {
    return false;
  }
  return a.length === b.length && timingSafeEqual(a, b);
}

/** What the admin list shows in place of the key: enough to recognise it. */
export function keyHint(prefix: string): string {
  return `${KEY_HEAD}${prefix}_...`;
}

export function bearerFrom(header: string | null): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(header ?? "");
  return m ? m[1] : null;
}
