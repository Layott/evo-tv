import "server-only";
import { redisClient } from "@/lib/sse/bus";
import { hit } from "@/lib/playout/rate-limit";

export type RateResult = { ok: true } | { ok: false; retryAfterSec: number };

/** A fixed window shared by every container through Valkey, or counted in this process without it (R59). */
export async function hitShared(key: string, limit: number, windowMs: number): Promise<RateResult> {
  const redis = redisClient();
  if (redis) {
    try {
      // One transaction, so a counter can never be left without an expiry and lock somebody out for good.
      const replies = await redis.multi().set(key, 0, "PX", windowMs, "NX").incr(key).exec();
      const [error, value] = replies?.[1] ?? [new Error("no reply")];
      if (error) throw error;
      if (Number(value) <= limit) return { ok: true };
      const ttl = await redis.pttl(key);
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil(ttl / 1000)) };
    } catch {
      // A broker that is down must not open the limit: count in this process instead.
    }
  }
  return hit(key, limit, windowMs);
}
