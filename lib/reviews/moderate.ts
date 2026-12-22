import "server-only";
import { writeAudit } from "@/lib/api/audit";
import { setReviewStatus } from "./service";

/**
 * Hide or show a review and write the audit row with both sides. The one door
 * for moderation: the Reviews tab and the report queue both come through here.
 */
export async function moderateReview(
  actor: { id: string; role: string },
  reviewId: string,
  status: "visible" | "hidden",
  reason: string | null,
) {
  const change = await setReviewStatus(reviewId, status, reason);
  await writeAudit({
    actorId: actor.id,
    actorRole: actor.role,
    capability: "community",
    action: status === "hidden" ? "review.hide" : "review.show",
    targetType: "review",
    targetId: reviewId,
    before: change.before,
    after: change.after,
    meta: { reviewTargetType: change.targetType, reviewTargetId: change.targetId },
  });
  return change;
}
