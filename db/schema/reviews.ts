import { sql } from "drizzle-orm";
import { pgTable, text, integer, index, uniqueIndex, timestamp, check } from "drizzle-orm/pg-core";
import { user } from "./users";

/**
 * Reviews and ratings (R90, owner, 22 December 2026).
 *
 * One review per person per thing. Owned by lib/reviews/: nothing else writes this table, and every average and
 * count is worked out by lib/reviews/summary.ts from the visible rows here, never stored twice.
 *
 * `target_id` is the record's own id (never its slug), except `plan`, whose only id is "premium".
 */
export const reviews = pgTable(
  "reviews",
  {
    id: text("id").primaryKey(),
    targetType: text("target_type", {
      enum: ["show", "episode", "vod", "stream", "event", "product", "plan"],
    }).notNull(),
    targetId: text("target_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 1 to 5, checked by the database as well as by the schema. */
    rating: integer("rating").notNull(),
    /** Plain text, may be empty: a rating alone is a review. */
    body: text("body").notNull().default(""),
    /** A moderator hides a review; nobody deletes another person's words. */
    status: text("status", { enum: ["visible", "hidden"] }).notNull().default("visible"),
    hiddenReason: text("hidden_reason"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "string" }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("reviews_target_user_uq").on(t.targetType, t.targetId, t.userId),
    index("reviews_target_status_idx").on(t.targetType, t.targetId, t.status),
    check("reviews_rating_range", sql`${t.rating} between 1 and 5`),
  ],
);
