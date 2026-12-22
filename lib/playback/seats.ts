import "server-only";
import { inArray } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { redisClient } from "@/lib/sse/bus";
import { getEntitlements } from "@/lib/api/entitlements";
import { isFlagEnabled } from "@/lib/api/flags";
import { SEAT_STALE_MS } from "./model";

/**
 * Who is playing right now: one record per signed-in device, kept alive by the player while it plays.
 *
 * Kept in Valkey so every API container sees the same screens, with an in-process fallback for one process. A broker
 * that fails lets the viewer watch: a paying viewer is never turned away by our own outage.
 *
 * A screen belongs to a sign-in session, so when a newer sign-in ends an older one (`lib/auth/one-device`) the old
 * screen is dropped at once instead of blocking the new device until it goes stale.
 */

export const SCREEN_LIMIT_FLAG = "screen_limit";

const local = new Map<string, Map<string, number>>();
const keyFor = (userId: string) => `playback:${userId}`;
const sessionOf = (seat: string) => seat.split(":")[0]!;

/** Drop stale screens, then take or refresh this one if there is room. One script so two players cannot both win. */
const CLAIM = `
redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", ARGV[1])
if not redis.call("ZSCORE", KEYS[1], ARGV[3]) and redis.call("ZCARD", KEYS[1]) >= tonumber(ARGV[4]) then
  return 0
end
redis.call("ZADD", KEYS[1], ARGV[2], ARGV[3])
redis.call("PEXPIRE", KEYS[1], ARGV[5])
return 1`;

function localScreens(userId: string, now: number): Map<string, number> {
  const screens = local.get(userId) ?? new Map<string, number>();
  for (const [seat, at] of screens) if (at <= now - SEAT_STALE_MS) screens.delete(seat);
  local.set(userId, screens);
  return screens;
}

async function take(userId: string, seat: string, limit: number, now: number): Promise<boolean> {
  const redis = redisClient();
  if (redis) {
    try {
      const ok = await redis.eval(CLAIM, 1, keyFor(userId), now - SEAT_STALE_MS, now, seat, limit, SEAT_STALE_MS);
      return ok === 1;
    } catch {
      return true;
    }
  }
  const screens = localScreens(userId, now);
  if (!screens.has(seat) && screens.size >= limit) return false;
  screens.set(seat, now);
  return true;
}

async function held(userId: string, now: number): Promise<string[]> {
  const redis = redisClient();
  if (redis) return redis.zrangebyscore(keyFor(userId), `(${now - SEAT_STALE_MS}`, "+inf").catch(() => []);
  return [...localScreens(userId, now).keys()];
}

async function drop(userId: string, seats: string[]): Promise<void> {
  if (seats.length === 0) return;
  const redis = redisClient();
  if (redis) {
    await redis.zrem(keyFor(userId), ...seats).catch(() => 0);
    return;
  }
  for (const seat of seats) local.get(userId)?.delete(seat);
}

/** Free the screens of sign-ins that no longer exist. */
async function dropEnded(userId: string, now: number): Promise<number> {
  const seats = await held(userId, now);
  if (seats.length === 0) return 0;
  const alive = new Set(
    (
      await db
        .select({ id: schema.session.id })
        .from(schema.session)
        .where(inArray(schema.session.id, seats.map(sessionOf)))
    ).map((s) => s.id),
  );
  const ended = seats.filter((seat) => !alive.has(sessionOf(seat)));
  await drop(userId, ended);
  return ended.length;
}

export interface SeatOwner {
  userId: string;
  role?: string | null;
  sessionId: string;
}

async function limitFor(owner: SeatOwner): Promise<number> {
  return (await getEntitlements(owner.userId, owner.role)).devices;
}

export async function claimSeat(
  owner: SeatOwner,
  deviceId: string,
  now: number = Date.now(),
): Promise<{ ok: true } | { ok: false; limit: number }> {
  if (!(await isFlagEnabled(SCREEN_LIMIT_FLAG, true))) return { ok: true };
  const limit = await limitFor(owner);
  const seat = `${owner.sessionId}:${deviceId}`;
  if (await take(owner.userId, seat, limit, now)) return { ok: true };
  if ((await dropEnded(owner.userId, now)) > 0 && (await take(owner.userId, seat, limit, now))) return { ok: true };
  return { ok: false, limit };
}

export async function releaseSeat(owner: SeatOwner, deviceId: string): Promise<void> {
  await drop(owner.userId, [`${owner.sessionId}:${deviceId}`]);
}

/**
 * Whether a request made for this sign-in may be served: it already holds a screen, or one is free. Takes nothing.
 * For the signed media address gate, which knows the account and the session but not the device.
 */
export async function seatAllows(owner: SeatOwner, now: number = Date.now()): Promise<boolean> {
  if (!(await isFlagEnabled(SCREEN_LIMIT_FLAG, true))) return true;
  const seats = await held(owner.userId, now);
  if (seats.some((seat) => sessionOf(seat) === owner.sessionId)) return true;
  return seats.length < (await limitFor(owner));
}

/** Frees every screen of an account, when its sign-ins are ended. */
export async function releaseAllSeats(userId: string): Promise<void> {
  const redis = redisClient();
  if (redis) await redis.del(keyFor(userId)).catch(() => 0);
  else local.delete(userId);
}

/** For tests. */
export function forgetSeats(): void {
  local.clear();
}
