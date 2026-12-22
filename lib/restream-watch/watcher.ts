import "server-only";
import { asc, eq, inArray, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { log } from "@/lib/log";
import { watcherConfig } from "./config";
import { isSearchDue, isWatchActive } from "./schedule";
import { SEARCH_COST, budgetFrom, quotaDay, searchesAllowed, usedToday, type QuotaDay } from "./quota";
import { fetchPreview, searchTwitch, searchYouTube, type Candidate } from "./platforms";
import { recentFrames } from "./frames";
import { alertNewSuspects, recordSuspect } from "./suspects";
import { readState, writeState } from "./state";

/** The YouTube and Twitch picture watcher: search while a watched window is open, compare preview pictures. */

/** Pictures compared in one run, so a popular word cannot make a run take minutes. */
const MAX_CANDIDATES = 40;
const TWITCH_TERMS = 10;

export async function allowedChannels(): Promise<Set<string>> {
  const list = (await readState<string[]>("allowed-channels")) ?? [];
  return new Set(list.map((s) => s.replace(/^@/, "").toLowerCase()));
}

export async function activeWatches(now: number = Date.now()) {
  const watches = await db.select().from(schema.restreamWatches).where(eq(schema.restreamWatches.enabled, true));
  if (watches.length === 0) return { watches: [], liveStreamIds: [] as string[] };
  const live = await db.select({ id: schema.streams.id }).from(schema.streams).where(eq(schema.streams.isLive, true));
  const liveStreamIds = live.map((s) => s.id);
  const set = new Set(liveStreamIds);
  return { watches: watches.filter((w) => isWatchActive(w, set, now)), liveStreamIds };
}

export interface WatcherRun {
  ran: boolean;
  why?: "off" | "no_window" | "not_due" | "no_words";
  searched: number;
  compared: number;
  alerted: number;
  errors: string[];
}

export async function runPictureWatcher(
  now: number = Date.now(),
  deps: { fetch?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<WatcherRun> {
  const env = deps.env ?? process.env;
  const fetcher = deps.fetch ?? fetch;
  const config = watcherConfig(env);
  const idle = (why: WatcherRun["why"]): WatcherRun => ({ ran: false, why, searched: 0, compared: 0, alerted: 0, errors: [] });
  if (!config.youtube && !config.twitch) return idle("off");
  if ((await activeWatches(now)).watches.length === 0) return idle("no_window");
  const last = (await readState<{ at: number }>("picture-watch"))?.at ?? null;
  if (!isSearchDue(last, now)) return idle("not_due");

  const words = await db
    .select()
    .from(schema.restreamKeywords)
    // Longest ago first, never searched before anything.
    .orderBy(sql`${schema.restreamKeywords.lastSearchedAt} asc nulls first`, asc(schema.restreamKeywords.createdAt));
  if (words.length === 0) return idle("no_words");
  await writeState("picture-watch", { at: now });

  const errors: string[] = [];
  const found = new Map<string, Candidate>();
  const searchedIds = new Set<string>();
  let searched = 0;

  if (config.youtube) {
    let used = usedToday(await readState<QuotaDay>("youtube-quota"), now);
    const allowed = searchesAllowed(words.length, used, budgetFrom(env.YOUTUBE_DAILY_BUDGET));
    for (const word of words.slice(0, allowed)) {
      // Counted before the call: a failed search is charged by Google too.
      used += SEARCH_COST;
      await writeState("youtube-quota", { day: quotaDay(now), used } satisfies QuotaDay);
      searched++;
      searchedIds.add(word.id);
      try {
        for (const c of await searchYouTube(word.term, config.youtube.apiKey, fetcher)) found.set(`youtube:${c.externalId}`, c);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
        break;
      }
    }
  }
  if (config.twitch) {
    const terms = words.slice(0, TWITCH_TERMS);
    try {
      for (const c of await searchTwitch(terms.map((w) => w.term), config.twitch, fetcher)) found.set(`twitch:${c.externalId}`, c);
      for (const w of terms) searchedIds.add(w.id);
      searched += terms.length;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (searchedIds.size) {
    await db
      .update(schema.restreamKeywords)
      .set({ lastSearchedAt: new Date(now).toISOString() })
      .where(inArray(schema.restreamKeywords.id, [...searchedIds]));
  }

  const allowed = await allowedChannels();
  // By what the platform keeps unique: a YouTube title can be copied by anybody, so only the id counts there.
  const candidates = [...found.values()]
    .filter((c) => !allowed.has(c.channelId.toLowerCase()) && !(c.platform === "twitch" && allowed.has(c.externalId.toLowerCase())))
    .slice(0, MAX_CANDIDATES);
  const frames = await recentFrames(now);
  let compared = 0;
  for (const c of candidates) {
    try {
      const image = await fetchPreview(c.images, fetcher);
      await recordSuspect(c, image, frames, now);
      if (image && frames.length) compared++;
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (errors.length) log.warn("restream_watch.picture_errors", { count: errors.length, first: errors[0] });
  return { ran: true, searched, compared, alerted: await alertNewSuspects(now), errors };
}
