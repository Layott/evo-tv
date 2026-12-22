import "server-only";

import { redisClient } from "@/lib/sse/bus";

/**
 * One open automatic-renewal checkout per member. Two open payment pages paid
 * at about the same moment would leave two subscriptions charging one person.
 * Valkey when REDIS_URL is set (shared by every process), otherwise this
 * process. It expires by itself: a closed payment page is not remembered for long.
 */
export const PENDING_CHECKOUT_SECONDS = 10 * 60;

const local = new Map<string, number>();
const key = (userId: string) => `checkout:pending:${userId}`;

/** True only for the caller that opened it. */
export async function claimCheckout(userId: string, now = Date.now()): Promise<boolean> {
  const redis = redisClient();
  if (redis) {
    const hit = await redis
      .set(key(userId), "1", "EX", PENDING_CHECKOUT_SECONDS, "NX")
      .catch(() => undefined);
    if (hit !== undefined) return hit === "OK";
  }
  if ((local.get(userId) ?? 0) > now) return false;
  local.set(userId, now + PENDING_CHECKOUT_SECONDS * 1000);
  return true;
}

/** True while a checkout is open whose payment has not landed. */
export async function checkoutPending(userId: string, now = Date.now()): Promise<boolean> {
  const hit = await redisClient()?.exists(key(userId)).catch(() => undefined);
  if (hit !== undefined) return hit === 1;
  return (local.get(userId) ?? 0) > now;
}

export async function releaseCheckout(userId: string): Promise<void> {
  local.delete(userId);
  await redisClient()?.del(key(userId)).catch(() => {});
}
