import "server-only";
import crypto from "node:crypto";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";

/**
 * The short code drawn over the picture, so a recording of the screen says which account played it.
 *
 * Made from the account and the sign-in session with a server key, so it names nothing by itself: no email, no user
 * id. Each code is written down when it is first shown, because sessions end and the code must still resolve later.
 */
function codeKey(): Buffer {
  let secret = process.env.AUTH_SECRET;
  if (!secret) {
    // The repository is public, so a fallback value would let anybody compute codes.
    if (process.env.NODE_ENV === "production") throw new Error("AUTH_SECRET is not set: no viewer code");
    secret = "dev_stream_key_secret";
  }
  return crypto.createHmac("sha256", secret).update("evotv-viewer-code").digest();
}

/** Crockford's alphabet: no I, L, O or U, so a code read off a blurry recording is not ambiguous. */
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export function viewerCode(userId: string, sessionId: string): string {
  const bytes = crypto.createHmac("sha256", codeKey()).update(`${userId}\n${sessionId}`).digest();
  let bits = bytes.readUIntBE(0, 5);
  let out = "";
  for (let i = 0; i < 8; i++) {
    out = ALPHABET[bits % 32] + out;
    bits = Math.floor(bits / 32);
  }
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/** What somebody typed, as a stored code, or null when it cannot be one. */
export function normaliseViewerCode(typed: string): string | null {
  const s = typed.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (s.length !== 8 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** A playing viewer asks every few seconds; the row only needs to move every so often. */
const TOUCH_MS = 10 * 60_000;
const written = new Map<string, number>();

export async function rememberViewerCode(userId: string, sessionId: string, now: number = Date.now()): Promise<string> {
  const code = viewerCode(userId, sessionId);
  if (now - (written.get(code) ?? 0) < TOUCH_MS) return code;
  const iso = new Date(now).toISOString();
  await db
    .insert(schema.viewerCodes)
    .values({ code, userId, sessionId, firstSeenAt: iso, lastSeenAt: iso })
    .onConflictDoUpdate({ target: schema.viewerCodes.code, set: { lastSeenAt: iso } });
  if (written.size > 20_000) written.clear();
  written.set(code, now);
  return code;
}

export async function findViewerCode(code: string) {
  const [row] = await db
    .select({
      code: schema.viewerCodes.code,
      userId: schema.viewerCodes.userId,
      sessionId: schema.viewerCodes.sessionId,
      firstSeenAt: schema.viewerCodes.firstSeenAt,
      lastSeenAt: schema.viewerCodes.lastSeenAt,
      name: schema.user.name,
      handle: schema.user.handle,
      email: schema.user.email,
    })
    .from(schema.viewerCodes)
    .innerJoin(schema.user, eq(schema.user.id, schema.viewerCodes.userId))
    .where(eq(schema.viewerCodes.code, code))
    .limit(1);
  return row ?? null;
}
