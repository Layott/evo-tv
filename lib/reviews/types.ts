/**
 * The shapes and codes of the Reviews model, safe to import in a browser.
 */

export const TARGET_TYPES = ["show", "episode", "vod", "stream", "event", "product", "plan"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

/** The only id a `plan` review can carry. */
export const PREMIUM_PLAN_ID = "premium";

export const REVIEW_BODY_MAX = 2000;
export const REVIEWS_PAGE_SIZE = 10;

export type ReviewCode =
  | "AUTH_REQUIRED"
  | "VALIDATION_FAILED"
  | "REVIEW_NOT_ELIGIBLE"
  | "REVIEW_EXISTS"
  | "REVIEW_NOT_FOUND"
  | "RATE_LIMITED"
  | "BOT_CHECK_REQUIRED"
  | "BOT_CHECK_FAILED";

export interface ReviewSummary {
  /** To one decimal, or null with no reviews. */
  average: number | null;
  count: number;
  distribution: Record<"1" | "2" | "3" | "4" | "5", number>;
}

export interface ReviewItem {
  id: string;
  rating: number;
  body: string;
  createdAt: string;
  updatedAt: string;
  /** The project knows this person bought, subscribed to or watched the thing. */
  verified: boolean;
  mine: boolean;
  author: { name: string; handle: string | null; image: string | null };
}

export interface ViewerReviewState {
  signedIn: boolean;
  canReview: boolean;
  reason?: ReviewCode;
  mine?: { id: string; rating: number; body: string; hidden: boolean };
}

export interface ReviewPage {
  summary: ReviewSummary;
  items: ReviewItem[];
  nextCursor: string | null;
  viewer: ViewerReviewState;
}
