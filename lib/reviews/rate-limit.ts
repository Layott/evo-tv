import "server-only";
import { hitShared, type RateResult } from "@/lib/rate-limit";

/** 5 review writes (post, edit, delete) per person per 10 minutes (R59). */
export const REVIEW_WRITE_LIMIT = 5;
export const REVIEW_WINDOW_MS = 10 * 60_000;

export async function hitReviewWrite(userId: string): Promise<RateResult> {
  return hitShared(`reviews:writes:${userId}`, REVIEW_WRITE_LIMIT, REVIEW_WINDOW_MS);
}
