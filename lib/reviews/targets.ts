import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { PREMIUM_PLAN_ID, type TargetType } from "./types";

export interface TargetInfo {
  title: string;
  /** The public page of the thing, for moderators and links. */
  path: string;
}

/**
 * The thing a review is about, or null when there is no such thing.
 *
 * Looked up by id only, never by slug, so one thing cannot collect two sets of
 * reviews under two names.
 */
export async function describeTarget(type: TargetType, id: string): Promise<TargetInfo | null> {
  switch (type) {
    case "show": {
      const [r] = await db
        .select({ title: schema.shows.title, slug: schema.shows.slug })
        .from(schema.shows)
        .where(and(eq(schema.shows.id, id), isNull(schema.shows.deletedAt)))
        .limit(1);
      return r ? { title: r.title, path: `/show/${r.slug}` } : null;
    }
    case "episode": {
      const [r] = await db
        .select({
          title: schema.episodes.title,
          season: schema.episodes.seasonNumber,
          episode: schema.episodes.episodeNumber,
          slug: schema.shows.slug,
          show: schema.shows.title,
        })
        .from(schema.episodes)
        .innerJoin(schema.shows, eq(schema.shows.id, schema.episodes.showId))
        .where(and(eq(schema.episodes.id, id), isNull(schema.episodes.deletedAt)))
        .limit(1);
      return r ? { title: `${r.show}: ${r.title}`, path: `/show/${r.slug}/${r.season}/${r.episode}` } : null;
    }
    case "vod": {
      const [r] = await db
        .select({ title: schema.vods.title, slug: schema.vods.slug })
        .from(schema.vods)
        .where(and(eq(schema.vods.id, id), isNull(schema.vods.deletedAt)))
        .limit(1);
      return r ? { title: r.title, path: `/vod/${r.slug ?? id}` } : null;
    }
    case "stream": {
      const [r] = await db
        .select({ title: schema.streams.title })
        .from(schema.streams)
        .where(and(eq(schema.streams.id, id), isNull(schema.streams.deletedAt)))
        .limit(1);
      return r ? { title: r.title, path: `/stream/${id}` } : null;
    }
    case "event": {
      const [r] = await db
        .select({ title: schema.events.title, slug: schema.events.slug })
        .from(schema.events)
        .where(eq(schema.events.id, id))
        .limit(1);
      return r ? { title: r.title, path: `/events/${r.slug}` } : null;
    }
    case "product": {
      const [r] = await db
        .select({ name: schema.products.name })
        .from(schema.products)
        .where(eq(schema.products.id, id))
        .limit(1);
      return r ? { title: r.name, path: `/shop/${id}` } : null;
    }
    case "plan":
      return id === PREMIUM_PLAN_ID ? { title: "EVO Premium", path: "/upgrade" } : null;
  }
}
