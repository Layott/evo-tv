import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { orders } from "./commerce";
import { user } from "./users";

const at = (name: string) => timestamp(name, { withTimezone: true });

/** Owned by lib/discounts/: nothing else reads or writes these two tables. */
export const discountCodes = pgTable(
  "discount_codes",
  {
    id: text("id").primaryKey(),
    /** Always stored in capitals. */
    code: text("code").notNull(),
    kind: text("kind", { enum: ["percent", "fixed"] }).notNull(),
    value: integer("value").notNull(),
    minOrderNgn: integer("min_order_ngn"),
    startsAt: at("starts_at"),
    endsAt: at("ends_at"),
    maxUses: integer("max_uses"),
    maxUsesPerUser: integer("max_uses_per_user"),
    active: boolean("active").notNull().default(true),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("discount_codes_code_uq").on(sql`upper(${t.code})`),
    check("discount_codes_kind_ck", sql`${t.kind} in ('percent', 'fixed')`),
    check("discount_codes_value_ck", sql`${t.value} > 0 and (${t.kind} <> 'percent' or ${t.value} <= 99)`),
  ],
);

export const discountRedemptions = pgTable(
  "discount_redemptions",
  {
    id: text("id").primaryKey(),
    codeId: text("code_id")
      .notNull()
      .references(() => discountCodes.id),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    orderId: text("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    amountOffNgn: integer("amount_off_ngn").notNull(),
    /** Paid after its hold ended, when the code had no use left to give. */
    overLimit: boolean("over_limit").notNull().default(false),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("discount_redemptions_code_order_uq").on(t.codeId, t.orderId),
    index("discount_redemptions_order_idx").on(t.orderId),
  ],
);
