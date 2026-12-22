/**
 * Does their picture show our picture?
 *
 * A difference hash per tile, compared over many windows of both pictures, so a copy that is cropped, scaled, put
 * inside somebody's own layout or covered in places with their overlays still scores high. The worst third of the
 * tiles is thrown away (that is where an overlay sits) and flat tiles count for nothing (black bars match anything).
 *
 * Pure: takes grayscale pixels. Decoding a JPEG is `decode.ts`.
 */

export const W = 256;
export const H = 144;

/** Grayscale pixels of one picture, always `W` by `H`. */
export type Gray = Uint8Array;

const TILES_X = 4;
const TILES_Y = 3;
/** Each tile is 9 by 8 cells, giving 64 bits of left-to-right differences. */
const CELLS_X = 9;
const CELLS_Y = 8;
/** A tile whose cells differ by less than this has nothing to compare. */
const FLAT_SPREAD = 10;
/** A window needs this many tiles with something in them before its score means anything. */
const MIN_TILES = 6;

/** Window as fractions of the picture. */
export interface Window {
  x: number;
  y: number;
  w: number;
  h: number;
}

const FULL: Window = { x: 0, y: 0, w: 1, h: 1 };

type Integral = Float64Array;

function integralOf(gray: Gray): Integral {
  const s = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += gray[y * W + x]!;
      s[(y + 1) * (W + 1) + x + 1] = s[y * (W + 1) + x + 1]! + row;
    }
  }
  return s;
}

function mean(s: Integral, x0: number, y0: number, x1: number, y1: number): number {
  const a = Math.round(x0);
  const b = Math.round(y0);
  const c = Math.max(a + 1, Math.round(x1));
  const d = Math.max(b + 1, Math.round(y1));
  return (s[d * (W + 1) + c]! - s[b * (W + 1) + c]! - s[d * (W + 1) + a]! + s[b * (W + 1) + a]!) / ((c - a) * (d - b));
}

/** One 64-bit hash (two halves) per tile; `present` marks the tiles that are not flat. */
interface Signature {
  hash: Uint32Array;
  present: number;
}

function signature(s: Integral, win: Window): Signature {
  const tw = (win.w * W) / TILES_X;
  const th = (win.h * H) / TILES_Y;
  const cw = tw / CELLS_X;
  const ch = th / CELLS_Y;
  const cells = new Float64Array(CELLS_X * CELLS_Y);
  const out: Signature = { hash: new Uint32Array(TILES_X * TILES_Y * 2), present: 0 };
  for (let ty = 0; ty < TILES_Y; ty++) {
    for (let tx = 0; tx < TILES_X; tx++) {
      const left = win.x * W + tx * tw;
      const top = win.y * H + ty * th;
      let min = 255;
      let max = 0;
      for (let y = 0; y < CELLS_Y; y++) {
        for (let x = 0; x < CELLS_X; x++) {
          const v = mean(s, left + x * cw, top + y * ch, left + (x + 1) * cw, top + (y + 1) * ch);
          cells[y * CELLS_X + x] = v;
          if (v < min) min = v;
          if (v > max) max = v;
        }
      }
      if (max - min < FLAT_SPREAD) continue;
      let lo = 0;
      let hi = 0;
      let bit = 0;
      for (let y = 0; y < CELLS_Y; y++) {
        for (let x = 0; x < CELLS_X - 1; x++, bit++) {
          if (cells[y * CELLS_X + x]! > cells[y * CELLS_X + x + 1]!) {
            if (bit < 32) lo |= 1 << bit;
            else hi |= 1 << (bit - 32);
          }
        }
      }
      const tile = ty * TILES_X + tx;
      out.hash[tile * 2] = lo >>> 0;
      out.hash[tile * 2 + 1] = hi >>> 0;
      out.present |= 1 << tile;
    }
  }
  return out;
}

function bits(v: number): number {
  let n = v - ((v >>> 1) & 0x55555555);
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** 0 to 1: the average agreement of the best two thirds of the tiles both pictures have something in. */
function similarity(a: Signature, b: Signature): number {
  const agreements: number[] = [];
  const both = a.present & b.present;
  for (let i = 0; i < TILES_X * TILES_Y; i++) {
    if (!(both & (1 << i))) continue;
    agreements.push(1 - (bits(a.hash[i * 2]! ^ b.hash[i * 2]!) + bits(a.hash[i * 2 + 1]! ^ b.hash[i * 2 + 1]!)) / 64);
  }
  if (agreements.length < MIN_TILES) return 0;
  agreements.sort((x, y) => y - x);
  const keep = Math.max(MIN_TILES, Math.ceil((agreements.length * 2) / 3));
  let sum = 0;
  for (let i = 0; i < keep; i++) sum += agreements[i]!;
  return sum / keep;
}

/** Windows at several sizes, spread evenly over the picture. */
function coarseWindows(): Window[] {
  const out: Window[] = [];
  for (const scale of [1, 0.9, 0.8, 0.7, 0.6, 0.5]) {
    const steps = scale === 1 ? 1 : 9;
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        const room = 1 - scale;
        out.push({ x: steps === 1 ? 0 : (room * i) / 8, y: steps === 1 ? 0 : (room * j) / 8, w: scale, h: scale });
      }
    }
  }
  return out;
}

const COARSE = coarseWindows();
/** How many of the best coarse windows are then nudged into place. */
const REFINE = 8;
/** Only this many frames, the ones closest at first look, are searched closely. */
const CLOSE_FRAMES = 3;

function fits(w: Window): boolean {
  return w.w > 0.4 && w.h > 0.4 && w.x >= -0.001 && w.y >= -0.001 && w.x + w.w <= 1.001 && w.y + w.h <= 1.001;
}

interface Scored {
  win: Window;
  score: number;
}

/** The coarse windows of `other` that look most like `whole`, best first. */
function coarse(whole: Signature, other: Prepared): Scored[] {
  const windows = warm(other);
  return COARSE.map((win, i) => ({ win, score: similarity(whole, windows[i]!) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, REFINE);
}

/** Nudge each of those windows into place and keep the best score. */
function refine(whole: Signature, other: Integral, starts: Scored[]): number {
  let best = starts[0]?.score ?? 0;
  for (const start of starts) {
    let current = start;
    for (const step of [0.04, 0.02, 0.01, 0.005]) {
      let moved = true;
      while (moved) {
        moved = false;
        for (const [dx, dy, dw, dh] of [
          [step, 0, 0, 0],
          [-step, 0, 0, 0],
          [0, step, 0, 0],
          [0, -step, 0, 0],
          [0, 0, step, step],
          [0, 0, -step, -step],
          [0, 0, step, 0],
          [0, 0, -step, 0],
          [0, 0, 0, step],
          [0, 0, 0, -step],
        ] as const) {
          const win = { x: current.win.x + dx, y: current.win.y + dy, w: current.win.w + dw, h: current.win.h + dh };
          if (!fits(win)) continue;
          const score = similarity(whole, signature(other, win));
          if (score > current.score) {
            current = { win, score };
            moved = true;
          }
        }
      }
    }
    best = Math.max(best, current.score);
  }
  return best;
}

export interface Prepared {
  integral: Integral;
  whole: Signature;
  /** Every coarse window of this picture, worked out on first use and kept: one frame meets many candidates. */
  windows?: Signature[];
}

export function prepare(gray: Gray): Prepared {
  if (gray.length !== W * H) throw new Error(`Expected ${W}x${H} grayscale pixels`);
  const integral = integralOf(gray);
  return { integral, whole: signature(integral, FULL) };
}

/** Does the slow part of preparing a picture, so a caller can spread many pictures over many turns. */
export function warm(picture: Prepared): Signature[] {
  return (picture.windows ??= COARSE.map((win) => signature(picture.integral, win)));
}

/** First look, both ways round: their picture inside ours, and ours inside theirs. */
function firstLook(theirs: Prepared, ours: Prepared) {
  const inOurs = coarse(theirs.whole, ours);
  const inTheirs = coarse(ours.whole, theirs);
  return { inOurs, inTheirs, score: Math.max(inOurs[0]?.score ?? 0, inTheirs[0]?.score ?? 0) };
}

function closeLook(theirs: Prepared, ours: Prepared, look: ReturnType<typeof firstLook>): number {
  return Math.max(refine(theirs.whole, ours.integral, look.inOurs), refine(ours.whole, theirs.integral, look.inTheirs));
}

/** How alike two pictures are, 0 to 1, looking for either one inside the other. */
export function comparePictures(theirs: Prepared, ours: Prepared): number {
  return closeLook(theirs, ours, firstLook(theirs, ours));
}

/** The best score against any of our recent frames, and which one. */
export function bestFrame<T>(theirs: Prepared, frames: ReadonlyArray<{ frame: T; prepared: Prepared }>): { score: number; frame: T } | null {
  const looked = frames
    .map((f) => ({ ...f, look: firstLook(theirs, f.prepared) }))
    .sort((a, b) => b.look.score - a.look.score)
    .slice(0, CLOSE_FRAMES);
  let best: { score: number; frame: T } | null = null;
  for (const { frame, prepared, look } of looked) {
    const score = closeLook(theirs, prepared, look);
    if (!best || score > best.score) best = { score, frame };
  }
  return best;
}

/** Scores at or above this are very likely our picture: admins are alerted. */
export const ALERT_SCORE = 0.82;
/** Scores at or above this are listed for a person to look at. */
export const REVIEW_SCORE = 0.75;
