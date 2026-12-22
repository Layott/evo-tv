import "server-only";
import { asc, desc, eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import { writeAudit } from "@/lib/api/audit-write";
import { isFlagEnabled } from "@/lib/api/flags";
import { SOURCE_ALARM_FLAG } from "./activity";
import { watcherConfig } from "./config";
import { budgetFrom, usedToday, type QuotaDay } from "./quota";
import { activeWatches } from "./watcher";
import { readState, writeState } from "./state";

/** What an admin sets up: what to watch, which words, which channels are allowed. Every change is audited. */

export const KEYWORD_KINDS = ["game", "tournament", "team", "player", "show", "brand"] as const;
export type KeywordKind = (typeof KEYWORD_KINDS)[number];

export async function overview(now: number = Date.now(), env: Record<string, string | undefined> = process.env) {
  const config = watcherConfig(env);
  const [watches, keywords, events, streams, active] = await Promise.all([
    db.select().from(schema.restreamWatches).orderBy(desc(schema.restreamWatches.createdAt)),
    db.select().from(schema.restreamKeywords).orderBy(asc(schema.restreamKeywords.kind), asc(schema.restreamKeywords.term)),
    db
      .select({ id: schema.events.id, title: schema.events.title, startsAt: schema.events.startsAt, endsAt: schema.events.endsAt })
      .from(schema.events)
      .orderBy(desc(schema.events.startsAt))
      .limit(50),
    db.select({ id: schema.streams.id, title: schema.streams.title, isLive: schema.streams.isLive }).from(schema.streams).limit(100),
    activeWatches(now),
  ]);
  return {
    watchers: {
      sourceAlarm: await isFlagEnabled(SOURCE_ALARM_FLAG, true),
      youtube: Boolean(config.youtube),
      twitch: Boolean(config.twitch),
      telegram: config.telegram,
    },
    quota: { used: usedToday(await readState<QuotaDay>("youtube-quota"), now), budget: budgetFrom(env.YOUTUBE_DAILY_BUDGET) },
    lastSearchAt: (await readState<{ at: number }>("picture-watch"))?.at ?? null,
    lastTelegramAt: (await readState<{ at: number }>("telegram-seen"))?.at ?? null,
    activeWatchIds: active.watches.map((w) => w.id),
    watches,
    keywords,
    events,
    streams,
    allowedChannels: (await readState<string[]>("allowed-channels")) ?? [],
    telegramChannels: (await readState<string[]>("telegram-channels")) ?? [],
  };
}

export async function addWatch(
  actorId: string,
  input: { kind: "event" | "stream"; targetId: string; startsAt: string | null; endsAt: string | null },
): Promise<boolean> {
  const table = input.kind === "event" ? schema.events : schema.streams;
  const [target] = await db.select({ title: table.title }).from(table).where(eq(table.id, input.targetId)).limit(1);
  if (!target) return false;
  const row = { id: generateId("rsw"), ...input, label: target.title, enabled: true, createdAt: new Date().toISOString() };
  await db.insert(schema.restreamWatches).values(row);
  await writeAudit({ actorId, action: "restream.watch.create", targetType: "restream", targetId: row.id, before: null, after: row });
  return true;
}

export async function removeWatch(actorId: string, id: string): Promise<boolean> {
  const [before] = await db.delete(schema.restreamWatches).where(eq(schema.restreamWatches.id, id)).returning();
  if (!before) return false;
  await writeAudit({ actorId, action: "restream.watch.delete", targetType: "restream", targetId: id, before, after: null, meta: { name: before.label } });
  return true;
}

export async function addKeyword(actorId: string, term: string, kind: KeywordKind): Promise<boolean> {
  const row = { id: generateId("rsk"), term, kind, createdAt: new Date().toISOString() };
  const added = await db.insert(schema.restreamKeywords).values(row).onConflictDoNothing().returning({ id: schema.restreamKeywords.id });
  if (!added.length) return false;
  await writeAudit({ actorId, action: "restream.keyword.create", targetType: "restream", targetId: row.id, before: null, after: row });
  return true;
}

export async function removeKeyword(actorId: string, id: string): Promise<boolean> {
  const [before] = await db.delete(schema.restreamKeywords).where(eq(schema.restreamKeywords.id, id)).returning();
  if (!before) return false;
  await writeAudit({ actorId, action: "restream.keyword.delete", targetType: "restream", targetId: id, before, after: null, meta: { name: before.term } });
  return true;
}

export async function setList(actorId: string, key: "allowed-channels" | "telegram-channels", items: string[]): Promise<void> {
  const before = (await readState<string[]>(key)) ?? [];
  const after = [...new Set(items.map((s) => s.trim()).filter(Boolean))];
  await writeState(key, after);
  await writeAudit({ actorId, action: "restream.list.update", targetType: "restream", targetId: key, before: { items: before }, after: { items: after } });
}
