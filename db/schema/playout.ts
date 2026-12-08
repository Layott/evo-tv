import { sql } from "drizzle-orm";
import { pgTable, pgSequence, text, integer, bigint, index, uniqueIndex, primaryKey, timestamp } from "drizzle-orm/pg-core";

/**
 * One counter for every change to a scheduled programme (any channel). A reader
 * holds the highest value it has seen as its cursor, so "what changed since" is
 * `change_seq > cursor`. Gaps are normal and harmless; only the order matters.
 */
export const playoutChangeSeq = pgSequence("playout_change_seq", { startWith: 1, increment: 1 });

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
    /** Subset of: schedule, now-airing, library, sync. */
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
    /** Tombstone: set when a window replace, a sync deletion or an admin delete removed the programme. Every guide reader ignores these rows. */
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "string" }),
    /** The library file this programme plays (`playout_media_files.file_id`), null for a live block or an unknown file. */
    fileId: text("file_id"),
    /** Where in the file playback starts, in milliseconds. */
    inPointMs: integer("in_point_ms").notNull().default(0),
    /** Where playback stops, in milliseconds. 0 means play to the end of the file. */
    outPointMs: integer("out_point_ms").notNull().default(0),
    /** For a live block: one of the scene names the plugin reported (`playout_scenes`). Null otherwise. */
    scene: text("scene"),
    /** Who made this version of the programme: the website's editor or the plugin. */
    origin: text("origin", { enum: ["website", "plugin"] }).notNull().default("plugin"),
    /** Bumped on every change (insert, edit, tombstone). The sync cursor. */
    changeSeq: bigint("change_seq", { mode: "number" })
      .notNull()
      .default(sql`nextval('playout_change_seq')`),
  },
  (t) => [
    // One row per programme: the publisher's item id is stable across publishes.
    uniqueIndex("playout_schedule_items_pk").on(t.streamId, t.itemId),
    index("playout_schedule_items_range_idx").on(t.streamId, t.startsAt),
    index("playout_schedule_items_seq_idx").on(t.streamId, t.changeSeq),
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


/** A folder the operator chose to share from the streaming PC. Only its own name is kept, never a path. */
export const playoutMediaFolders = pgTable(
  "playout_media_folders",
  {
    streamId: text("stream_id").notNull(),
    /** The plugin's id for the folder. */
    folderId: text("folder_id").notNull(),
    label: text("label").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.streamId, t.folderId] })],
);

/**
 * One video the streaming PC can play: its name and length, never the file. A
 * file the PC stops listing is kept with `missing_at` set, so what an admin
 * mapped to a show survives a drive being unplugged. Owned by
 * lib/playout/library-store.ts.
 */
export const playoutMediaFiles = pgTable(
  "playout_media_files",
  {
    streamId: text("stream_id").notNull(),
    /** The plugin's id: sha1 of folderId + "/" + relativePath, lowercase. */
    fileId: text("file_id").notNull(),
    folderId: text("folder_id").notNull(),
    relativePath: text("relative_path").notNull(),
    name: text("name").notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
    modifiedAt: timestamp("modified_at", { withTimezone: true, mode: "string" }),
    /** Set when the latest library no longer lists the file; cleared when it returns. */
    missingAt: timestamp("missing_at", { withTimezone: true, mode: "string" }),
    /** What an admin mapped the file to (the shows CMS tables). All null until mapped. */
    showId: text("show_id"),
    seasonId: text("season_id"),
    episodeId: text("episode_id"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.streamId, t.fileId] }),
    index("playout_media_files_folder_idx").on(t.streamId, t.folderId),
    index("playout_media_files_show_idx").on(t.showId),
  ],
);

/** The OBS scene names the plugin reported, for choosing a live block's scene. */
export const playoutScenes = pgTable(
  "playout_scenes",
  {
    streamId: text("stream_id").notNull(),
    name: text("name").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.streamId, t.name] })],
);
