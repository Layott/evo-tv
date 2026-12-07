import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Two secrets, two jobs.
 *
 * RESTREAM_SECRET   the relay and the transcoder present it as a bearer token
 *                   to read the plan and report status (same pattern as
 *                   PLAYOUT_SECRET).
 * LADDER_PUBLISH_KEY  what the transcoder presents to nginx-rtmp when it
 *                   publishes a rung back into `live`. nginx calls on_publish,
 *                   which accepts it only for a stream that is on air with the
 *                   server ladder switched on.
 *
 * Both are compared as SHA-256 digests with timingSafeEqual, so neither the
 * length nor the first differing byte leaks.
 */
function same(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function isAgentRequest(authHeader: string | null, secret: string | undefined = process.env.RESTREAM_SECRET): boolean {
  if (!secret || secret.length < 16) return false;
  const m = /^Bearer (.+)$/.exec(authHeader ?? "");
  return !!m && same(m[1], secret);
}

export function isLadderPublishKey(candidate: string | null | undefined, expected: string | undefined = process.env.LADDER_PUBLISH_KEY): boolean {
  if (!expected || expected.length < 16 || !candidate) return false;
  return same(candidate, expected);
}
