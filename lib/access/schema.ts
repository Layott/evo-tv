import { z } from "zod";

import { INCLUDED_FOR, ITEM_TYPES } from "./rules";

/** Server validation for the paid access routes (R69). Prices come in only from an admin. */
export const itemSchema = z.object({
  itemType: z.enum(ITEM_TYPES),
  itemId: z.string().min(1).max(64),
});

const fields = {
  label: z.string().trim().min(1).max(60),
  priceNgn: z.number().int().min(100).max(10_000_000),
  /** Null is access forever. */
  accessDays: z.number().int().min(1).max(3650).nullable(),
  includesReplay: z.boolean(),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(1000),
};

export const createOptionSchema = itemSchema.extend({
  ...fields,
  includesReplay: fields.includesReplay.default(false),
  active: fields.active.default(true),
  sortOrder: fields.sortOrder.default(0),
});

export const patchOptionSchema = z.object(fields).partial().strict();

export const membersSchema = itemSchema.extend({ includedFor: z.enum(INCLUDED_FOR) });

export const buySchema = z.object({ optionId: z.string().min(1).max(64) });
