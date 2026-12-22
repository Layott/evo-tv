import type { NextRequest } from "next/server";
import { sseStream } from "@/lib/sse/bus";
import { ReviewError } from "@/lib/reviews/errors";
import { fail } from "@/lib/reviews/http";
import { targetSchema } from "@/lib/reviews/schema";
import { reviewsTopic } from "@/lib/reviews/service";

/**
 * GET /api/sse/reviews?targetType=&targetId= : a nudge whenever the reviews of
 * one thing change. It carries no review text; the page refetches.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const target = targetSchema.safeParse({
    targetType: req.nextUrl.searchParams.get("targetType"),
    targetId: req.nextUrl.searchParams.get("targetId"),
  });
  if (!target.success) return fail(new ReviewError("VALIDATION_FAILED"));
  const topic = reviewsTopic(target.data.targetType, target.data.targetId);
  return new Response(sseStream(topic, () => ({ type: "hello" })), {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
