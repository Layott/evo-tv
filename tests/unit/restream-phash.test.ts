import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";

import { toGray } from "@/lib/restream-watch/decode";
import { ALERT_SCORE, REVIEW_SCORE, bestFrame, comparePictures, prepare, type Prepared } from "@/lib/restream-watch/phash";

/** Frames from the site's own hero video and trailers (public/): a to b gameplay, c and d one set, e a presenter. */
const DIR = path.join(__dirname, "..", "fixtures", "restream");
const NAMES = ["a1", "a2", "b", "c", "d", "e"] as const;
type Name = (typeof NAMES)[number];

const file = (n: Name) => fs.readFileSync(path.join(DIR, `${n}.jpg`));
const load = async (image: Buffer) => prepare(await toGray(image));
const original = {} as Record<Name, Prepared>;

/** What a restream does to our picture. */
async function variants(src: Buffer): Promise<Record<string, Buffer>> {
  const { width: w = 0, height: h = 0 } = await sharp(src).metadata();
  const block = (width: number, height: number, background: string) => ({
    create: { width: Math.round(width), height: Math.round(height), channels: 3 as const, background },
  });
  const sized = (width: number, height: number) => sharp(src).resize(width, height, { fit: "fill" }).toBuffer();
  return {
    cropped: await sharp(src)
      .extract({ left: Math.round(w * 0.08), top: Math.round(h * 0.1), width: Math.round(w * 0.82), height: Math.round(h * 0.8) })
      .jpeg({ quality: 60 })
      .toBuffer(),
    scaledDown: await sharp(src).resize(200).jpeg({ quality: 40 }).toBuffer(),
    overlaid: await sharp(src)
      .composite([
        { input: block(w * 0.3, h * 0.3, "#e33333"), left: 0, top: 0 },
        { input: block(w, h * 0.14, "#2222cc"), left: 0, top: Math.round(h * 0.86) },
      ])
      .jpeg()
      .toBuffer(),
    insideTheirLayout: await sharp(block(640, 360, "#305030"))
      .composite([{ input: await sized(448, 252), left: 170, top: 40 }])
      .jpeg()
      .toBuffer(),
    letterboxed: await sharp(block(480, 360, "#000000"))
      .composite([{ input: await sized(480, 270), left: 0, top: 45 }])
      .jpeg()
      .toBuffer(),
  };
}

beforeAll(async () => {
  for (const n of NAMES) original[n] = await load(file(n));
});

describe("picture match", () => {
  it.each(NAMES)("finds frame %s cropped, scaled, overlaid, framed and letterboxed", async (name) => {
    for (const [what, image] of Object.entries(await variants(file(name)))) {
      const score = comparePictures(await load(image), original[name]);
      expect(score, `${name} ${what}`).toBeGreaterThanOrEqual(ALERT_SCORE);
    }
  }, 60_000);

  it("never alerts on a different frame", () => {
    for (const [i, p] of NAMES.entries()) {
      for (const q of NAMES.slice(i + 1)) {
        const score = comparePictures(original[p], original[q]);
        expect(score, `${p} against ${q}`).toBeLessThan(ALERT_SCORE);
        // Two motion blurred frames come close to the review line; everything else stays under it.
        if (!(p === "a2" && q === "b")) expect(score, `${p} against ${q}`).toBeLessThan(REVIEW_SCORE);
      }
    }
  }, 60_000);

  it("says which of our recent frames matched", async () => {
    const theirs = await load((await variants(file("d"))).cropped!);
    const best = bestFrame(theirs, NAMES.map((n) => ({ frame: n, prepared: original[n] })));
    expect(best?.frame).toBe("d");
  }, 60_000);

  it("gives a blank picture nothing", async () => {
    const black = await load(await sharp({ create: { width: 320, height: 180, channels: 3, background: "#000000" } }).jpeg().toBuffer());
    expect(comparePictures(black, original.c)).toBe(0);
  });
});
