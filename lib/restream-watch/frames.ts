import "server-only";
import { gte, lt } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import { toGray, toPreview } from "./decode";
import { prepare, warm, type Prepared } from "./phash";

/** The rolling few minutes of our own picture. The only writer of `restream_frames`. */

export const FRAME_KEEP_MS = 12 * 60_000;

export async function addFrame(streamId: string, image: Buffer, now: number = Date.now()): Promise<void> {
  const [gray, preview] = await Promise.all([toGray(image), toPreview(image)]);
  await db.insert(schema.restreamFrames).values({
    id: generateId("frm"),
    streamId,
    capturedAt: new Date(now).toISOString(),
    gray: Buffer.from(gray).toString("base64"),
    preview,
  });
  await pruneFrames(now);
}

export async function pruneFrames(now: number = Date.now()): Promise<void> {
  await db.delete(schema.restreamFrames).where(lt(schema.restreamFrames.capturedAt, new Date(now - FRAME_KEEP_MS).toISOString()));
}

export interface OurFrame {
  preview: string;
  capturedAt: string;
}

export async function recentFrames(now: number = Date.now()): Promise<Array<{ frame: OurFrame; prepared: Prepared }>> {
  const rows = await db
    .select()
    .from(schema.restreamFrames)
    .where(gte(schema.restreamFrames.capturedAt, new Date(now - FRAME_KEEP_MS).toISOString()));
  const out: Array<{ frame: OurFrame; prepared: Prepared }> = [];
  for (const r of rows) {
    const prepared = prepare(new Uint8Array(Buffer.from(r.gray, "base64")));
    warm(prepared);
    out.push({ frame: { preview: r.preview, capturedAt: r.capturedAt }, prepared });
    // This runs inside the API: give other requests a turn between pictures.
    await new Promise((resolve) => setImmediate(resolve));
  }
  return out;
}
