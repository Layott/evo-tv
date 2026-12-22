import "server-only";
import { and, eq, inArray, isNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { showPosterUrl } from "@/lib/epg/artwork";
import { pillarsOf, type Pillar } from "@/lib/pillars";
import { coverageBetween, itemsBetween } from "./schedule-store";
import type { PublishedItem, Range } from "./guide-resolve";
import { programmeName, type MappedEpisode } from "./programme-name";

/**
 * What the main channel has published for a stretch of time, read for the guide.
 * The rule that uses it is in `guide-resolve.ts`; this only fetches.
 *
 * The guide is the main channel's guide, so only the flagship stream's
 * published schedule feeds it. Other channels' schedules are stored and
 * readable through the playout API but do not appear in the site-wide guide.
 *
 * Each item is named by `programmeName` (programme-name.ts): a programme whose
 * library file is mapped to a show carries that show, read live, so the guide,
 * the show page and the app all call it by the show's current name and link to
 * the show. Nothing is copied onto the schedule rows.
 */
export interface GuideShow {
  id: string;
  slug: string;
  title: string;
  pillars: Pillar[];
  posterUrl: string;
}

export interface GuideItem extends PublishedItem {
  show: GuideShow | null;
}

export interface PublishedForGuide {
  coverage: Range[];
  items: GuideItem[];
}

const NONE: PublishedForGuide = { coverage: [], items: [] };

export async function mainChannelId(): Promise<string | null> {
  const row = (
    await db
      .select({ id: schema.streams.id })
      .from(schema.streams)
      .where(and(eq(schema.streams.isMainChannel, true), isNull(schema.streams.deletedAt)))
      .limit(1)
  )[0];
  return row?.id ?? null;
}

interface FileMappingRow {
  show: GuideShow | null;
  episode: MappedEpisode | null;
}

/** The show (and episode) each library file is mapped to. Deleted shows and episodes count as unmapped. */
async function mappingsFor(streamId: string, fileIds: string[]): Promise<Map<string, FileMappingRow>> {
  const out = new Map<string, FileMappingRow>();
  if (fileIds.length === 0) return out;
  const rows = await db
    .select({
      fileId: schema.playoutMediaFiles.fileId,
      showId: schema.shows.id,
      slug: schema.shows.slug,
      title: schema.shows.title,
      pillar: schema.shows.pillar,
      pillars: schema.shows.pillars,
      posterUrl: schema.shows.posterUrl,
      seasonNumber: schema.episodes.seasonNumber,
      episodeNumber: schema.episodes.episodeNumber,
      episodeTitle: schema.episodes.title,
    })
    .from(schema.playoutMediaFiles)
    .leftJoin(
      schema.shows,
      and(eq(schema.shows.id, schema.playoutMediaFiles.showId), isNull(schema.shows.deletedAt)),
    )
    .leftJoin(
      schema.episodes,
      and(eq(schema.episodes.id, schema.playoutMediaFiles.episodeId), isNull(schema.episodes.deletedAt)),
    )
    .where(
      and(
        eq(schema.playoutMediaFiles.streamId, streamId),
        inArray(schema.playoutMediaFiles.fileId, [...new Set(fileIds)]),
      ),
    );
  for (const r of rows) {
    const show: GuideShow | null =
      r.showId && r.slug && r.title
        ? { id: r.showId, slug: r.slug, title: r.title, pillars: pillarsOf(r), posterUrl: showPosterUrl(r.slug, r.posterUrl) }
        : null;
    const episode: MappedEpisode | null =
      show && r.seasonNumber != null && r.episodeNumber != null
        ? { seasonNumber: r.seasonNumber, episodeNumber: r.episodeNumber, title: r.episodeTitle ?? "" }
        : null;
    out.set(r.fileId, { show, episode });
  }
  return out;
}

export async function publishedForGuide(fromIso: string, toIso: string): Promise<PublishedForGuide> {
  const streamId = await mainChannelId();
  if (!streamId) return NONE;
  const coverage = await coverageBetween(streamId, fromIso, toIso);
  if (coverage.length === 0) return NONE;
  const raw = await itemsBetween(streamId, fromIso, toIso);
  const mapped = await mappingsFor(
    streamId,
    raw.map((r) => r.fileId).filter((f): f is string => Boolean(f)),
  );
  const items: GuideItem[] = raw.map(({ fileId, ...item }) => {
    const m = fileId ? mapped.get(fileId) : undefined;
    const show = m?.show ?? null;
    const named = programmeName({ title: item.title, subtitle: item.subtitle, show, episode: m?.episode ?? null });
    return { ...item, ...named, show };
  });
  return { coverage, items };
}
