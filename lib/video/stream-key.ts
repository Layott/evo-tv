import "server-only";
import crypto from "node:crypto";

/**
 * Stream keys are stored only as an HMAC, so the secret that made those hashes
 * must outlive any rotation of the sign-in secret: changing it would refuse
 * every encoder's key at its next connect. STREAM_KEY_SECRET carries that value
 * on its own; AUTH_SECRET stays the fallback for servers that have not split
 * them yet. Read at call time so a rotation never needs a code change.
 */
function secret(): string {
  return process.env.STREAM_KEY_SECRET || process.env.AUTH_SECRET || "dev_stream_key_secret";
}

export function generateStreamKey(): string {
  const bytes = crypto.randomBytes(16).toString("hex");
  return `sk_live_${bytes}`;
}

export function hashStreamKey(key: string): string {
  return crypto.createHmac("sha256", secret()).update(key).digest("hex");
}

export function compareStreamKey(key: string, hash: string): boolean {
  const expected = hashStreamKey(key);
  if (expected.length !== hash.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(hash));
}
