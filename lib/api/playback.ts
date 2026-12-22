import "server-only";

import { eq, inArray } from "drizzle-orm";

import type { Clip, Episode, Show, Stream, Vod } from "@/lib/types";
import { db, schema } from "@/lib/db";
import { episodeAccess } from "@/lib/api/episode-access";
import { isReleased } from "@/lib/api/release";
import { getCurrentUser, getSession } from "@/lib/auth/guards";
import { decide, itemKey, vodTarget, type Decision, type PaidBook } from "@/lib/access/rules";
import { loadPaidBook } from "@/lib/access/service";
import { gatedVideoUrl, liveMasterUrl, type Holder } from "@/lib/access/gate";
import { getEntitlements, NO_ENTITLEMENTS } from "@/lib/api/entitlements";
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
export function stripPlayback<T extends Pick<Stream, "id" | "hlsUrl"> & { isPremium?: boolean }>(
  stream: T,
  viewer: PlaybackViewer,
): Gated<T & SaleMarks & { requiresAuth?: true; requiresPremium?: true }> {
  const sale = decide(viewer.book, { type: "stream", id: stream.id });

  if (!viewer.signedIn) {
    return {
      ...stream,
      hlsUrl: "",
      // Explicit, so a client can tell "no video source configured yet" apart
      // from "you are not allowed to see it" and say the right thing.
      requiresAuth: true as const,
      ...marks(sale),
    };
  }

  // Sold on its own: a plan does not open it unless the admin said so.
  if (!sale.paid && stream.isPremium && !viewer.premium) {
    return { ...stream, hlsUrl: "", requiresPremium: true as const };
  }

  /*
   * The playback URL is ours, never nginx's: the edge refuses nginx's own address. Ours carries a token bound to
   * this session, and the master it points at drops the premium rungs for viewers who have not paid for them.
   * An address that is not our ingest (a pasted manifest) cannot be closed and is passed on as it is.
   */
  const base = process.env.RTMP_HLS_BASE_URL?.replace(/\/+$/, "");
  const ours = Boolean(base && stream.hlsUrl?.startsWith(`${base}/`));
  if (sale.paid) {
    const open = sale.allowed && ours && viewer.holder;
    return { ...stream, hlsUrl: open ? liveMasterUrl(stream.id, viewer.holder!) : "", ...marks(sale) };
  }
  if (!ours) return { ...stream };
  return { ...stream, hlsUrl: viewer.holder ? liveMasterUrl(stream.id, viewer.holder) : "" };
}

export function stripPlaybackAll<T extends Pick<Stream, "id" | "hlsUrl"> & { isPremium?: boolean }>(
  streams: T[],
  viewer: PlaybackViewer,
): Array<Gated<T & SaleMarks & { requiresAuth?: true; requiresPremium?: true }>> {
  return streams.map((s) => stripPlayback(s, viewer));
}

/** The live address this viewer may play, or null when their sign-in, plan or purchase does not open it. */
export function liveAddress(
  stream: Pick<Stream, "id" | "hlsUrl"> & { isPremium?: boolean },
  viewer: PlaybackViewer,
): Gated<{ hlsUrl: string }> | null {
  const { hlsUrl, requiresAuth, requiresPremium, requiresPurchase } = stripPlayback(stream, viewer);
  return requiresAuth || requiresPremium || requiresPurchase || !hlsUrl ? null : { hlsUrl };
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
  /** What is sold on its own, and what this viewer has bought. */
  book: PaidBook;
  /** Who a video address is bound to. Absent when there is no session to bind (signed out, or an API key). */
  holder?: Holder;
}

/** How a client knows an item is sold on its own, and whether this viewer still has to buy it. */
export type SaleMarks = {
  paid?: true;
  requiresPurchase?: true;
  /** When a bought pass ends; null is forever. */
  accessExpiresAt?: string | null;
};

function marks(sale: Decision): SaleMarks {
  if (!sale.paid) return {};
  if (!sale.allowed) return { paid: true, requiresPurchase: true };
  return { paid: true, ...(sale.grant === "purchase" ? { accessExpiresAt: sale.expiresAt } : {}) };
}

export async function resolveViewer(): Promise<PlaybackViewer> {
  const session = await getSession();
  const user = session?.user ?? (await getCurrentUser());
  if (!user) {
    return { signedIn: false, premium: false, hd: false, earlyAccess: false, admin: false, book: await loadPaidBook(null) };
  }
  return viewerFor(user, session?.session?.id);
}

/** The same facts for a known account and session: what the delivery gate judges with (lib/access/check.ts). */
export async function viewerFor(
  user: { id: string; role?: string | null },
  sessionId: string | undefined,
): Promise<PlaybackViewer> {
  const entitlements = await getEntitlements(user.id, user.role).catch(
    () => NO_ENTITLEMENTS,
  );
  return {
    signedIn: true,
    premium: entitlements.premiumContent,
    hd: entitlements.hdPlayback,
    earlyAccess: entitlements.earlyAccess,
    admin: hasMinRole(user.role ?? undefined, "admin"),
    book: await loadPaidBook(user),
    holder: sessionId ? { userId: user.id, sessionId, hd: entitlements.hdPlayback } : undefined,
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
  T extends Sellable & {
    publishAt?: string | null;
  },
>(
  vod: T,
  viewer: PlaybackViewer,
): Gated<T & SaleMarks & {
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
  const sale = decide(viewer.book, vodTarget(vod));
  if (!viewer.signedIn) {
    return { ...vod, hlsUrl: "", mp4Url: "", requiresAuth: true as const, ...marks(sale) };
  }
  if (sale.paid) {
    const url = sale.allowed ? (gatedVideoUrl("vod", vod.id, [vod.hlsUrl, vod.mp4Url], viewer.holder) ?? "") : "";
    return { ...vod, hlsUrl: url, mp4Url: "", ...marks(sale) };
  }
  if (vod.isPremium && !viewer.premium) {
    return { ...vod, hlsUrl: "", mp4Url: "", requiresPremium: true as const };
  }
  // A replay or an uploaded file is played through our address; an outside link is all we have to hand on.
  const url = gatedVideoUrl("vod", vod.id, [vod.hlsUrl, vod.mp4Url], viewer.holder);
  return url === null ? { ...vod } : { ...vod, hlsUrl: url, mp4Url: "" };
}

/** The fields a video needs for a decision: a replay is also sold with its channel. */
type Sellable = Pick<Vod, "id" | "streamId" | "isReplay" | "publishedAt" | "durationSec" | "hlsUrl" | "mp4Url" | "isPremium">;

export function stripVodPlaybackAll<T extends Sellable>(
  vods: T[],
  viewer: PlaybackViewer,
): Array<Gated<T & SaleMarks & { requiresAuth?: true; requiresPremium?: true }>> {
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
): Gated<T & SaleMarks & EpisodeLock> {
  const sale = decide(viewer.book, { type: "episode", id: episode.id });
  const access = episodeAccess(episode, show, {
    premiumContent: viewer.premium,
    earlyAccess: viewer.earlyAccess,
  });
  const opens = access.availableAt ? { availableAt: access.availableAt } : {};
  if (access.reason === "unaired") return { ...episode, hlsUrl: "", comingSoon: true as const, ...opens };
  if (!viewer.signedIn) return { ...episode, hlsUrl: "", requiresAuth: true as const, ...opens, ...marks(sale) };
  // Bought on its own, it plays from the day it airs, early access or not.
  if (sale.paid) {
    const url = sale.allowed ? (gatedVideoUrl("episode", episode.id, [episode.hlsUrl], viewer.holder) ?? "") : "";
    return { ...episode, hlsUrl: url, ...marks(sale) };
  }
  if (!access.canWatch) return { ...episode, hlsUrl: "", requiresPremium: true as const, ...opens };
  const url = gatedVideoUrl("episode", episode.id, [episode.hlsUrl], viewer.holder);
  return { ...episode, hlsUrl: url ?? episode.hlsUrl };
}

/* ------------------------------------------------------------------ */
/* Clips                                                              */
/* ------------------------------------------------------------------ */

type ClipLock = "comingSoon" | "paid" | "unbought";

/**
 * What stands between this viewer and each clip, judged by what it was cut from: not out yet (nobody), sold on its
 * own and not bought, or paid for by plan (or in its early access window). A clip missing from the answer plays.
 */
async function clipLocks(ids: string[], viewer: PlaybackViewer): Promise<Map<string, ClipLock>> {
  const locks = new Map<string, ClipLock>();
  if (ids.length === 0) return locks;
  const rows = await db
    .select({
      id: schema.clips.id,
      episodeId: schema.clips.episodeId,
      vodId: schema.clips.vodId,
      streamId: schema.clips.streamId,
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
    const sold = [
      r.vodId ? ({ type: "vod", id: r.vodId } as const) : null,
      r.episodeId ? ({ type: "episode", id: r.episodeId } as const) : null,
      r.streamId ? ({ type: "stream", id: r.streamId } as const) : null,
    ].filter((s) => s !== null && viewer.book.onSale.has(itemKey(s.type, s.id)));
    if (!isReleased(r.vodPublishAt) || episode?.reason === "unaired") locks.set(r.id, "comingSoon");
    else if (sold.length > 0) {
      const bought = sold.every((s) => {
        const sale = decide(viewer.book, s!);
        return sale.paid && sale.allowed;
      });
      if (!bought) locks.set(r.id, "unbought");
    } else if ((episode && !episode.canWatch) || (paidSource && !viewer.premium)) locks.set(r.id, "paid");
  }
  return locks;
}

/**
 * A clip is a free highlight and plays for any signed-in viewer, unless what it was cut from is paid for or not out
 * yet: then the file goes only to somebody who may watch the source.
 */
export async function stripClipPlaybackAll<T extends Pick<Clip, "id" | "mp4Url">>(
  clips: T[],
  viewer: PlaybackViewer,
): Promise<Array<Gated<T & SaleMarks & { requiresAuth?: true; requiresPremium?: true; comingSoon?: true }>>> {
  const locks = await clipLocks(clips.map((c) => c.id), viewer);
  return clips.map((c) => {
    const lock = locks.get(c.id);
    if (lock === "comingSoon") return { ...c, mp4Url: "", comingSoon: true as const };
    // Signed out plays nothing, free highlights included.
    if (!viewer.signedIn) return { ...c, mp4Url: "", requiresAuth: true as const };
    if (!lock) return { ...c, mp4Url: gatedVideoUrl("clip", c.id, [c.mp4Url], viewer.holder) ?? c.mp4Url };
    const why =
      lock === "unbought"
        ? { paid: true as const, requiresPurchase: true as const }
        : { requiresPremium: true as const };
    return { ...c, mp4Url: "", ...why };
  });
}
