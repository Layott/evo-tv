/**
 * A small fixed-window limiter for the playout API.
 *
 * In memory on purpose: the site runs on one droplet, a restart only forgives
 * a few requests, and the limit exists to stop a runaway loop or a guessing
 * run rather than to meter anything. Callers get back how long to wait.
 */
const buckets = new Map<string, { windowStart: number; count: number }>();

export function hit(
  name: string,
  limit: number,
  windowMs: number,
  now: number = Date.now(),
): { ok: true } | { ok: false; retryAfterSec: number } {
  const b = buckets.get(name);
  if (!b || now - b.windowStart >= windowMs) {
    buckets.set(name, { windowStart: now, count: 1 });
    if (buckets.size > 5000) sweep(now, windowMs);
    return { ok: true };
  }
  b.count += 1;
  if (b.count > limit) {
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((b.windowStart + windowMs - now) / 1000)) };
  }
  return { ok: true };
}

function sweep(now: number, windowMs: number) {
  for (const [k, v] of buckets) if (now - v.windowStart >= windowMs) buckets.delete(k);
}

export function resetLimits() {
  buckets.clear();
}

/** Limits, named once. */
export const LIMITS = {
  perKeyPerMin: 60,
  perIpPerMin: 120,
  failedAuthPerIpPerMin: 20,
  windowMs: 60_000,
} as const;
