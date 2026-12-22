import type { NextRequest } from "next/server";
import { requireMinRole } from "@/lib/auth/guards";
import { handle, ok } from "@/lib/reviews/http";
import { listReviewsForAdmin } from "@/lib/reviews/service";

export const dynamic = "force-dynamic";

/** GET /api/admin/reviews?status=visible|hidden : the newest 100, for moderators. */
export async function GET(req: NextRequest) {
  const guard = await requireMinRole("moderator");
  if (!guard.ok) return guard.response;
  const status = req.nextUrl.searchParams.get("status");
  return handle(async () =>
    ok(await listReviewsForAdmin(status === "visible" || status === "hidden" ? status : undefined)),
  );
}
