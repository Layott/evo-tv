import "server-only";
import sharp from "sharp";

import { H, W, type Gray } from "./phash";

/** Rows or columns at the edge that are black all the way across: letterbox and pillarbox bars. */
const BAR_LEVEL = 24;

function barFree(data: Buffer, width: number, height: number) {
  const dark = (line: (i: number) => number, length: number) => {
    let max = 0;
    for (let i = 0; i < length; i++) max = Math.max(max, line(i));
    return max < BAR_LEVEL;
  };
  const row = (y: number) => dark((x) => data[y * width + x]!, width);
  const col = (x: number) => dark((y) => data[y * width + x]!, height);
  let top = 0;
  let bottom = height - 1;
  let left = 0;
  let right = width - 1;
  while (top < height / 4 && row(top)) top++;
  while (bottom > (height * 3) / 4 && row(bottom)) bottom--;
  while (left < width / 4 && col(left)) left++;
  while (right > (width * 3) / 4 && col(right)) right--;
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** A JPEG, PNG or WebP as the grayscale pixels the matcher reads, with black bars cut off. */
export async function toGray(image: Buffer): Promise<Gray> {
  const { data, info } = await sharp(image, { limitInputPixels: 20_000_000 })
    .resize({ width: 640, height: 640, fit: "inside", withoutEnlargement: true })
    .grayscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const box = barFree(data, info.width, info.height);
  const out = await sharp(data, { raw: { width: info.width, height: info.height, channels: 1 } })
    .extract(box)
    .resize(W, H, { fit: "fill" })
    .grayscale()
    .raw()
    .toBuffer();
  return new Uint8Array(out);
}

/** A small JPEG copy for the admin screen, as a data address. */
export async function toPreview(image: Buffer): Promise<string> {
  const out = await sharp(image, { limitInputPixels: 20_000_000 })
    .resize({ width: 320, withoutEnlargement: true })
    .jpeg({ quality: 65 })
    .toBuffer();
  return `data:image/jpeg;base64,${out.toString("base64")}`;
}
