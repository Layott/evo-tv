import { RUNGS, type RungSuffix } from "@/lib/video/rungs";

/**
 * HLS playlists for a recording, built from its segment rows. Pure: no database, no storage, so every rule here is
 * proven by unit tests (tests/recordings-playlist.test.ts, tests/recordings-master.test.ts).
 */

export interface PlaylistSegment {
  seq: number;
  durationMs: number;
  discontinuity: boolean;
  programDateTime: string | null;
  /** Where the player fetches it. Absolute for Spaces, a site path for local storage. */
  url: string;
}

/**
 * One rung's media playlist.
 *
 * While the broadcast runs it is an EVENT playlist: segments are only ever appended, so a player can seek anywhere
 * from the first segment to the newest, which is what live rewind is. Once the recording is finished it is a VOD
 * playlist with ENDLIST, which tells the player the length is final.
 */
export function buildMediaPlaylist(segments: readonly PlaylistSegment[], finished: boolean): string {
  const ordered = [...segments].sort((a, b) => a.seq - b.seq);
  // EXTINF rounded to the nearest integer must not exceed the target duration (RFC 8216 4.3.3.1). Ceil of the
  // longest is always safe; never below 1, which a playlist of short or no segments would otherwise produce.
  const longest = ordered.reduce((m, s) => Math.max(m, s.durationMs), 0);
  const target = Math.max(1, Math.ceil(longest / 1000));

  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    `#EXT-X-TARGETDURATION:${target}`,
    "#EXT-X-MEDIA-SEQUENCE:0",
    `#EXT-X-PLAYLIST-TYPE:${finished ? "VOD" : "EVENT"}`,
  ];
  ordered.forEach((s, i) => {
    // A break before the very first segment means nothing to a player and some reject it.
    if (s.discontinuity && i > 0) lines.push("#EXT-X-DISCONTINUITY");
    if (s.programDateTime) lines.push(`#EXT-X-PROGRAM-DATE-TIME:${s.programDateTime}`);
    lines.push(`#EXTINF:${(s.durationMs / 1000).toFixed(3)},`, s.url);
  });
  if (finished) lines.push("#EXT-X-ENDLIST");
  return lines.join("\n") + "\n";
}

export interface RungStats {
  rung: string;
  segments: number;
  durationMs: number;
  bytes: number;
  /** Highest bitrate of any one segment, bits per second. */
  peakBps: number;
}

/**
 * A rung joins the master only when it covers most of the recording. A rung that started late or stopped early
 * would otherwise be offered for a stretch where it has nothing, and a player that switches to it mid-replay lands
 * on the wrong moment or stalls.
 */
export const RUNG_COVERAGE_MIN = 0.9;

/**
 * The master playlist for a recording, listing every rung with enough of the broadcast in it, cheapest first.
 *
 * BANDWIDTH is the measured peak of the real segments, not the encoder target: a rung that costs more than it
 * claims makes a phone pick it on the strength of the promise and then stall (the lesson written at the top of
 * deploy/nginx-rtmp.conf). AVERAGE-BANDWIDTH is the real mean. The premium rungs are still listed here; the route
 * removes them for viewers without HD through the same `filterMaster` the live master goes through.
 */
export function buildReplayMaster(
  stats: readonly RungStats[],
  rungUrl: (rung: RungSuffix) => string,
): { playlist: string; rungs: RungSuffix[] } {
  const longest = stats.reduce((m, s) => Math.max(m, s.durationMs), 0);
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3"];
  const rungs: RungSuffix[] = [];
  for (const spec of RUNGS) {
    const s = stats.find((x) => x.rung === spec.suffix);
    if (!s || s.segments === 0 || s.durationMs <= 0) continue;
    if (longest > 0 && s.durationMs < longest * RUNG_COVERAGE_MIN) continue;
    const average = Math.round((s.bytes * 8 * 1000) / s.durationMs);
    const peak = Math.max(s.peakBps, average);
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${peak},AVERAGE-BANDWIDTH=${average},RESOLUTION=${spec.resolution}`,
      rungUrl(spec.suffix),
    );
    rungs.push(spec.suffix);
  }
  return { playlist: lines.join("\n") + "\n", rungs };
}
