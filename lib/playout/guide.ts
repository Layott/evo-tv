import "server-only";
import { and, eq, isNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { coverageBetween, itemsBetween } from "./schedule-store";
import type { PublishedItem, Range } from "./guide-resolve";

/**
 * What the main channel has published for a stretch of time, read for the guide.
 * The rule that uses it is in `guide-resolve.ts`; this only fetches.
 *
 * The guide is the main channel's guide, so only the flagship stream's
 * published schedule feeds it. Other channels' schedules are stored and
 * readable through the playout API but do not appear in the site-wide guide.
 */
export interface PublishedForGuide {
  coverage: Range[];
  items: PublishedItem[];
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

export async function publishedForGuide(fromIso: string, toIso: string): Promise<PublishedForGuide> {
  const streamId = await mainChannelId();
  if (!streamId) return NONE;
  const coverage = await coverageBetween(streamId, fromIso, toIso);
  if (coverage.length === 0) return NONE;
  const items = await itemsBetween(streamId, fromIso, toIso);
  return { coverage, items };
}
