import { z } from "zod";
import { CODE_PATTERN, normalizeCode } from "./rules";

const naira = z.number().int().min(1).max(100_000_000);
const count = z.number().int().min(1).max(1_000_000);
const when = z.string().datetime({ offset: true }).nullable();

/** What a buyer types. Anything that cannot be a code is refused as unknown. */
export const typedCode = z.string().max(64);

const fields = {
  kind: z.enum(["percent", "fixed"]),
  value: naira,
  minOrderNgn: naira.nullable(),
  startsAt: when,
  endsAt: when,
  maxUses: count.nullable(),
  maxUsesPerUser: count.nullable(),
  active: z.boolean(),
};

export const createDiscountBody = z.object({
  code: z
    .string()
    .max(64)
    .transform(normalizeCode)
    .refine((c) => CODE_PATTERN.test(c), "4 to 32 letters, numbers or hyphens"),
  kind: fields.kind,
  value: fields.value,
  minOrderNgn: fields.minOrderNgn.default(null),
  startsAt: fields.startsAt.default(null),
  endsAt: fields.endsAt.default(null),
  maxUses: fields.maxUses.default(null),
  maxUsesPerUser: fields.maxUsesPerUser.default(1),
  active: fields.active.default(true),
});

/** The code itself never changes: it is printed, posted and in past orders. */
export const updateDiscountBody = z.object(fields).partial();

export type CreateDiscountInput = z.infer<typeof createDiscountBody>;
export type UpdateDiscountInput = z.infer<typeof updateDiscountBody>;

/** Rules that need both fields, checked on the row as it would be saved. */
export function termsProblem(row: {
  kind: "percent" | "fixed";
  value: number;
  startsAt: Date | string | null;
  endsAt: Date | string | null;
}): string | null {
  if (row.kind === "percent" && row.value > 99) return "A percentage is 1 to 99.";
  if (row.startsAt && row.endsAt && new Date(row.endsAt) <= new Date(row.startsAt)) {
    return "The end must be after the start.";
  }
  return null;
}
