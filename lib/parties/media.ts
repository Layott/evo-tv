import "server-only";
import { getStreamById } from "@/lib/api/streams";
import { getVodById } from "@/lib/api/vods";
import { getEpisodeById, getShowById } from "@/lib/api/shows";
import { resolveViewer, stripEpisodePlayback, stripPlayback, stripVodPlayback } from "@/lib/api/playback";
import type { PartyMedia, TargetType } from "./model";

export interface Watcher {
  id: string;
  role?: string | null;
}

/**
 * What the party plays, as this viewer may see it. Each person is judged on their own plan: the host's Premium Plus
 * opens nothing for a guest. A signed-out caller gets the title and picture and never a playback address.
 */
export async function mediaFor(type: TargetType, id: string, user: Watcher | null): Promise<PartyMedia> {
  // One owner of who may watch what: the same viewer the catalogue uses, so the addresses carry this session's token.
  const viewer = await resolveViewer();
  const gone: PartyMedia = {
    type,
    id,
    title: "No longer available",
    thumbnailUrl: "",
    href: "/discover",
    isPremium: false,
    isLive: false,
    isChannel: false,
    src: null,
    locked: "gone",
  };
  const finish = (base: Omit<PartyMedia, "src" | "locked">, src: string, lock: PartyMedia["locked"]): PartyMedia => {
    const locked = lock ?? (!user ? "sign_in" : src ? null : "gone");
    return { ...base, src: locked ? null : src, locked };
  };

  if (type === "stream") {
    const s = await getStreamById(id);
    if (!s) return gone;
    const base = {
      type,
      id,
      title: s.title,
      thumbnailUrl: s.thumbnailUrl,
      href: `/stream/${s.id}`,
      isPremium: s.isPremium,
      isLive: true,
      isChannel: Boolean(s.isMainChannel),
    };
    const out = stripPlayback(s, viewer);
    const lock =
      !s.isLive && !s.isMainChannel
        ? "off_air"
        : out.requiresPurchase
          ? "purchase"
          : out.requiresPremium
            ? "premium"
            : null;
    return finish(base, out.hlsUrl, lock);
  }

  if (type === "vod") {
    const v = await getVodById(id);
    if (!v) return gone;
    const out = stripVodPlayback(v, viewer);
    const base = {
      type,
      id,
      title: v.title,
      thumbnailUrl: v.thumbnailUrl,
      href: `/vod/${v.slug ?? v.id}`,
      isPremium: v.isPremium,
      isLive: false,
      isChannel: false,
    };
    const lock = out.comingSoon
      ? "coming_soon"
      : out.requiresPurchase
        ? "purchase"
        : out.requiresPremium
          ? "premium"
          : null;
    return finish(base, out.hlsUrl || out.mp4Url, lock);
  }

  const episode = await getEpisodeById(id);
  const show = episode ? await getShowById(episode.showId) : null;
  if (!episode || !show) return gone;
  const out = stripEpisodePlayback(episode, show, viewer);
  const base = {
    type,
    id,
    title: `${show.title}: ${episode.title}`,
    thumbnailUrl: episode.thumbnailUrl || show.heroUrl || show.posterUrl,
    href: `/show/${show.slug}/${episode.seasonNumber}/${episode.episodeNumber}`,
    isPremium: episode.isPremium ?? show.isPremium ?? false,
    isLive: false,
    isChannel: false,
  };
  const lock = out.comingSoon
    ? "unaired"
    : out.requiresPurchase
      ? "purchase"
      : out.requiresPremium
        ? out.availableAt
          ? "early_access"
          : "premium"
        : null;
  return finish(base, out.hlsUrl, user ? lock : null);
}
