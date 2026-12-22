import "server-only";
import { and, asc, desc, eq, isNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { showPosterUrl } from "@/lib/epg/artwork";
import { releasedCondition } from "@/lib/api/release";
import { pillarsOf } from "@/lib/pillars";
import { pillarFilter } from "@/lib/pillars-sql";
import { getSummaries } from "@/lib/reviews/service";
import { byRating } from "@/lib/reviews/summary";
import type { ReviewSummary } from "@/lib/reviews/types";
import type {
  ContentPillar,
  Episode,
  MaturityRating,
  Season,
  Show,
  ShowOriginType,
  ShowStatus,
} from "@/lib/types";

type ShowRow = typeof schema.shows.$inferSelect;

function toShow(r: ShowRow, reviews: ReviewSummary | undefined): Show {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    synopsis: r.synopsis,
    heroUrl: r.heroUrl,
    posterUrl: showPosterUrl(r.slug, r.posterUrl),
    pillar: r.pillar as ContentPillar,
    pillars: pillarsOf(r),
    originType: r.originType as ShowOriginType,
    status: r.status as ShowStatus,
    primaryCreatorHandle: r.primaryCreatorHandle,
    totalSeasons: r.totalSeasons,
    totalEpisodes: r.totalEpisodes,
    rating: reviews?.average ?? null,
    ratingCount: reviews?.count ?? 0,
    releasedAt: r.releasedAt ?? new Date(0).toISOString(),
    tags: r.tags,
    isPremium: r.isPremium ?? false,
    maturityRating: (r.maturityRating ?? "teen") as MaturityRating,
    contentTags: r.contentTags ?? [],
  };
}

/** Rows into shows, with every rating asked of the Reviews model in one query. */
async function toShows(rows: ShowRow[]): Promise<Show[]> {
  const reviews = await getSummaries("show", rows.map((r) => r.id));
  return rows.map((r) => toShow(r, reviews.get(r.id)));
}

function toSeason(r: typeof schema.seasons.$inferSelect): Season {
  return {
    id: r.id,
    showId: r.showId,
    seasonNumber: r.seasonNumber,
    title: r.title,
    episodeCount: r.episodeCount,
    releasedAt: r.releasedAt ?? new Date(0).toISOString(),
  };
}

function toEpisode(r: typeof schema.episodes.$inferSelect): Episode {
  return {
    id: r.id,
    showId: r.showId,
    seasonId: r.seasonId,
    seasonNumber: r.seasonNumber,
    episodeNumber: r.episodeNumber,
    title: r.title,
    synopsis: r.synopsis,
    thumbnailUrl: r.thumbnailUrl,
    runtimeSec: r.runtimeSec,
    hlsUrl: r.hlsUrl,
    introStartSec: r.introStartSec ?? undefined,
    introEndSec: r.introEndSec ?? undefined,
    premiereAt: r.premiereAt ?? new Date(0).toISOString(),
    releasedAt: r.releasedAt ?? new Date(0).toISOString(),
    isPremium: r.isPremium ?? false,
    maturityRating: (r.maturityRating ?? "teen") as MaturityRating,
    contentTags: r.contentTags ?? [],
  };
}

export async function listShows(filter?: {
  pillar?: ContentPillar;
  originType?: ShowOriginType;
  status?: ShowStatus;
}): Promise<Show[]> {
  const conds = [isNull(schema.shows.deletedAt)];
  const inPillar = pillarFilter(schema.shows.pillars, filter?.pillar);
  if (inPillar) conds.push(inPillar);
  if (filter?.originType)
    conds.push(eq(schema.shows.originType, filter.originType));
  if (filter?.status) conds.push(eq(schema.shows.status, filter.status));
  const rows = await db
    .select()
    .from(schema.shows)
    .where(and(...conds))
    .orderBy(asc(schema.shows.title));
  return (await toShows(rows)).sort(byRating);
}

export async function getShowBySlug(slug: string): Promise<Show | null> {
  const row = (
    await db
      .select()
      .from(schema.shows)
      .where(and(eq(schema.shows.slug, slug), isNull(schema.shows.deletedAt)))
      .limit(1)
  )[0];
  return row ? (await toShows([row]))[0] : null;
}

export async function getShowById(id: string): Promise<Show | null> {
  const row = (
    await db
      .select()
      .from(schema.shows)
      .where(and(eq(schema.shows.id, id), isNull(schema.shows.deletedAt)))
      .limit(1)
  )[0];
  return row ? (await toShows([row]))[0] : null;
}

/**
 * A show as the public JSON routes send it. Installed app builds call
 * `rating.toFixed` with no check, so a show nobody has reviewed goes out as 0
 * beside `ratingCount: 0`. Screens decide on `ratingCount`, never on the number.
 */
export function forApi(show: Show): Show & { rating: number } {
  return { ...show, rating: show.rating ?? 0 };
}

export async function listSeasonsForShow(showId: string): Promise<Season[]> {
  const rows = await db
    .select()
    .from(schema.seasons)
    .where(eq(schema.seasons.showId, showId))
    .orderBy(asc(schema.seasons.seasonNumber));
  return rows.map(toSeason);
}

export async function listEpisodesForSeason(seasonId: string): Promise<Episode[]> {
  const rows = await db
    .select()
    .from(schema.episodes)
    .where(
      and(
        eq(schema.episodes.seasonId, seasonId),
        isNull(schema.episodes.deletedAt),
        // An episode with a premiere date in the future is not on the show page
        // yet. `premiereAt` has existed since the shows build and was read by
        // nothing, so a date on a row meant nothing at all.
        releasedCondition(schema.episodes.premiereAt),
      ),
    )
    .orderBy(asc(schema.episodes.episodeNumber));
  return rows.map(toEpisode);
}

export async function getEpisodeById(id: string): Promise<Episode | null> {
  const row = (
    await db
      .select()
      .from(schema.episodes)
      .where(
        and(eq(schema.episodes.id, id), isNull(schema.episodes.deletedAt)),
      )
      .limit(1)
  )[0];
  return row ? toEpisode(row) : null;
}

export async function getEpisodeByLookup(
  showId: string,
  seasonNumber: number,
  episodeNumber: number,
): Promise<Episode | null> {
  const row = (
    await db
      .select()
      .from(schema.episodes)
      .where(
        and(
          eq(schema.episodes.showId, showId),
          eq(schema.episodes.seasonNumber, seasonNumber),
          eq(schema.episodes.episodeNumber, episodeNumber),
          isNull(schema.episodes.deletedAt),
        ),
      )
      .limit(1)
  )[0];
  return row ? toEpisode(row) : null;
}

export async function getEpisodeProgress(
  userId: string,
  episodeId: string,
): Promise<{ positionSec: number; updatedAt: string; completed: boolean } | null> {
  const r = (
    await db
      .select()
      .from(schema.episodeProgress)
      .where(
        and(
          eq(schema.episodeProgress.userId, userId),
          eq(schema.episodeProgress.episodeId, episodeId),
        ),
      )
      .limit(1)
  )[0];
  if (!r) return null;
  return {
    positionSec: r.positionSec ?? 0,
    updatedAt: r.updatedAt,
    completed: !!r.completedAt,
  };
}

export async function upsertEpisodeProgress(
  userId: string,
  episodeId: string,
  positionSec: number,
  completed = false,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .insert(schema.episodeProgress)
    .values({
      userId,
      episodeId,
      positionSec,
      completedAt: completed ? now : null,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [schema.episodeProgress.userId, schema.episodeProgress.episodeId],
      set: {
        positionSec,
        completedAt: completed ? now : null,
        updatedAt: now,
      },
    });
}

export async function listContinueWatching(
  userId: string,
  limit = 6,
): Promise<
  Array<{
    episode: Episode;
    show: Show;
    positionSec: number;
    /** When it was last watched. The profile activity feed sorts on this. */
    updatedAt: string;
  }>
> {
  const rows = await db
    .select({
      progress: schema.episodeProgress,
      episode: schema.episodes,
      show: schema.shows,
    })
    .from(schema.episodeProgress)
    .innerJoin(schema.episodes, eq(schema.episodes.id, schema.episodeProgress.episodeId))
    .innerJoin(schema.shows, eq(schema.shows.id, schema.episodes.showId))
    .where(
      and(
        eq(schema.episodeProgress.userId, userId),
        isNull(schema.episodeProgress.completedAt),
      ),
    )
    .orderBy(desc(schema.episodeProgress.updatedAt))
    .limit(limit);
  const shows = await toShows(rows.map((r) => r.show));
  return rows.map((r, i) => ({
    episode: toEpisode(r.episode),
    show: shows[i],
    positionSec: r.progress.positionSec,
    updatedAt: r.progress.updatedAt,
  }));
}

export type WatchlistEntry = {
  userId: string;
  showId: string;
  status: typeof schema.showWatchlist.$inferSelect.status;
  addedAt: string;
};

export async function getWatchlistEntry(
  userId: string,
  showId: string,
): Promise<WatchlistEntry | null> {
  const row = (
    await db
      .select()
      .from(schema.showWatchlist)
      .where(
        and(
          eq(schema.showWatchlist.userId, userId),
          eq(schema.showWatchlist.showId, showId),
        ),
      )
      .limit(1)
  )[0];
  return row ? { ...row } : null;
}

export async function upsertWatchlistEntry(
  userId: string,
  showId: string,
  status: WatchlistEntry["status"],
): Promise<void> {
  await db
    .insert(schema.showWatchlist)
    .values({ userId, showId, status })
    .onConflictDoUpdate({
      target: [schema.showWatchlist.userId, schema.showWatchlist.showId],
      set: { status },
    });
}

export async function removeWatchlistEntry(
  userId: string,
  showId: string,
): Promise<void> {
  await db
    .delete(schema.showWatchlist)
    .where(
      and(
        eq(schema.showWatchlist.userId, userId),
        eq(schema.showWatchlist.showId, showId),
      ),
    );
}
