import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { ROLE_TIERS } from "@/lib/plans/model";
import { buyersAmong } from "@/lib/access/service";
import type { TargetType } from "./types";

/**
 * Who may review what, and who the project knows did buy, join or watch it.
 * Decided here and nowhere else.
 *
 * A product needs a paid order of it and Premium needs a subscription, past or
 * present. The watch kinds take any signed-in account, and are marked verified
 * when there is a record of a watch.
 */

/** An order in any of these states was paid for and not given back. */
const PAID_ORDER_STATES = ["paid", "processing", "shipped", "delivered"] as const;

const NEEDS_PURCHASE: ReadonlySet<TargetType> = new Set(["product", "plan"]);

export function needsPurchase(type: TargetType): boolean {
  return NEEDS_PURCHASE.has(type);
}

export function mayReview(type: TargetType, verified: boolean): boolean {
  return needsPurchase(type) ? verified : true;
}

/** The ids out of `userIds` with a purchase, membership or watch of the thing. */
export async function verifiedUsers(
  type: TargetType,
  targetId: string,
  userIds: string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  let rows: Array<{ userId: string | null }> = [];
  switch (type) {
    case "product":
      rows = await db
        .select({ userId: schema.orders.userId })
        .from(schema.orders)
        .where(
          and(
            inArray(schema.orders.userId, userIds),
            inArray(schema.orders.status, [...PAID_ORDER_STATES]),
            sql`${schema.orders.items} @> ${JSON.stringify([{ productId: targetId }])}::jsonb`,
          ),
        );
      break;
    case "plan":
      rows = await db
        .select({ userId: schema.subscriptions.userId })
        .from(schema.subscriptions)
        .where(
          and(
            inArray(schema.subscriptions.userId, userIds),
            // The page sells the whole ladder's main plan and what is above it.
            inArray(schema.subscriptions.tier, ROLE_TIERS as ("premium" | "plus")[]),
          ),
        );
      break;
    case "episode":
      rows = await db
        .select({ userId: schema.episodeProgress.userId })
        .from(schema.episodeProgress)
        .where(
          and(
            eq(schema.episodeProgress.episodeId, targetId),
            inArray(schema.episodeProgress.userId, userIds),
          ),
        );
      break;
    case "show":
      rows = await db
        .select({ userId: schema.episodeProgress.userId })
        .from(schema.episodeProgress)
        .innerJoin(schema.episodes, eq(schema.episodes.id, schema.episodeProgress.episodeId))
        .where(
          and(eq(schema.episodes.showId, targetId), inArray(schema.episodeProgress.userId, userIds)),
        );
      break;
    case "vod":
      rows = await db
        .select({ userId: schema.vodProgress.userId })
        .from(schema.vodProgress)
        .where(
          and(eq(schema.vodProgress.vodId, targetId), inArray(schema.vodProgress.userId, userIds)),
        );
      break;
    case "stream":
      rows = await db
        .select({ userId: schema.watchEvents.userId })
        .from(schema.watchEvents)
        .where(
          and(eq(schema.watchEvents.streamId, targetId), inArray(schema.watchEvents.userId, userIds)),
        );
      break;
    case "event":
      rows = await db
        .select({ userId: schema.watchEvents.userId })
        .from(schema.watchEvents)
        .innerJoin(schema.streams, eq(schema.streams.id, schema.watchEvents.streamId))
        .where(
          and(eq(schema.streams.eventId, targetId), inArray(schema.watchEvents.userId, userIds)),
        );
      break;
  }
  const out = new Set(rows.map((r) => r.userId).filter((v): v is string => Boolean(v)));
  // Buying one video is knowing it: the paid access model says who did.
  if (type === "stream" || type === "vod" || type === "episode") {
    for (const id of await buyersAmong({ type, id: targetId }, userIds)) out.add(id);
  }
  return out;
}
