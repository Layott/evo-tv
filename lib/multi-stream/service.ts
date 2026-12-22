import "server-only";

import { getEntitlements, NO_ENTITLEMENTS } from "@/lib/api/entitlements";
import { getStreamById, listLiveStreams } from "@/lib/api/streams";
import { loadPaidBook } from "@/lib/access/service";
import { stripPlayback, type PlaybackViewer } from "@/lib/api/playback";
import { filterByMaxRating } from "@/lib/api/maturity";
import { getTier } from "@/lib/api/tiers";
import { PLAN_NAMES } from "@/lib/plans/model";
import { hasMinRole } from "@/lib/auth/roles";
import { cappedPlaybackUrl, TILE_LIMIT } from "@/lib/multi-stream/rules";
import type { MaturityRating, Stream } from "@/lib/types";
import type { LiveOption, MultiStreamAccess, MultiStreamHome, Tile } from "@/lib/multi-stream/types";

interface Viewer {
  id: string;
  role?: string | null;
}

async function entitlementsFor(user: Viewer | null) {
  if (!user) return NO_ENTITLEMENTS;
  return getEntitlements(user.id, user.role).catch(() => NO_ENTITLEMENTS);
}

export async function multiStreamAccess(user: Viewer | null): Promise<MultiStreamAccess> {
  const entitlements = await entitlementsFor(user);
  return {
    signedIn: Boolean(user),
    allowed: entitlements.multiStream,
    planName: PLAN_NAMES.plus,
    onSale: Boolean(getTier("plus")?.onSale),
  };
}

function option(s: Stream): LiveOption {
  return {
    id: s.id,
    title: s.title,
    streamerName: s.streamerName,
    thumbnailUrl: s.thumbnailUrl,
    isPremium: s.isPremium,
  };
}

/** What anyone may see: who may use this, the tile limits and what is live now. No playback URLs. */
export async function multiStreamHome(
  user: Viewer | null,
  maxRating?: MaturityRating,
): Promise<MultiStreamHome> {
  const [access, live] = await Promise.all([multiStreamAccess(user), listLiveStreams()]);
  return {
    access,
    limits: TILE_LIMIT,
    live: filterByMaxRating(live.filter((s) => s.hlsUrl), maxRating).map(option),
  };
}

/**
 * The playback tickets for the tiles. Only reached after the capability check, and
 * each tile then goes through the same ticketing as the stream page.
 */
export async function multiStreamTiles(user: Viewer, ids: string[]): Promise<Tile[]> {
  const entitlements = await entitlementsFor(user);
  const viewer: PlaybackViewer = {
    signedIn: true,
    premium: entitlements.premiumContent,
    hd: entitlements.hdPlayback,
    earlyAccess: entitlements.earlyAccess,
    book: await loadPaidBook(user),
    admin: hasMinRole(user.role ?? undefined, "admin"),
  };

  return Promise.all(
    ids.map(async (id): Promise<Tile> => {
      const stream = await getStreamById(id);
      if (!stream) return { id, state: "gone" };
      const base = option(stream);
      if (!stream.isLive || !stream.hlsUrl) return { ...base, state: "ended" };
      if (stream.isPremium && !viewer.premium) return { ...base, state: "locked" };
      const { hlsUrl } = stripPlayback(stream, viewer);
      return { ...base, state: "live", hlsUrl, cappedUrl: cappedPlaybackUrl(hlsUrl) };
    }),
  );
}
