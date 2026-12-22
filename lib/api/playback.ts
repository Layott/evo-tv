import "server-only";

import { eq, inArray } from "drizzle-orm";

import type { Clip, Episode, Show, Stream, Vod } from "@/lib/types";
import { db, schema } from "@/lib/db";
import { episodeAccess } from "@/lib/api/episode-access";
import { isReleased } from "@/lib/api/release";
import { getCurrentUser } from "@/lib/auth/guards";
import { getEntitlements, NO_ENTITLEMENTS } from "@/lib/api/entitlements";
import { playbackUrlFor, vodPlaybackUrlFor } from "@/lib/video/playback-url";
import { hasMinRole } from "@/lib/auth/roles";

/**
 * The mark every strip function leaves on what it has decided about.
 *
 * Type only, nothing exists at runtime. `scripts/media-url-coverage.mjs` asks the TypeScript checker whether
 * anything a public route answers with carries a media URL field without this mark, and fails the build if so.
 */
export type Gated<T> = T & { readonly __playbackGated?: true };

/**
 * Watching requires an account, so the playback URL is not public.
 *
 * Enforced on every endpoint that returns a stream, not just the one the player
 * happens to call. A gate in the UI is a suggestion: the manifest URL was in
 * the JSON, so anyone could read it out of the network tab and open it
 * directly, and the sign-in wall would have been decoration.
 *
 * Everything else stays public deliberately. Title, thumbnail, streamer and
 * live state are what a shared link needs to render a preview and what a search
 * engine needs to index the page, and none of it is the broadcast itself.
 */
export function stripPlayback<T extends Pick<Stream, "id" | "hlsUrl">>(
  stream: T,
  viewer: PlaybackViewer | boolean,
): Gated<T & { requiresAuth?: true }> {
  // Call sites used to pass a bare `signedIn`. Both still work, because the
  // only thing that changes for a caller with no viewer to hand over is that
  // the URL comes back without an HD ticket, which is the safe answer.
  const resolved: PlaybackViewer =
    typeof viewer === "boolean"
      ? { signedIn: viewer, premium: false, hd: false, earlyAccess: false, admin: false }
      : viewer;

  if (!resolved.signedIn) {
    return {
      ...stream,
      hlsUrl: "",
      // Explicit, so a client can tell "no video source configured yet" apart
      // from "you are not allowed to see it" and say the right thing.
      requiresAuth: true as const,
    };
  }

  /*
   * The playback URL is ours, not nginx's.
   *
   * nginx advertises every rung it knows about and cannot tell who is asking,
   * so handing its master out is handing out 1080p to anybody who signs up for
   * free. The route this points at serves the same manifest with the premium
   * rungs removed for viewers who have not paid for them.
   */
  return { ...stream, hlsUrl: playbackUrlFor(stream.id, stream.hlsUrl, resolved.hd) };
}

export function stripPlaybackAll<T extends Pick<Stream, "id" | "hlsUrl">>(
  streams: T[],
  viewer: PlaybackViewer | boolean,
): Array<Gated<T & { requiresAuth?: true }>> {
  return streams.map((s) => stripPlayback(s, viewer));
}

/* ------------------------------------------------------------------ */
/* Recorded video                                                     */
/* ------------------------------------------------------------------ */

/**
 * What this caller is allowed to watch. Resolved once per request.
 *
 * Reading the subscription costs a query, so a route that returns a list of
 * fifty VODs resolves this once and passes it down rather than asking per row.
 */
export interface PlaybackViewer {
  signedIn: boolean;
  /** Entitled to premium content, by subscription or by being staff. */
  premium: boolean;
  /** Entitled to the 720p and 1080p rungs. A cost question, not an access one. */
  hd: boolean;
  /** Sees an episode that has aired and is not yet released to everyone. */
  earlyAccess: boolean;
  /** Staff. Audience numbers are theirs and nobody else's. */
  admin: boolean;
}

export async function resolveViewer(): Promise<PlaybackViewer> {
  const user = await getCurrentUser();
  if (!user) return { signedIn: false, premium: false, hd: false, earlyAccess: false, admin: false };
  const entitlements = await getEntitlements(user.id, user.role).catch(
    () => NO_ENTITLEMENTS,
  );
  return {
    signedIn: true,
    premium: entitlements.premiumContent,
    hd: entitlements.hdPlayback,
    earlyAccess: entitlements.earlyAccess,
    admin: hasMinRole((user as { role?: string }).role, "admin"),
  };
}

/**
 * Withhold a recorded video's playback URLs from anyone not entitled to them.
 *
 * The premium wall on a VOD was a modal in the browser and nothing else. Both
 * `hlsUrl` and `mp4Url` were in the JSON of every public endpoint that returned
 * a VOD, so the entire paywall could be walked around by opening devtools,
 * copying the URL out of the network tab and pasting it into a new tab. The
 * subscription was, in effect, a suggestion not to look.
 *
 * Two gates, because they answer different questions.
 *
 * **Signed out gets nothing**, free or premium. Watching requires an account,
 * which is the same rule live streams already follow (owner's decision,
 * 2026-08-18). The catalogue is still browsable signed out and a shared link
 * still opens to a real page; what it does not do is play without an account.
 *
 * **Signed in but not a subscriber gets nothing for premium rows.** The free
 * catalogue plays as normal.
 *
 * Everything else stays public on purpose: title, thumbnail, duration and
 * chapters are what a shared link needs to render a preview and what a search
 * engine needs to index, and none of it is the video. View count is not among
 * them any more, see lib/api/counts.ts.
 *
 * `maxHeight` in the entitlements endpoint is a data-saving cap on the quality
 * ladder and was never a security boundary. This is the boundary.
 */
export function stripVodPlayback<
  T extends Pick<Vod, "hlsUrl" | "mp4Url" | "isPremium"> & {
    publishAt?: string | null;
  },
>(
  vod: T,
  viewer: PlaybackViewer,
): Gated<T & {
  requiresAuth?: true;
  requiresPremium?: true;
  comingSoon?: true;
}> {
  /*
   * Not out yet beats every other answer, including premium.
   *
   * The lists already exclude it, so reaching this means somebody has the
   * detail URL: a link shared early, or a guess. They get the page and the
   * date, and no manifest. Telling them to subscribe for something that does
   * not exist yet would be worse than useless.
   */
  if (vod.publishAt && new Date(vod.publishAt).getTime() > Date.now()) {
    return { ...vod, hlsUrl: "", mp4Url: "", comingSoon: true as const };
  }
  if (!viewer.signedIn) {
    return { ...vod, hlsUrl: "", mp4Url: "", requiresAuth: true as const };
  }
  if (vod.isPremium && !viewer.premium) {
    return { ...vod, hlsUrl: "", mp4Url: "", requiresPremium: true as const };
  }
  // A replay's master is ours and drops HD rungs per viewer, so it is handed out absolute and ticketed.
  return { ...vod, hlsUrl: vodPlaybackUrlFor(vod.hlsUrl, viewer) };
}

export function stripVodPlaybackAll<
  T extends Pick<Vod, "hlsUrl" | "mp4Url" | "isPremium">,
>(
  vods: T[],
  viewer: PlaybackViewer,
): Array<Gated<T & { requiresAuth?: true; requiresPremium?: true }>> {
  return vods.map((v) => stripVodPlayback(v, viewer));
}

/* ------------------------------------------------------------------ */
/* Episodes                                                           */
/* ------------------------------------------------------------------ */

export type EpisodeLock = {
  requiresAuth?: true;
  requiresPremium?: true;
  comingSoon?: true;
  /** When it opens to everyone, for an episode in its early access window. */
  availableAt?: string;
};

/**
 * The episode's video, or nothing and the reason. Signed out gets nothing, the same as a VOD; who else may watch is
 * `episodeAccess`. The episode page, the season list and continue watching all ask here.
 */
export function stripEpisodePlayback<T extends Episode>(
  episode: T,
  show: Pick<Show, "isPremium">,
  viewer: PlaybackViewer,
): Gated<T & EpisodeLock> {
  const access = episodeAccess(episode, show, {
    premiumContent: viewer.premium,
    earlyAccess: viewer.earlyAccess,
  });
  const opens = access.availableAt ? { availableAt: access.availableAt } : {};
  if (access.reason === "unaired") return { ...episode, hlsUrl: "", comingSoon: true as const, ...opens };
  if (!viewer.signedIn) return { ...episode, hlsUrl: "", requiresAuth: true as const, ...opens };
  if (!access.canWatch) return { ...episode, hlsUrl: "", requiresPremium: true as const, ...opens };
  return { ...episode, hlsUrl: vodPlaybackUrlFor(episode.hlsUrl, viewer) };
}

/* ------------------------------------------------------------------ */
/* Clips                                                              */
/* ------------------------------------------------------------------ */

type ClipLock = "comingSoon" | "paid";

/**
 * What stands between this viewer and each clip, judged by what it was cut from: not out yet (nobody), or paid for
 * or in its early access window (not this viewer). A clip missing from the answer plays.
 */
async function clipLocks(ids: string[], viewer: PlaybackViewer): Promise<Map<string, ClipLock>> {
  const locks = new Map<string, ClipLock>();
  if (ids.length === 0) return locks;
  const rows = await db
    .select({
      id: schema.clips.id,
      episodeId: schema.clips.episodeId,
      vod: schema.vods.isPremium,
      vodPublishAt: schema.vods.publishAt,
      episode: schema.episodes.isPremium,
      premiereAt: schema.episodes.premiereAt,
      releasedAt: schema.episodes.releasedAt,
      show: schema.shows.isPremium,
      stream: schema.streams.isPremium,
    })
    .from(schema.clips)
    .leftJoin(schema.vods, eq(schema.vods.id, schema.clips.vodId))
    .leftJoin(schema.episodes, eq(schema.episodes.id, schema.clips.episodeId))
    .leftJoin(schema.shows, eq(schema.shows.id, schema.clips.showId))
    .leftJoin(schema.streams, eq(schema.streams.id, schema.clips.streamId))
    .where(inArray(schema.clips.id, ids));
  for (const r of rows) {
    // The same question the episode itself is asked.
    const episode = r.episodeId
      ? episodeAccess(
          { premiereAt: r.premiereAt!, releasedAt: r.releasedAt!, isPremium: r.episode! },
          { isPremium: r.show! },
          { premiumContent: viewer.premium, earlyAccess: viewer.earlyAccess },
        )
      : null;
    const paidSource = r.vod || r.stream || (!r.episodeId && r.show);
    if (!isReleased(r.vodPublishAt) || episode?.reason === "unaired") locks.set(r.id, "comingSoon");
    else if ((episode && !episode.canWatch) || (paidSource && !viewer.premium)) locks.set(r.id, "paid");
  }
  return locks;
}

/**
 * A clip is a free highlight and plays for anybody, unless what it was cut from is paid for or not out yet: then the
 * file goes only to somebody who may watch the source.
 */
export async function stripClipPlaybackAll<T extends Pick<Clip, "id" | "mp4Url">>(
  clips: T[],
  viewer: PlaybackViewer,
): Promise<Array<Gated<T & { requiresAuth?: true; requiresPremium?: true; comingSoon?: true }>>> {
  const locks = await clipLocks(clips.map((c) => c.id), viewer);
  return clips.map((c) => {
    const lock = locks.get(c.id);
    if (!lock) return { ...c };
    if (lock === "comingSoon") return { ...c, mp4Url: "", comingSoon: true as const };
    return viewer.signedIn
      ? { ...c, mp4Url: "", requiresPremium: true as const }
      : { ...c, mp4Url: "", requiresAuth: true as const };
  });
}
