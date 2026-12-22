/**
 * Keeping a guest's player with the host's. Pure, so the maths is tested without a browser.
 *
 * A state says where the host was at the moment the server wrote the frame. The receiver adds its own elapsed time
 * since it arrived, so the two machines never compare clocks.
 */
export interface SyncState {
  playing: boolean;
  positionSec: number;
  /** Rises with every host update. */
  seq: number;
}

/** A guest further than this from the host is moved. */
export const DRIFT_LIMIT_SEC = 2;
/** The host reports at least this often while playing. */
export const HOST_TICK_MS = 5_000;
/** With no word for this long the host is taken to have stopped. */
export const MAX_EXTRAPOLATE_SEC = 30;

/** Nothing heard from a playing host for too long. */
export const hostQuiet = (elapsedMs: number) => elapsedMs > MAX_EXTRAPOLATE_SEC * 1000;

/** A later frame replaces an earlier one; a frame that arrives late is dropped. */
export function newerState(current: SyncState | null, next: SyncState): SyncState {
  return current && next.seq <= current.seq ? current : next;
}

/** Where the host is now, `elapsedMs` after the state arrived. */
export function expectedPosition(state: SyncState, elapsedMs: number): number {
  if (!state.playing) return state.positionSec;
  return state.positionSec + Math.min(Math.max(0, elapsedMs) / 1000, MAX_EXTRAPOLATE_SEC);
}

export interface PlayerNow {
  positionSec: number;
  paused: boolean;
  /** 0 or NaN until the player knows. */
  durationSec: number;
}

export interface Correction {
  seekTo?: number;
  play?: boolean;
  pause?: boolean;
}

/** What to do to a following guest's player. Empty means leave it alone. */
export function correction(state: SyncState, elapsedMs: number, player: PlayerNow): Correction {
  let target = expectedPosition(state, elapsedMs);
  // A host who has gone quiet has stopped: playing on would only seek the guest back, over and over.
  const playing = state.playing && !hostQuiet(elapsedMs);
  const atEnd = player.durationSec > 0 && target >= player.durationSec - 0.5;
  if (atEnd) target = player.durationSec;
  const out: Correction = {};
  if (Math.abs(player.positionSec - target) > DRIFT_LIMIT_SEC) out.seekTo = target;
  if (playing && player.paused && !atEnd) out.play = true;
  if (!playing && !player.paused) out.pause = true;
  return out;
}
