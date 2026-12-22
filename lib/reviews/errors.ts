import type { ReviewCode } from "./types";

export const STATUS_FOR_CODE: Record<ReviewCode, number> = {
  AUTH_REQUIRED: 401,
  VALIDATION_FAILED: 422,
  REVIEW_NOT_ELIGIBLE: 403,
  REVIEW_EXISTS: 409,
  REVIEW_NOT_FOUND: 404,
  RATE_LIMITED: 429,
  BOT_CHECK_REQUIRED: 403,
  BOT_CHECK_FAILED: 403,
};

export const MESSAGE_FOR_CODE: Record<ReviewCode, string> = {
  AUTH_REQUIRED: "Sign in to write a review.",
  VALIDATION_FAILED: "Pick a rating from 1 to 5 and keep the text under 2,000 characters.",
  REVIEW_NOT_ELIGIBLE: "You cannot review this.",
  REVIEW_EXISTS: "You have already reviewed this.",
  REVIEW_NOT_FOUND: "That review was not found.",
  RATE_LIMITED: "Too many changes. Wait a few minutes and try again.",
  BOT_CHECK_REQUIRED: "The browser check did not run. Try again.",
  BOT_CHECK_FAILED: "The browser check did not pass. Try again.",
};

export class ReviewError extends Error {
  constructor(
    readonly code: ReviewCode,
    message: string = MESSAGE_FOR_CODE[code],
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "ReviewError";
  }
}
