import "server-only";

import { mintPlaybackTicket } from "@/lib/video/playback-ticket";

/**
 * The URL a player should be given for a live stream.
 *
 * Not the origin manifest any more. That one advertises every rung nginx
 * knows about, so handing it out is handing out 1080p to anybody who asks,
 * and it advertises rungs that are not publishing, which strands a player on
 * a black screen. Both are answered by serving the master ourselves.
 *
 * The ticket rides in the URL because the app's native player takes a bare
 * `{ uri }` and cannot attach a bearer token to the manifest request. It says
 * one thing, "this URL may see HD", and expires in ten minutes.
 *
 * Anything that is not one of our own ladder manifests is passed through
 * untouched: a Cloudflare Stream URL, a manually pasted manifest, an empty
 * string for a viewer who may not watch at all.
 */
export function playbackUrlFor(
  streamId: string,
  hlsPath: string | null | undefined,
  hd: boolean,
): string {
  if (!hlsPath) return "";

  // Only our own nginx output goes through the gate. `RTMP_HLS_BASE_URL` is
  // what `on-publish` wrote the path against, so it is the honest test.
  const base = process.env.RTMP_HLS_BASE_URL?.replace(/\/+$/, "");
  if (!base || !hlsPath.startsWith(base)) return hlsPath;

  /*
   * Absolute, because the app's native player cannot resolve a relative URL.
   *
   * Production has no `NEXT_PUBLIC_APP_URL`; what it does have is
   * `BETTER_AUTH_URL`, which is the API origin both clients already talk to.
   * An empty answer still works for the website, which resolves it against
   * its own origin, so this degrades rather than breaks.
   */
  const ticket = mintPlaybackTicket(hd);
  return `${apiOrigin()}/api/hls/${encodeURIComponent(streamId)}/master.m3u8?k=${ticket}`;
}

/**
 * The origin players are handed, without a trailing slash, or "" when none is configured.
 *
 * Production has no `NEXT_PUBLIC_APP_URL`; what it does have is `BETTER_AUTH_URL`, which is the API origin both
 * clients already talk to. An empty answer still works for the website, which resolves a path against its own
 * origin, so this degrades rather than breaks.
 */
export function apiOrigin(): string {
  return (process.env.NEXT_PUBLIC_APP_URL ?? process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
}

/**
 * A replay's playback URL (owner, 22 December 2026).
 *
 * A replay VOD stores the site path of its master (`/api/replays/<id>/master.m3u8`). The player gets it absolute,
 * because the app's native player cannot resolve a path, and with the HD ticket, because the master drops 720p and
 * 1080p for viewers without HD exactly as the live master does. Any other stored URL (an uploaded video on the CDN)
 * is returned untouched.
 */
export function vodPlaybackUrlFor(hlsPath: string, hd: boolean): string {
  if (!/^\/api\/replays\/[^/]+\/master\.m3u8$/.test(hlsPath)) return hlsPath;
  return `${apiOrigin()}${hlsPath}?k=${mintPlaybackTicket(hd)}`;
}

/** Live rewind: the open recording's master, with the same ticket rule. */
export function dvrPlaybackUrlFor(recordingId: string, hd: boolean): string {
  return `${apiOrigin()}/api/replays/${encodeURIComponent(recordingId)}/master.m3u8?k=${mintPlaybackTicket(hd)}`;
}
