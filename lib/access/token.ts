import "server-only";
import crypto from "node:crypto";

import { redisClient } from "@/lib/sse/bus";

/**
 * The pass a player carries for any video, in the address itself: the app's native player sends no header and no
 * cookie with a playlist or segment request.
 *
 * It names one resource and the session it was made for. The gate checks the signature, then that the session still
 * exists and may still play (lib/access/check.ts), so signing out, a second device or an expired plan or purchase
 * ends it.
 *
 * Minted in ten minute buckets like the live HD ticket, so a polling client is handed the same address and its
 * player does not reload. Past its expiry it keeps working only while it is in unbroken use, so a video that is
 * playing renews itself and never stalls, and a copied link that nobody is playing goes dead. A player that was
 * paused past that asks GET /api/playback/renew for a new one.
 */
const SECRET = process.env.AUTH_SECRET ?? "dev_stream_key_secret";
const KEY = crypto.createHmac("sha256", SECRET).update("evotv-media-token").digest();

const BUCKET_MS = 10 * 60_000;
export const MEDIA_TOKEN_TTL_MS = 45 * 60_000;
const IN_USE_MS = 2 * 60_000;

export type ResourceKind = "stream" | "vod" | "episode" | "replay" | "clip";

export interface MediaClaims {
  kind: ResourceKind;
  id: string;
  userId: string;
  /** The session it was made for, or "internal" for the server's own fetches. */
  sessionId: string;
  hd: boolean;
}

const sign = (payload: string) => crypto.createHmac("sha256", KEY).update(payload).digest("base64url");

export function mintMediaToken(claims: MediaClaims, now: number = Date.now()): string {
  const exp = Math.floor(now / BUCKET_MS) * BUCKET_MS + MEDIA_TOKEN_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify([claims.kind, claims.id, claims.userId, claims.sessionId, claims.hd ? 1 : 0, exp]),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

const local = new Map<string, number>();
const seenKey = (token: string) => `media:seen:${crypto.createHash("sha256").update(token).digest("hex").slice(0, 32)}`;

async function inUse(token: string, now: number): Promise<boolean> {
  const redis = redisClient();
  if (redis) {
    const hit = await redis.exists(seenKey(token)).catch(() => undefined);
    if (hit !== undefined) return hit === 1;
  }
  return (local.get(seenKey(token)) ?? 0) > now;
}

async function touch(token: string, now: number): Promise<void> {
  const redis = redisClient();
  if (redis) {
    const ok = await redis.set(seenKey(token), "1", "PX", IN_USE_MS).catch(() => undefined);
    if (ok !== undefined) return;
  }
  if (local.size > 20_000) for (const [k, until] of local) if (until <= now) local.delete(k);
  local.set(seenKey(token), now + IN_USE_MS);
}

/** What a genuine token says, expired or not. For renewal, never for playing. */
export function decodeMediaToken(raw: string | null | undefined): (MediaClaims & { exp: number }) | null {
  if (!raw) return null;
  const [payload, signature, extra] = raw.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const expected = sign(payload);
  if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
    return null;
  }
  const [kind, id, userId, sessionId, hd, exp] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as [
    ResourceKind,
    string,
    string,
    string,
    number,
    number,
  ];
  return { kind, id, userId, sessionId, hd: hd === 1, exp };
}

/** The claims of a token that is genuine and still good, or null. */
export async function readMediaToken(raw: string | null | undefined, now: number = Date.now()): Promise<MediaClaims | null> {
  const decoded = decodeMediaToken(raw);
  if (!decoded) return null;
  const { exp, ...claims } = decoded;
  if (now >= exp && !(await inUse(raw!, now))) return null;
  await touch(raw!, now);
  return claims;
}

/** For tests. */
export function forgetMediaUse(): void {
  local.clear();
}
