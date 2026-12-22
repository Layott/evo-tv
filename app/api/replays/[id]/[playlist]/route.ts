import type { NextRequest } from "next/server";

import { storage } from "@/lib/storage";
import { HLS_VARIANT_SUFFIXES, RUNGS, type RungSuffix } from "@/lib/video/rungs";
import { buildMediaPlaylist } from "@/lib/recordings/playlist";
import { playableRecording, rungSegmentsFor } from "@/lib/recordings/service";
import { notFound, playlistResponse, refused } from "@/lib/recordings/http";
import { replayAccess } from "@/lib/recordings/access";
import { segmentUrl } from "@/lib/access/gate";

/**
 * GET /api/replays/<recordingId>/<rung>.m3u8
 *
 * One rung's media playlist: EVENT while the broadcast runs (live rewind), VOD with ENDLIST once it is over.
 * Segments are the files the recorder copied to storage, served from the CDN, never through this app. Same check as
 * the master (`replayAccess`), and 720p and 1080p need HD, so typing a rung's name gets nothing.
 */
export const dynamic = "force-dynamic";

/** Finished playlists never change; built once per process. Bounded so a crawl of old replays cannot grow it. */
const finished = new Map<string, string>();
const FINISHED_MAX = 300;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; playlist: string }> }) {
  const { id, playlist } = await params;
  const m = /^(_[a-z]+)\.m3u8$/.exec(playlist);
  const rung = m?.[1];
  if (!rung || !(HLS_VARIANT_SUFFIXES as readonly string[]).includes(rung)) return notFound();

  const rec = await playableRecording(id);
  if (!rec) return notFound();
  const access = await replayAccess(rec, req.nextUrl.searchParams.get("k"), req.nextUrl.searchParams.get("t"));
  if (!access.ok) return refused(access);
  if (!access.hd && RUNGS.some((r) => r.suffix === rung && r.premiumOnly)) {
    return refused({ status: 403, code: "PREMIUM_REQUIRED" });
  }
  const done = rec.status === "ready";

  // A recording stored closed hands out our own addresses, different for every viewer, so nothing is cached.
  const token = access.segmentToken;
  const key = `${rec.id}${rung}`;
  if (done && !token) {
    const hit = finished.get(key);
    if (hit) return playlistResponse(hit, true);
  }

  const rows = await rungSegmentsFor(rec.id, rung as RungSuffix);
  if (rows.length === 0) return notFound();
  const body = buildMediaPlaylist(
    rows.map((r) => ({ ...r, url: token ? segmentUrl(token, r.storageKey) : storage.url(r.storageKey) })),
    done,
  );
  if (done && !token) {
    if (finished.size >= FINISHED_MAX) finished.delete(finished.keys().next().value as string);
    finished.set(key, body);
  }
  return playlistResponse(body, done && !token);
}
