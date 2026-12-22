import "server-only";
import { redisClient } from "@/lib/sse/bus";
import { hit } from "@/lib/playout/rate-limit";

/** 5 review writes (post, edit, delete) per person per 10 minutes (R59). */
export const REVIEW_WRITE_LIMIT = 5;
export const REVIEW_WINDOW_MS = 10 * 60_000;

export async function hitReviewWrite(
  userId: string,
): Promise<{ ok: true } | { ok: false; retryAfterSec: number }> {
  const key = `reviews:writes:${userId}`;
  const redis = redisClient();
  if (redis) {
    try {
      // One transaction, so a counter can never be left without an expiry and lock somebody out for good.
      const replies = await redis
        .multi()
        .set(key, 0, "PX", REVIEW_WINDOW_MS, "NX")
        .incr(key)
        .exec();
      const [error, value] = replies?.[1] ?? [new Error("no reply")];
      if (error) throw error;
      const n = Number(value);
      if (n <= REVIEW_WRITE_LIMIT) return { ok: true };
      const ttl = await redis.pttl(key);
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil(ttl / 1000)) };
    } catch {
      // A broker that is down must not open the limit: count in this process instead.
    }
  }
  return hit(key, REVIEW_WRITE_LIMIT, REVIEW_WINDOW_MS);
}
