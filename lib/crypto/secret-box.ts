import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Secrets at rest (owner rule R63).
 *
 * AES-256-GCM with a fresh 96 bit nonce per value. The stored form is
 * `v1:<iv>:<tag>:<ciphertext>` in base64url, so the version can move on without
 * a guess and a flipped bit fails the tag check instead of decrypting to junk.
 *
 * The key comes from `SECRET_BOX_KEY`: 32 bytes as base64 or 64 hex characters.
 * Any other string is stretched with SHA-256 so a short passphrase still works,
 * but a real deployment should set 32 random bytes
 * (`openssl rand -base64 32`). Losing the key loses every secret encrypted with
 * it, which is the point: restream keys are re-pasted from the platforms.
 *
 * Pure of `server-only` on purpose so the unit test can run it.
 */
const VERSION = "v1";

export class SecretBoxKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SecretBoxKeyError";
  }
}

export function resolveKey(raw: string | undefined = process.env.SECRET_BOX_KEY): Buffer {
  if (!raw || raw.trim().length < 16) {
    throw new SecretBoxKeyError(
      "SECRET_BOX_KEY is not set (or shorter than 16 characters). Generate one with: openssl rand -base64 32",
    );
  }
  const v = raw.trim();
  if (/^[0-9a-f]{64}$/i.test(v)) return Buffer.from(v, "hex");
  if (/^[A-Za-z0-9+/_-]{43}={0,1}$/.test(v)) {
    const b = Buffer.from(v.replace(/-/g, "+").replace(/_/g, "/"), "base64");
    if (b.length === 32) return b;
  }
  return createHash("sha256").update(v, "utf8").digest();
}

export function encryptSecret(plain: string, key: Buffer = resolveKey()): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(":");
}

export function decryptSecret(stored: string, key: Buffer = resolveKey()): string {
  const [version, iv, tag, ct] = stored.split(":");
  if (version !== VERSION || !iv || !tag || ct === undefined) {
    throw new Error("Unrecognised secret format");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}
