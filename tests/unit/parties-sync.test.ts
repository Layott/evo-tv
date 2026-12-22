import { describe, expect, it } from "vitest";

import {
  correction,
  DRIFT_LIMIT_SEC,
  expectedPosition,
  MAX_EXTRAPOLATE_SEC,
  newerState,
  type SyncState,
} from "@/lib/parties/sync";

const playing: SyncState = { playing: true, positionSec: 100, seq: 3 };
const paused: SyncState = { playing: false, positionSec: 100, seq: 4 };
const at = (positionSec: number, isPaused = false) => ({ positionSec, paused: isPaused, durationSec: 3600 });

describe("sync event ordering", () => {
  it("takes a later frame and drops one that arrives late", () => {
    expect(newerState(playing, paused)).toBe(paused);
    expect(newerState(paused, playing)).toBe(paused);
    expect(newerState(paused, { ...playing, seq: paused.seq })).toBe(paused);
    expect(newerState(null, playing)).toBe(playing);
  });
});

describe("drift correction", () => {
  it("moves the host's position on with time only while playing", () => {
    expect(expectedPosition(playing, 4000)).toBe(104);
    expect(expectedPosition(paused, 4000)).toBe(100);
  });

  it("stops guessing when the host has gone quiet", () => {
    expect(expectedPosition(playing, 10 * 60_000)).toBe(100 + MAX_EXTRAPOLATE_SEC);
  });

  it("leaves a guest within the limit alone", () => {
    expect(correction(playing, 0, at(100 + DRIFT_LIMIT_SEC))).toEqual({});
    expect(correction(playing, 0, at(100 - DRIFT_LIMIT_SEC))).toEqual({});
  });

  it("moves a guest who is more than 2 seconds out, either way", () => {
    expect(correction(playing, 0, at(97.9))).toEqual({ seekTo: 100 });
    expect(correction(playing, 5000, at(108))).toEqual({ seekTo: 105 });
  });

  it("starts and stops a guest with the host", () => {
    expect(correction(playing, 0, at(100, true))).toEqual({ play: true });
    expect(correction(paused, 0, at(100))).toEqual({ pause: true });
    expect(correction(paused, 0, at(40, true))).toEqual({ seekTo: 100 });
  });

  it("does not restart a video that has finished", () => {
    const end = { positionSec: 3600, paused: true, durationSec: 3600 };
    expect(correction({ playing: true, positionSec: 3599.8, seq: 1 }, 3000, end)).toEqual({});
  });
});

describe("a host who has gone quiet", () => {
  const state = { playing: true, positionSec: 100, seq: 1 };

  it("stops the guest instead of seeking them back again and again", () => {
    const after = (MAX_EXTRAPOLATE_SEC + 10) * 1000;
    const c = correction(state, after, { positionSec: 140, paused: false, durationSec: 600 });
    expect(c.pause).toBe(true);
    expect(c.play).toBeUndefined();
    expect(correction(state, after, { positionSec: 130, paused: true, durationSec: 600 })).toEqual({});
  });
});
