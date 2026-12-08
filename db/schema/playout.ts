import { pgTable, text, integer, index, uniqueIndex, timestamp } from "drizzle-orm/pg-core";

/**
 * Playout keys (owner, 8 December 2026): what lets a program outside the website
 * publish a channel's real schedule and now-airing state, and nobody else.
 *
 * The key itself is shown once at creation and never stored. What is stored is
 * its SHA-256 and a short public prefix used only to find the row quickly, so a
 * database read cannot be turned back into a working key.
 *
 * Owned by lib/playout/keys.ts. Nothing else writes this table.
 */
export const playoutKeys = pgTable(
  "playout_keys",
  {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    /** The public, non-secret part of the key (`evtv_pk_<prefix>_...`). */
    keyPrefix: text("key_prefix").notNull(),
    /** SHA-256 of the whole key, hex. Never returned, never logged. */
    keyHash: text("key_hash").notNull(),
    /** The one channel (streams row) this key may publish to. */
    streamId: text("stream_id").notNull(),
    /** Subset of: schedule, now-airing. */
    scopes: text("scopes").array().$type<string[]>().notNull().default([]),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "string" }),
    lastUsedIp: text("last_used_ip"),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "string" }),
  },
  (t) => [
    uniqueIndex("playout_keys_prefix_idx").on(t.keyPrefix),
    index("playout_keys_stream_idx").on(t.streamId),
  ],
);

/** One published item of a channel's real schedule, replaced window by window. */
export const playoutScheduleItems = pgTable(
  "playout_schedule_items",
  {
    streamId: text("stream_id").notNull(),
    /** The publisher's own id for the item (a uuid in the contract). */
    itemId: text("item_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "string" }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true, mode: "string" }).notNull(),
    title: text("title").notNull(),
    subtitle: text("subtitle").notNull().default(""),
    kind: text("kind", { enum: ["file", "live"] }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
    /** When this programme last changed (the publisher's `updatedAt`, else when we received it). Newest wins. */
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
    /** Tombstone: set when a window replace no longer lists the programme. Every reader ignores these rows. */
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "string" }),
  },
  (t) => [
    // One row per programme: the publisher's item id is stable across publishes.
    uniqueIndex("playout_schedule_items_pk").on(t.streamId, t.itemId),
    index("playout_schedule_items_range_idx").on(t.streamId, t.startsAt),
  ],
);

/**
 * Which stretches of time a channel has published. An empty window still counts
 * as published: it says "nothing airs here", which is different from "nobody
 * has said", and the guide falls back to the weekly grid only for the latter.
 */
export const playoutScheduleWindows = pgTable(
  "playout_schedule_windows",
  {
    id: text("id").primaryKey(),
    streamId: text("stream_id").notNull(),
    fromAt: timestamp("from_at", { withTimezone: true, mode: "string" }).notNull(),
    toAt: timestamp("to_at", { withTimezone: true, mode: "string" }).notNull(),
    itemCount: integer("item_count").notNull().default(0),
    keyId: text("key_id"),
    generator: text("generator"),
    receivedAt: timestamp("received_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (t) => [index("playout_schedule_windows_range_idx").on(t.streamId, t.fromAt, t.toAt)],
);

