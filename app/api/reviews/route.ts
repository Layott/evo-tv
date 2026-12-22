import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/guards";
import { BOT_CHECK_HEADER, BOT_CHECK_MESSAGES, verifyBotCheck } from "@/lib/bot-check";
import { ReviewError } from "@/lib/reviews/errors";
import { handle, ok } from "@/lib/reviews/http";
import { createReviewSchema, targetSchema } from "@/lib/reviews/schema";
import { createReview, getReviewPage } from "@/lib/reviews/service";
import { requireWriter } from "@/lib/reviews/writer";

export const dynamic = "force-dynamic";

/** GET /api/reviews?targetType=&targetId=&cursor= : public, newest first, 10 a page. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const params = req.nextUrl.searchParams;
    const target = targetSchema.safeParse({
      targetType: params.get("targetType"),
      targetId: params.get("targetId"),
    });
    if (!target.success) throw new ReviewError("VALIDATION_FAILED", "Say what the reviews are for.");
    const cursor = params.get("cursor");
    if (cursor && cursor.length > 200) throw new ReviewError("VALIDATION_FAILED");
    const user = await getCurrentUser();
    return ok(await getReviewPage({ ...target.data, viewerId: user?.id ?? null, cursor }));
  });
}

/** POST /api/reviews : one review per person per thing, behind the bot check (R68). */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const user = await requireWriter();
    const bot = await verifyBotCheck(req.headers.get(BOT_CHECK_HEADER));
    if (!bot.ok) throw new ReviewError(bot.code, BOT_CHECK_MESSAGES[bot.code]);
    const parsed = createReviewSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ReviewError("VALIDATION_FAILED");
    return ok(await createReview(user.id, parsed.data), 201);
  });
}
