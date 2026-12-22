import "server-only";
import { getCurrentUser } from "@/lib/auth/guards";
import { isChatBlocked } from "@/lib/sanctions";
import { ReviewError } from "./errors";
import { hitReviewWrite } from "./rate-limit";

/**
 * Who is writing, checked the same way for post, edit and delete: signed in,
 * inside the rate limit (R59), and not barred from writing by a sanction.
 */
export async function requireWriter(opts: { removing?: boolean } = {}): Promise<{ id: string }> {
  const user = await getCurrentUser();
  if (!user) throw new ReviewError("AUTH_REQUIRED");
  const limit = await hitReviewWrite(user.id);
  if (!limit.ok) throw new ReviewError("RATE_LIMITED", undefined, limit.retryAfterSec);
  // Somebody barred from the chat may still take their own words down.
  if (!opts.removing && (await isChatBlocked(user.id))) {
    throw new ReviewError("REVIEW_NOT_ELIGIBLE", "Your account cannot post right now.");
  }
  return { id: user.id };
}
