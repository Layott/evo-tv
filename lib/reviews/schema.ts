import { z } from "zod";
import { REVIEW_BODY_MAX, TARGET_TYPES } from "./types";

/** Every review input is parsed here (R69): type, length, format. */

export const targetSchema = z.object({
  targetType: z.enum(TARGET_TYPES),
  targetId: z.string().trim().min(1).max(128),
});

const rating = z.number().int().min(1).max(5);
const body = z.string().trim().max(REVIEW_BODY_MAX);

export const createReviewSchema = targetSchema.extend({
  rating,
  body: body.default(""),
});

export const updateReviewSchema = z
  .object({ rating: rating.optional(), body: body.optional() })
  .refine((v) => v.rating !== undefined || v.body !== undefined, { message: "Nothing to change" });

export const moderateReviewSchema = z
  .object({
    status: z.enum(["visible", "hidden"]),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.status === "visible" || Boolean(v.reason), { message: "Say why it is hidden" });

export type CreateReviewInput = z.infer<typeof createReviewSchema>;
export type UpdateReviewInput = z.infer<typeof updateReviewSchema>;
