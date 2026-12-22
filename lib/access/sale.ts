import "server-only";

import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { recordingIdFromPath } from "@/lib/recordings/service";
import { gateableKey } from "./gate";
import type { ItemRef } from "./service";

/** Why this item cannot be sold, in the admin's words, or null when it can. */
export async function cannotGate(item: ItemRef): Promise<string | null> {
  if (item.type === "stream") {
    const [s] = await db.select().from(schema.streams).where(eq(schema.streams.id, item.id)).limit(1);
    if (!s) return "That stream was not found.";
    if (s.isMainChannel) return "The 24/7 channel cannot be sold.";
    const base = process.env.RTMP_HLS_BASE_URL?.replace(/\/+$/, "");
    const ours = s.hlsPath ? Boolean(base && s.hlsPath.startsWith(`${base}/`)) : s.ingestKind === "rtmp";
    return ours ? null : "Only a stream sent to our own server can be sold: we cannot close somebody else's address.";
  }
  let urls: string[] = [];
  if (item.type === "vod") {
    const [v] = await db.select().from(schema.vods).where(eq(schema.vods.id, item.id)).limit(1);
    if (v?.recordingId) return null;
    urls = v ? [v.hlsPath, v.mp4Path].filter(Boolean) : [];
  } else {
    const [e] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, item.id)).limit(1);
    urls = e?.hlsUrl ? [e.hlsUrl] : [];
  }
  if (urls.some((u) => recordingIdFromPath(u))) return null;
  if (urls.length === 0) return "Add the video before putting a price on it.";
  return urls.every((u) => gateableKey(u))
    ? null
    : "Only an uploaded video file or a replay can be sold: we cannot close an outside link or a playlist.";
}
