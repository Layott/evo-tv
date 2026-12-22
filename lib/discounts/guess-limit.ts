import "server-only";
import { hitShared } from "@/lib/http/rate-limit";
import { requestOrigin } from "@/lib/api/audit-diff";

/** Every request that names a code counts, so codes cannot be found by trying (R59). */
export const CODE_TRIES_PER_USER = 20;
export const CODE_TRIES_PER_IP = 60;
export const CODE_WINDOW_MS = 10 * 60_000;

export const RATE_LIMITED_MESSAGE = "Too many code attempts. Wait a few minutes and try again.";

/** Seconds to wait, or null when the request may go ahead. */
export async function codeTryBlocked(userId: string, headers: Headers): Promise<number | null> {
  const byUser = await hitShared(`discounts:tries:user:${userId}`, CODE_TRIES_PER_USER, CODE_WINDOW_MS);
  if (!byUser.ok) return byUser.retryAfterSec;
  const { ip } = requestOrigin(headers);
  if (!ip) return null;
  const byIp = await hitShared(`discounts:tries:ip:${ip}`, CODE_TRIES_PER_IP, CODE_WINDOW_MS);
  return byIp.ok ? null : byIp.retryAfterSec;
}
