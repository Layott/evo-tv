import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { and, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireMinRole } from "@/lib/auth/guards";
import { reviewsByIds } from "@/lib/reviews/service";

const querySchema = z.object({
  status: z.enum(["open", "resolved", "dismissed"]).optional(),
  targetType: z
    .enum(["stream", "vod", "clip", "user", "chat_message", "party", "review"])
    .optional(),
  category: z
    .enum([
      "spam",
      "abuse",
      "copyright",
      "illegal",
      "csam",
      "impersonation",
      "other",
    ])
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /api/admin/reports
 *
 * List content reports. Moderator+ can view. Default returns `open` reports
 * ordered newest-first. Filter via ?status= / ?category= / ?targetType=.
 */
export async function GET(req: NextRequest) {
  const guard = await requireMinRole("moderator");
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }
  const { status, targetType, category, limit, offset } = parsed.data;

  const filters: SQL[] = [];
  if (status) filters.push(eq(schema.contentReports.status, status));
  else filters.push(eq(schema.contentReports.status, "open"));
  if (targetType) filters.push(eq(schema.contentReports.targetType, targetType));
  if (category) filters.push(eq(schema.contentReports.category, category));

  const whereClause = and(...filters);

  const [rows, totalRow] = await Promise.all([
    db
      .select()
      .from(schema.contentReports)
      .where(whereClause)
      .orderBy(desc(schema.contentReports.createdAt))
      .limit(limit)
      .offset(offset),
    db
      .select({ value: count() })
      .from(schema.contentReports)
      .where(whereClause),
  ]);

  // Enrichment: for every chat_message report in this page, fetch the
  // referenced chat row so the moderation UI can quote the body inline.
  const chatTargetIds = rows
    .filter((r) => r.targetType === "chat_message")
    .map((r) => r.targetId);

  // `streamId` is null for a message reported under a recording.
  let chatBodies: Record<string, { body: string; streamId: string | null; userId: string }> = {};
  if (chatTargetIds.length > 0) {
    const chatRows = await db
      .select({
        id: schema.chatMessages.id,
        body: schema.chatMessages.body,
        streamId: schema.chatMessages.streamId,
        userId: schema.chatMessages.userId,
      })
      .from(schema.chatMessages)
      .where(inArray(schema.chatMessages.id, chatTargetIds));
    chatBodies = Object.fromEntries(
      chatRows.map((c) => [
        c.id,
        { body: c.body, streamId: c.streamId, userId: c.userId },
      ]),
    );
  }

  const reviewRows = await reviewsByIds(
    rows.filter((r) => r.targetType === "review").map((r) => r.targetId),
  );

  const reports = rows.map((r) => {
    const review = r.targetType === "review" ? reviewRows.get(r.targetId) : undefined;
    return {
      ...r,
      targetPreview:
        r.targetType === "chat_message"
          ? (chatBodies[r.targetId] ?? null)
          : review
            ? { body: `${review.rating} out of 5. ${review.body}`, streamId: null, userId: review.userId }
            : null,
    };
  });

  return NextResponse.json({
    reports,
    total: totalRow[0]?.value ?? 0,
    limit,
    offset,
  });
}
