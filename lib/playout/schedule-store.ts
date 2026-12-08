import "server-only";
import { and, eq, gt, gte, lt, lte, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { generateId } from "@/lib/api/ids";
import type { ParsedItem } from "./validate";
import { mergeRanges, type PublishedItem, type Range } from "./guide-resolve";

/**
 * The one owner of `playout_schedule_items` and `playout_schedule_windows`.
 * Reads for the guide live here too, so there is one place that knows how the
 * published schedule is stored.
 */
const CHUNK = 500;

function iso(v: string): string {
  return new Date(v).toISOString();
}

/** Replace everything a channel holds in [from, to) with `items`, in one transaction. */
export async function replaceWindow(input: {
  streamId: string;
  from: Date;
  to: Date;
  items: ParsedItem[];
  keyId: string;
  generator?: string;
}): Promise<{ stored: number; replaced: number }> {
  const from = input.from.toISOString();
  const to = input.to.toISOString();
  return db.transaction(async (tx) => {
    const removed = await tx
      .delete(schema.playoutScheduleItems)
      .where(
        and(
          eq(schema.playoutScheduleItems.streamId, input.streamId),
          gte(schema.playoutScheduleItems.startsAt, from),
          lt(schema.playoutScheduleItems.startsAt, to),
        ),
      )
      .returning({ itemId: schema.playoutScheduleItems.itemId });
    for (let i = 0; i < input.items.length; i += CHUNK) {
      await tx.insert(schema.playoutScheduleItems).values(
        input.items.slice(i, i + CHUNK).map((it) => ({
          streamId: input.streamId,
          itemId: it.id,
          startsAt: it.start.toISOString(),
          endsAt: it.end.toISOString(),
          title: it.title,
          subtitle: it.subtitle,
          kind: it.kind,
        })),
      );
    }
    // A window wholly inside the new one is superseded; the new row stands for it.
    await tx
      .delete(schema.playoutScheduleWindows)
      .where(
        and(
          eq(schema.playoutScheduleWindows.streamId, input.streamId),
          gte(schema.playoutScheduleWindows.fromAt, from),
          lte(schema.playoutScheduleWindows.toAt, to),
        ),
      );
    await tx.insert(schema.playoutScheduleWindows).values({
      id: generateId("pwin"),
      streamId: input.streamId,
      fromAt: from,
      toAt: to,
      itemCount: input.items.length,
      keyId: input.keyId,
      generator: input.generator ?? null,
    });
    return { stored: input.items.length, replaced: removed.length };
  });
}

/** Windows the channel has published that touch [from, to), merged. */
export async function coverageBetween(streamId: string, from: string, to: string): Promise<Range[]> {
  const rows = await db
    .select({ f: schema.playoutScheduleWindows.fromAt, t: schema.playoutScheduleWindows.toAt })
    .from(schema.playoutScheduleWindows)
    .where(
      and(
        eq(schema.playoutScheduleWindows.streamId, streamId),
        lt(schema.playoutScheduleWindows.fromAt, to),
        gt(schema.playoutScheduleWindows.toAt, from),
      ),
    );
  return mergeRanges(rows.map((r) => ({ from: iso(r.f), to: iso(r.t) })));
}

/** Published items starting in [from, to), in order. */
export async function itemsBetween(streamId: string, from: string, to: string): Promise<PublishedItem[]> {
  const rows = await db
    .select()
    .from(schema.playoutScheduleItems)
    .where(
      and(
        eq(schema.playoutScheduleItems.streamId, streamId),
        gte(schema.playoutScheduleItems.startsAt, from),
        lt(schema.playoutScheduleItems.startsAt, to),
      ),
    )
    .orderBy(sql`${schema.playoutScheduleItems.startsAt} asc`);
  return rows.map((r) => ({
    itemId: r.itemId,
    title: r.title,
    subtitle: r.subtitle,
    kind: r.kind,
    startsAt: iso(r.startsAt),
    endsAt: iso(r.endsAt),
  }));
}
