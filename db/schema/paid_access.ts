import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";

import { user } from "./users";

/**
 * Pay per view (owner, 22 December 2026: "options to add prices for specific livestreams or VODs, that users can pay
 * a one time fee for and either access forever or for like a month. editable options").
 *
 * Owned by lib/access/. Nothing else writes these tables.
 */
export const priceOptions = pgTable(
  "price_options",
  {
    id: text("id").primaryKey(),
    itemType: text("item_type", { enum: ["stream", "vod", "episode"] }).notNull(),
    itemId: text("item_id").notNull(),
    label: text("label").notNull(),
    priceNgn: integer("price_ngn").notNull(),
    /** Null is access forever. */
    accessDays: integer("access_days"),
    /** A live stream option may cover that stream's replays too. */
    includesReplay: boolean("includes_replay").notNull().default(false),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    /** Removed options stay, because purchases point at them. */
    removedAt: text("removed_at"),
  },
  (t) => [
    index("price_options_item_idx").on(t.itemType, t.itemId),
    check("price_options_price_ck", sql`${t.priceNgn} > 0`),
    check("price_options_days_ck", sql`${t.accessDays} is null or ${t.accessDays} > 0`),
  ],
);

/** The one choice made per item rather than per option. */
export const paidItems = pgTable(
  "paid_items",
  {
    itemType: text("item_type", { enum: ["stream", "vod", "episode"] }).notNull(),
    itemId: text("item_id").notNull(),
    /** Who watches without buying: nobody, Premium Plus, or Premium and Premium Plus. Not included by default. */
    includedFor: text("included_for", { enum: ["none", "plus", "premium"] })
      .notNull()
      .default("none"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemType, t.itemId] })],
);

export const itemPurchases = pgTable(
  "item_purchases",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    itemType: text("item_type", { enum: ["stream", "vod", "episode"] }).notNull(),
    itemId: text("item_id").notNull(),
    optionId: text("option_id").notNull(),
    /** What was bought, as it read when it was bought: an edited option never changes a past sale. */
    label: text("label").notNull(),
    priceNgn: integer("price_ngn").notNull(),
    accessDays: integer("access_days"),
    includesReplay: boolean("includes_replay").notNull().default(false),
    reference: text("reference").notNull(),
    provider: text("provider", { enum: ["paystack", "mock"] }).notNull(),
    status: text("status", { enum: ["pending", "paid", "rejected"] })
      .notNull()
      .default("pending"),
    createdAt: text("created_at").notNull(),
    paidAt: text("paid_at"),
    /** Null while unpaid, and for access forever. */
    expiresAt: text("expires_at"),
  },
  (t) => [
    uniqueIndex("item_purchases_reference_uq").on(t.reference),
    index("item_purchases_user_idx").on(t.userId, t.status),
    index("item_purchases_item_idx").on(t.itemType, t.itemId, t.status),
  ],
);
