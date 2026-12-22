import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { schema } from "@/lib/db";

/**
 * When the broadcast that is going on air now started. Decided once, used by every path that puts a stream on air
 * (the RTMP publish callback and the reconciler that notices an encoder still publishing).
 *
 * A stream that is still live is the same broadcast: an encoder that drops and reconnects inside the reconnect
 * window publishes again within seconds, and resetting the clock would make "on air 2h" read "on air 4s" after a
 * blip. A stream that is off air is starting a new broadcast, so it gets a new start.
 *
 * Both paths used to keep `startedAt` whenever it was set, which is always after the first broadcast. Every later
 * broadcast of the channel claimed to have started at the first one's time, so two broadcasts could not be told
 * apart, and a replay keyed on the broadcast would have merged them.
 *
 * Written as SQL, not read-then-write, because nginx calls `on_publish` once per rung and the rungs arrive within
 * milliseconds of each other. Inside one UPDATE, Postgres evaluates this against the row as the previous rung's
 * update left it, so the second rung sees the stream already live and keeps the first rung's start.
 */
export function broadcastStartSql(nowIso: string): SQL {
  return sql`CASE WHEN ${schema.streams.isLive} AND ${schema.streams.startedAt} IS NOT NULL THEN ${schema.streams.startedAt} ELSE ${nowIso} END`;
}
