import type { NextRequest } from "next/server";
import { requireMinRole } from "@/lib/auth/guards";
import { ReviewError } from "@/lib/reviews/errors";
import { handle, ok } from "@/lib/reviews/http";
import { moderateReview } from "@/lib/reviews/moderate";
import { moderateReviewSchema } from "@/lib/reviews/schema";

/** PATCH /api/admin/reviews/[id] : hide (with a reason) or show. Moderator and above. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireMinRole("moderator");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  return handle(async () => {
    const parsed = moderateReviewSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ReviewError("VALIDATION_FAILED", "Say why it is hidden.");
    const change = await moderateReview(
      { id: guard.user.id, role: guard.role },
      id,
      parsed.data.status,
      parsed.data.reason ?? null,
    );
    return ok({ id, status: change.after.status });
  });
}
