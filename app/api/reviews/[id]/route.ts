import type { NextRequest } from "next/server";
import { ReviewError } from "@/lib/reviews/errors";
import { handle, ok } from "@/lib/reviews/http";
import { updateReviewSchema } from "@/lib/reviews/schema";
import { deleteReview, ownedReview, updateReview } from "@/lib/reviews/service";
import { requireWriter } from "@/lib/reviews/writer";

type Params = { params: Promise<{ id: string }> };

/** PATCH /api/reviews/[id] : the author only. Anyone else gets the answer a missing id gets (R88). */
export async function PATCH(req: NextRequest, { params }: Params) {
  return handle(async () => {
    const user = await requireWriter();
    const { id } = await params;
    // Ownership before validation, so a write to somebody else's review is a 404 and never a 422.
    await ownedReview(user.id, id);
    const parsed = updateReviewSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ReviewError("VALIDATION_FAILED");
    return ok(await updateReview(user.id, id, parsed.data));
  });
}

/** DELETE /api/reviews/[id] : the author only. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  return handle(async () => {
    const user = await requireWriter({ removing: true });
    const { id } = await params;
    await deleteReview(user.id, id);
    return ok({ deleted: true });
  });
}
