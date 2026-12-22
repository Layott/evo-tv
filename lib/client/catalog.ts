import type {
  Clip,
  EsportsEvent,
  Game,
  Match,
  Player,
  Product,
  Stream,
  Team,
  Vod,
} from "@/lib/types";
import { apiGet, apiList, apiSend } from "./_fetch";

/**
 * Catalogue reads: games, streams, VODs, clips, events, teams, players,
 * products.
 *
 * Signatures mirror the old `lib/mock/*` exactly so a page swaps over by
 * changing its import line and nothing else.
 */

/* ── Games ──────────────────────────────────────────────────────────────── */

export async function listGames(): Promise<Game[]> {
  return apiList<Game>("/api/games");
}

export async function getGameById(id: string): Promise<Game | null> {
  const games = await listGames();
  return games.find((g) => g.id === id) ?? null;
}

export async function getGameBySlug(slug: string): Promise<Game | null> {
  const games = await listGames();
  return games.find((g) => g.slug === slug) ?? null;
}

/* ── Streams ────────────────────────────────────────────────────────────── */

export async function listLiveStreams(filter?: {
  gameId?: string;
  isPremium?: boolean;
}): Promise<Stream[]> {
  return apiList<Stream>("/api/streams", {
    gameId: filter?.gameId,
    isPremium: filter?.isPremium,
  });
}

export async function listFeaturedStreams(): Promise<Stream[]> {
  return apiList<Stream>("/api/streams", { featured: 1 });
}

export async function getStreamById(id: string): Promise<Stream | null> {
  return apiGet<Stream>(`/api/streams/${encodeURIComponent(id)}`);
}

/** Whether a live broadcast can be rewound, and where its recording plays from. */
export interface StreamDvr {
  available: boolean;
  requiresAuth?: boolean;
  url?: string;
  /** When the recording began, ISO. */
  startedAt?: string;
  /** How much has been recorded so far, in seconds, as of the answer. */
  durationSec?: number;
}

export async function getStreamDvr(streamId: string): Promise<StreamDvr> {
  return (
    (await apiGet<StreamDvr>(`/api/streams/${encodeURIComponent(streamId)}/dvr`)) ?? { available: false }
  );
}

/** A channel's library: its past broadcasts and the videos filed under it, newest first. */
export async function getChannelVideos(streamId: string): Promise<{ replays: Vod[]; uploads: Vod[] }> {
  return (
    (await apiGet<{ replays: Vod[]; uploads: Vod[] }>(
      `/api/streams/${encodeURIComponent(streamId)}/videos`,
    )) ?? { replays: [], uploads: [] }
  );
}

/**
 * The 24/7 flagship channel, whichever stream is currently flagged as it.
 *
 * `channel_main` was hardcoded here as "its stable id" and no such stream
 * exists: the real one is whatever row carries `isMainChannel`, which is what
 * the admin "Make main channel" button sets and what `/api/channel/main`
 * already resolves for the landing hero. So this returned null on production
 * while a stream was live, the channel page said "Off air", and its Watch now
 * button pointed at `/stream/channel_main`, which is the Stream not found page.
 */
export async function getMainChannel(): Promise<Stream | null> {
  const res = await apiGet<{ channel: { id: string } | null }>(
    "/api/channel/main",
  );
  const id = res?.channel?.id;
  return id ? getStreamById(id) : null;
}

/** What a viewer can report, in their words rather than the schema's. */
export const REPORT_REASONS = [
  { value: "abuse", label: "Harassment or hate" },
  { value: "illegal", label: "Violence or something illegal" },
  { value: "csam", label: "Child sexual abuse material" },
  { value: "copyright", label: "Copyright, not theirs to broadcast" },
  { value: "impersonation", label: "Pretending to be someone else" },
  { value: "spam", label: "Spam or a scam" },
  { value: "other", label: "Something else" },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]["value"];

/**
 * Report what is on screen.
 *
 * Every report used to be sent as `category: "other"` with the literal string
 * `"user-reported"`, so the moderation queue received a row saying somebody
 * objected to something, and nothing else. A moderator could not tell
 * harassment from a copyright claim without watching the channel and guessing
 * what had upset the reporter.
 *
 * The programme on air is deliberately NOT sent from here. The server resolves
 * it from the schedule at submission time: a client claim could name a
 * programme that was not running, and this page shows a player rather than a
 * schedule so it does not reliably know what is on.
 */
export async function reportStream(
  streamId: string,
  category: ReportReason,
  details?: string,
): Promise<{ ok: boolean; reportId: string }> {
  return apiSend<{ ok: boolean; reportId: string }>("POST", "/api/reports", {
    targetType: "stream",
    targetId: streamId,
    category,
    details: details?.trim() || undefined,
  });
}

/** Report one review. It lands in the same queue as every other report. */
export async function reportReview(
  reviewId: string,
  category: ReportReason,
): Promise<{ ok: boolean; reportId: string }> {
  return apiSend<{ ok: boolean; reportId: string }>("POST", "/api/reports", {
    targetType: "review",
    targetId: reviewId,
    category,
  });
}

/* ── VODs and clips ─────────────────────────────────────────────────────── */

export async function listVods(filter?: {
  gameId?: string;
  isPremium?: boolean;
  limit?: number;
}): Promise<Vod[]> {
  return apiList<Vod>("/api/vods", {
    gameId: filter?.gameId,
    isPremium: filter?.isPremium,
    limit: filter?.limit,
  });
}

export async function getVodById(id: string): Promise<Vod | null> {
  return apiGet<Vod>(`/api/vods/${encodeURIComponent(id)}`);
}

export async function listRelatedVods(
  vodId: string,
  limit = 6,
): Promise<Vod[]> {
  return apiList<Vod>(`/api/vods/${encodeURIComponent(vodId)}/related`, {
    limit,
  });
}

export async function listTrendingClips(limit = 10): Promise<Clip[]> {
  return apiList<Clip>("/api/vods", { clips: "trending", limit });
}

export async function getClipById(id: string): Promise<Clip | null> {
  return apiGet<Clip>(`/api/vods/clips/${encodeURIComponent(id)}`);
}

/* ── Events and matches ─────────────────────────────────────────────────── */

export async function listEvents(filter?: {
  status?: EsportsEvent["status"];
  gameId?: string;
}): Promise<EsportsEvent[]> {
  return apiList<EsportsEvent>("/api/events", {
    status: filter?.status,
    gameId: filter?.gameId,
  });
}

/** The route resolves an id or a slug, and wraps the event with its matches. */
async function fetchEvent(idOrSlug: string) {
  return apiGet<{ event: EsportsEvent; matches: Match[] }>(
    `/api/events/${encodeURIComponent(idOrSlug)}`,
  );
}

export async function getEventById(id: string): Promise<EsportsEvent | null> {
  return (await fetchEvent(id))?.event ?? null;
}

export async function getEventBySlug(
  slug: string,
): Promise<EsportsEvent | null> {
  return (await fetchEvent(slug))?.event ?? null;
}

export async function listMatchesForEvent(eventId: string): Promise<Match[]> {
  return apiList<Match>(`/api/events/${encodeURIComponent(eventId)}/matches`);
}

/** Event plus matches in one request, for pages that need both. */
export async function getEventWithMatches(
  idOrSlug: string,
): Promise<{ event: EsportsEvent; matches: Match[] } | null> {
  return fetchEvent(idOrSlug);
}

/* ── Teams and players ──────────────────────────────────────────────────── */

export async function listTeams(filter?: { gameId?: string }): Promise<Team[]> {
  return apiList<Team>("/api/teams", { gameId: filter?.gameId });
}

export async function getTeamById(id: string): Promise<Team | null> {
  return apiGet<Team>(`/api/teams/${encodeURIComponent(id)}`);
}

export async function getTeamBySlug(slug: string): Promise<Team | null> {
  return apiGet<Team>(`/api/teams/${encodeURIComponent(slug)}`);
}

export async function listPlayers(filter?: {
  gameId?: string;
  teamId?: string;
}): Promise<Player[]> {
  return apiList<Player>("/api/players", {
    gameId: filter?.gameId,
    teamId: filter?.teamId,
  });
}

export async function getPlayerById(id: string): Promise<Player | null> {
  return apiGet<Player>(`/api/players/${encodeURIComponent(id)}`);
}

/* ── Shop ───────────────────────────────────────────────────────────────── */

export async function listProducts(filter?: {
  category?: Product["category"];
  teamId?: string;
  featured?: boolean;
}): Promise<Product[]> {
  return apiList<Product>("/api/products", {
    category: filter?.category,
    teamId: filter?.teamId,
    featured: filter?.featured === undefined ? undefined : filter.featured ? 1 : 0,
  });
}

export async function getProductById(id: string): Promise<Product | null> {
  return apiGet<Product>(`/api/products/${encodeURIComponent(id)}`);
}

export async function getProductBySlug(slug: string): Promise<Product | null> {
  return apiGet<Product>(`/api/products/${encodeURIComponent(slug)}`);
}
