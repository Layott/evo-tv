import { pgTable, text, integer, real, boolean, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { user } from "./users";

/**
 * Restream watch. Written by `lib/restream-watch/` only.
 *
 * No address is kept: `ip_hash` is salted, and the network is kept as its number and owner's name.
 */

/** One row per place video is being pulled from: an account (or nobody), an address and a client. */
export const restreamActivity = pgTable(
  "restream_activity",
  {
    key: text("key").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    ipHash: text("ip_hash").notNull(),
    userAgent: text("user_agent").notNull().default(""),
    asn: integer("asn"),
    asOrg: text("as_org"),
    country: text("country"),
    firstSeenAt: text("first_seen_at").notNull(),
    /** Start of the unbroken run that `last_seen_at` belongs to. */
    runStartedAt: text("run_started_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    /** Players saying they are playing (seat and watch heartbeats). */
    playerBeats: integer("player_beats").notNull().default(0),
    /** Master playlist requests. */
    masterRequests: integer("master_requests").notNull().default(0),
    /** Video segment requests, read from the edge log. */
    segmentRequests: integer("segment_requests").notNull().default(0),
  },
  (t) => [
    index("restream_activity_user_idx").on(t.userId),
    index("restream_activity_ip_idx").on(t.ipHash),
    index("restream_activity_seen_idx").on(t.lastSeenAt),
  ],
);

export interface RestreamFlagDetail {
  accountName?: string | null;
  email?: string | null;
  viewerCode?: string | null;
  networks: string[];
  userAgents: string[];
  minutes: number;
}

/** A source the alarm thinks may be feeding a restream. `subject` is `user:<id>` or `ip:<hash>`. */
export const restreamFlags = pgTable(
  "restream_flags",
  {
    subject: text("subject").primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    score: integer("score").notNull(),
    reasons: jsonb("reasons").$type<string[]>().notNull(),
    detail: jsonb("detail").$type<RestreamFlagDetail>().notNull(),
    status: text("status", { enum: ["open", "dismissed", "actioned"] })
      .notNull()
      .default("open"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    alertedAt: text("alerted_at"),
  },
  (t) => [index("restream_flags_status_idx").on(t.status, t.lastSeenAt)],
);

/** An event or a live channel an admin asked to have watched, and when. */
export const restreamWatches = pgTable("restream_watches", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: ["event", "stream"] }).notNull(),
  targetId: text("target_id").notNull(),
  label: text("label").notNull(),
  /** Null on a stream watch: watched whenever that channel is live. */
  startsAt: text("starts_at"),
  endsAt: text("ends_at"),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: text("created_at").notNull(),
});

export const restreamKeywords = pgTable(
  "restream_keywords",
  {
    id: text("id").primaryKey(),
    term: text("term").notNull(),
    kind: text("kind", { enum: ["game", "tournament", "team", "player", "show", "brand"] }).notNull(),
    lastSearchedAt: text("last_searched_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("restream_keywords_term_uq").on(t.term)],
);

/** Somebody else's live stream or post that may be ours. */
export const restreamSuspects = pgTable(
  "restream_suspects",
  {
    id: text("id").primaryKey(),
    platform: text("platform", { enum: ["youtube", "twitch", "telegram"] }).notNull(),
    externalId: text("external_id").notNull(),
    url: text("url").notNull(),
    title: text("title").notNull().default(""),
    channelName: text("channel_name").notNull().default(""),
    /** The search word or rule that found it. */
    foundBy: text("found_by").notNull().default(""),
    /** Best picture match against our feed, 0 to 1. Null when there was nothing to compare. */
    score: real("score"),
    theirImage: text("their_image"),
    ourImage: text("our_image"),
    ourFrameAt: text("our_frame_at"),
    status: text("status", { enum: ["open", "match", "not_ours"] })
      .notNull()
      .default("open"),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    alertedAt: text("alerted_at"),
    decidedBy: text("decided_by").references(() => user.id, { onDelete: "set null" }),
    decidedAt: text("decided_at"),
  },
  (t) => [
    uniqueIndex("restream_suspects_external_uq").on(t.platform, t.externalId),
    index("restream_suspects_status_idx").on(t.status, t.lastSeenAt),
  ],
);

/** Pictures of our own feed from the last few minutes, to compare against. */
export const restreamFrames = pgTable(
  "restream_frames",
  {
    id: text("id").primaryKey(),
    streamId: text("stream_id").notNull(),
    capturedAt: text("captured_at").notNull(),
    /** The matcher's grayscale pixels, base64. */
    gray: text("gray").notNull(),
    preview: text("preview").notNull(),
  },
  (t) => [index("restream_frames_captured_idx").on(t.capturedAt)],
);

/** Small facts the watchers remember between runs: quota used, when each last ran, where the log was read to. */
export const restreamState = pgTable("restream_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: text("updated_at").notNull(),
});
