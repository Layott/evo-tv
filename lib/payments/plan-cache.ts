import "server-only";

import { redisClient } from "@/lib/sse/bus";

/**
 * Plan codes, remembered so a checkout does not list the whole account. Valkey
 * when REDIS_URL is set (shared by every process), otherwise this process.
 * The provider is the record: a lost cache costs one list call.
 */
const local = new Map<string, string>();

export async function cachedPlanCode(key: string): Promise<string | null> {
  const redis = redisClient();
  if (redis) {
    const hit = await redis.get(key).catch(() => null);
    if (hit) return hit;
  }
  return local.get(key) ?? null;
}

export async function rememberPlanCode(key: string, code: string): Promise<void> {
  local.set(key, code);
  await redisClient()?.set(key, code, "EX", 60 * 60 * 24).catch(() => {});
}

export function forgetPlanCodes(): void {
  local.clear();
}
