import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  primaryKey,
  index,
  uniqueIndex,
  doublePrecision,
} from "drizzle-orm/pg-core";
import { user } from "./users";
import { streams } from "./streaming";

/**
 * Watch parties. Owned by lib/parties/: nothing else writes these tables.
 *
 * A party plays one thing (a live channel, a video or an episode). The address is the opaque `token`, never the id.
 * For a recording the row carries the host's playback state so somebody joining late starts where the host is.
 */
export const parties = pgTable(
  "parties",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    hostUserId: text("host_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The invite link. Null only on rows made before 0065, which are ended. */
    token: text("token"),
    targetType: text("target_type", { enum: ["stream", "vod", "episode"] }),
    targetId: text("target_id"),
    /** Unused since 0065, kept so the old column is not dropped under a running release. */
    streamId: text("stream_id").references(() => streams.id, {
      onDelete: "set null",
    }),
    maxMembers: integer("max_members").notNull().default(20),
    isPrivate: boolean("is_private").notNull().default(false),
    inviteCode: text("invite_code"),
    playing: boolean("playing").notNull().default(false),
    positionSec: doublePrecision("position_sec").notNull().default(0),
    /** When `positionSec` was true. */
    stateAt: timestamp("state_at", { withTimezone: true, mode: "string" }),
    /** Rises with every host action, so a late frame never rewinds a guest. */
    stateSeq: integer("state_seq").notNull().default(0),
    /** When the host was last connected. A party nobody hosts ends itself. */
    hostSeenAt: timestamp("host_seen_at", { withTimezone: true, mode: "string" }),
    startedAt: timestamp("started_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true, mode: "string" }),
  },
  (t) => [
    index("parties_host_idx").on(t.hostUserId),
    index("parties_invite_idx").on(t.inviteCode),
    uniqueIndex("parties_token_uq").on(t.token),
  ],
);

export const partyMembers = pgTable(
  "party_members",
  {
    partyId: text("party_id")
      .notNull()
      .references(() => parties.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
    leftAt: timestamp("left_at", { withTimezone: true, mode: "string" }),
    /** Set when the host removes somebody. They cannot come back to this party. */
    removedAt: timestamp("removed_at", { withTimezone: true, mode: "string" }),
  },
  (t) => [
    primaryKey({ columns: [t.partyId, t.userId] }),
    index("party_members_user_idx").on(t.userId),
  ],
);

/** Party chat. Append-only; broadcast on `party:<id>:chat`. */
export const partyMessages = pgTable(
  "party_messages",
  {
    id: text("id").primaryKey(),
    partyId: text("party_id")
      .notNull()
      .references(() => parties.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    isSystem: boolean("is_system").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("party_messages_party_created_idx").on(t.partyId, t.createdAt),
  ],
);
