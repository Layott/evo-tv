import { beforeEach, describe, expect, it, vi } from "vitest";

import { PLAN_DEVICES } from "@/lib/plans/model";
import {
  MARK_SPOTS,
  nextMarkDelayMs,
  nextMarkSpot,
  otherScreenHolders,
  SEAT_STALE_MS,
} from "@/lib/playback/model";

/** Screens per account, on the in-process store (Valkey runs the same rule as one script). */

const state = { limit: 1, enabled: true, sessions: [] as string[] };

vi.mock("server-only", () => ({}));
vi.mock("@/lib/sse/bus", () => ({ redisClient: () => undefined }));
vi.mock("@/lib/api/flags", () => ({ isFlagEnabled: async () => state.enabled }));
vi.mock("@/lib/api/entitlements", () => ({ getEntitlements: async () => ({ devices: state.limit }) }));
vi.mock("@/lib/db", () => ({
  schema: { session: {} },
  db: { select: () => ({ from: () => ({ where: async () => state.sessions.map((id) => ({ id })) }) }) },
}));
vi.mock("drizzle-orm", () => ({ inArray: () => ({}) }));

import * as seats from "@/lib/playback/seats";

const owner = (sessionId: string) => ({ userId: "u1", sessionId });
const claim = (sessionId: string, device: string, now: number) => seats.claimSeat(owner(sessionId), device, now);

describe("screens per account", () => {
  beforeEach(() => {
    seats.forgetSeats();
    state.limit = 1;
    state.enabled = true;
    state.sessions = ["s1", "s2", "s3"];
  });

  it("is 1 for Free and Supporter, 2 for Premium, 3 for Premium Plus", () => {
    expect(PLAN_DEVICES).toEqual({ free: 1, supporter: 1, premium: 2, plus: 3 });
  });

  it("counts every tile and party player on one device as one screen", async () => {
    // Multi-stream tiles and a party guest's player use the same device id and sign-in.
    for (const now of [1000, 1100, 1200, 1300]) expect(await claim("s1", "laptop", now)).toEqual({ ok: true });
    expect(await claim("s2", "phone", 1400)).toEqual({ ok: false, limit: 1 });
  });

  it("refuses the screen over the limit and lets the holder keep refreshing", async () => {
    state.limit = 2;
    expect(await claim("s1", "phone", 1000)).toEqual({ ok: true });
    expect(await claim("s2", "laptop", 1000)).toEqual({ ok: true });
    expect(await claim("s3", "tablet", 2000)).toEqual({ ok: false, limit: 2 });
    expect(await claim("s1", "phone", 3000)).toEqual({ ok: true });
  });

  it("frees a screen not refreshed for over a minute, and no sooner", async () => {
    await claim("s1", "phone", 0);
    expect((await claim("s2", "laptop", SEAT_STALE_MS - 1)).ok).toBe(false);
    expect((await claim("s2", "laptop", SEAT_STALE_MS + 1)).ok).toBe(true);
  });

  it("frees a screen as soon as it is released", async () => {
    await claim("s1", "phone", 0);
    await seats.releaseSeat(owner("s1"), "phone");
    expect((await claim("s2", "laptop", 10)).ok).toBe(true);
  });

  it("does not count the screen of a sign-in that has ended", async () => {
    await claim("s1", "phone", 0);
    state.sessions = ["s2"];
    expect((await claim("s2", "laptop", 10)).ok).toBe(true);
  });

  it("answers the media gate without taking a screen", async () => {
    await claim("s1", "phone", 0);
    expect(await seats.seatAllows(owner("s1"), 10)).toBe(true);
    expect(await seats.seatAllows(owner("s2"), 10)).toBe(false);
    await seats.releaseSeat(owner("s1"), "phone");
    expect(await seats.seatAllows(owner("s2"), 20)).toBe(true);
    expect((await claim("s3", "tablet", 30)).ok).toBe(true);
  });

  it("can be switched off by its flag", async () => {
    state.enabled = false;
    await claim("s1", "phone", 0);
    expect((await claim("s2", "laptop", 0)).ok).toBe(true);
  });
});

describe("one browser, one screen", () => {
  it("is freed only when no other player in the browser is still playing", () => {
    expect(otherScreenHolders({ tabA: 1000 }, "tabA", 2000)).toBe(false);
    expect(otherScreenHolders({ tabA: 1000, tabB: 1500 }, "tabA", 2000)).toBe(true);
    expect(otherScreenHolders({ tabB: 0 }, "tabA", SEAT_STALE_MS)).toBe(false);
  });
});

describe("the moving code", () => {
  it("always moves to another spot, inside the picture", () => {
    for (let at = 0; at < MARK_SPOTS.length; at++) {
      for (const r of [0, 0.3, 0.6, 0.999999]) {
        const next = nextMarkSpot(at, r);
        expect(next).not.toBe(at);
        expect(MARK_SPOTS[next]).toBeDefined();
      }
    }
  });

  it("waits 20 to 40 seconds", () => {
    expect(nextMarkDelayMs(0)).toBe(20_000);
    expect(nextMarkDelayMs(0.999999)).toBeLessThanOrEqual(40_000);
  });
});
