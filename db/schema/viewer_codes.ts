import { pgTable, text, index } from "drizzle-orm/pg-core";
import { user } from "./users";

/**
 * Which account and sign-in a code on the player belongs to. Written by `lib/playback/viewer-code` only.
 * `session_id` has no foreign key on purpose: a session ends long before anybody traces a recording.
 */
export const viewerCodes = pgTable(
  "viewer_codes",
  {
    code: text("code").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: text("session_id").notNull(),
    firstSeenAt: text("first_seen_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
  },
  (t) => [index("viewer_codes_user_idx").on(t.userId)],
);
