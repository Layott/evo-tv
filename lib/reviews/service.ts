import "server-only";
import { and, count, desc, eq, inArray, isNull, lt, or } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { emit } from "@/lib/sse/bus";
import { generateId } from "@/lib/api/ids";
import { resolveAvatarUrl } from "@/lib/avatar";
import { log } from "@/lib/log";
import { ReviewError } from "./errors";
import { mayReview, verifiedUsers } from "./eligibility";
import { summarize, summarizeByTarget } from "./summary";
import { describeTarget } from "./targets";
import { notEligibleSentence } from "./words";
import type { CreateReviewInput, UpdateReviewInput } from "./schema";
import {
  REVIEWS_PAGE_SIZE,
  type ReviewItem,
  type ReviewPage,
  type ReviewSummary,
  type TargetType,
  type ViewerReviewState,
} from "./types";

/**
 * The Reviews model (R90). Every read and write of the `reviews` table goes
 * through here; screens ask, and never work out an average or a count.
 */

const t = schema.reviews;

type Row = typeof schema.reviews.$inferSelect;

/** Where a change to the reviews of one thing is announced. */
export function reviewsTopic(type: TargetType, id: string): string {
  return `reviews:${type}:${id}`;
}

function publish(type: TargetType, id: string): void {
  emit(reviewsTopic(type, id), { type: "reviews" });
}

/** Postgres writes "2026-12-22 10:00:00.1+00"; a browser needs ISO 8601. */
function toIso(value: string): string {
  return new Date(value.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")).toISOString();
}

const onThing = (type: TargetType, id: string) => and(eq(t.targetType, type), eq(t.targetId, id));

/** Visible reviews by accounts that still exist: the only ones that count. */
const countable = () => and(eq(t.status, "visible"), isNull(schema.user.deletedAt));
const counted = (type: TargetType, id: string) => and(onThing(type, id), countable());

export async function getSummary(type: TargetType, id: string): Promise<ReviewSummary> {
  const rows = await db
    .select({ rating: t.rating, n: count() })
    .from(t)
    .innerJoin(schema.user, eq(schema.user.id, t.userId))
    .where(counted(type, id))
    .groupBy(t.rating);
  return summarize(rows);
}

/** Averages and counts for many things in one query. A thing nobody reviewed is absent. */
export async function getSummaries(
  type: TargetType,
  ids: readonly string[],
): Promise<Map<string, ReviewSummary>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ targetId: t.targetId, rating: t.rating, n: count() })
    .from(t)
    .innerJoin(schema.user, eq(schema.user.id, t.userId))
    .where(and(eq(t.targetType, type), inArray(t.targetId, [...ids]), countable()))
    .groupBy(t.targetId, t.rating);
  return summarizeByTarget(rows);
}

const authorColumns = {
  review: schema.reviews,
  name: schema.user.name,
  handle: schema.user.handle,
  image: schema.user.image,
  displayName: schema.profiles.displayName,
  avatarUrl: schema.profiles.avatarUrl,
};

type AuthorRow = {
  review: Row;
  name: string;
  handle: string | null;
  image: string | null;
  displayName: string | null;
  avatarUrl: string | null;
};

function toItem(row: AuthorRow, verified: boolean, viewerId: string | null): ReviewItem {
  return {
    id: row.review.id,
    rating: row.review.rating,
    body: row.review.body,
    createdAt: toIso(row.review.createdAt),
    updatedAt: toIso(row.review.updatedAt),
    verified,
    mine: row.review.userId === viewerId,
    author: {
      name: row.displayName || row.name || row.handle || "Viewer",
      handle: row.handle,
      image: resolveAvatarUrl(row.avatarUrl, row.image),
    },
  };
}

function authorQuery() {
  return db
    .select(authorColumns)
    .from(t)
    .innerJoin(schema.user, eq(schema.user.id, t.userId))
    .leftJoin(schema.profiles, eq(schema.profiles.userId, t.userId));
}

export function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}|${id}`).toString("base64url");
}

export function decodeCursor(cursor: string): { createdAt: string; id: string } {
  const [createdAt, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  if (
    !createdAt ||
    !id ||
    !/^\d{4}-\d\d-\d\d[ T][\d:.]+([+-][\d:]+|Z)?$/.test(createdAt) ||
    // The shape is not enough: month 99 would reach the database and answer 500.
    Number.isNaN(Date.parse(createdAt.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")))
  ) {
    throw new ReviewError("VALIDATION_FAILED", "That page of reviews does not exist.");
  }
  return { createdAt, id };
}

async function viewerState(
  type: TargetType,
  id: string,
  viewerId: string | null,
): Promise<ViewerReviewState> {
  if (!viewerId) return { signedIn: false, canReview: false, reason: "AUTH_REQUIRED" };
  const [mine] = await db
    .select()
    .from(t)
    .where(and(onThing(type, id), eq(t.userId, viewerId)))
    .limit(1);
  if (mine) {
    return {
      signedIn: true,
      canReview: false,
      reason: "REVIEW_EXISTS",
      mine: { id: mine.id, rating: mine.rating, body: mine.body, hidden: mine.status === "hidden" },
    };
  }
  const verified = (await verifiedUsers(type, id, [viewerId])).has(viewerId);
  return mayReview(type, verified)
    ? { signedIn: true, canReview: true }
    : { signedIn: true, canReview: false, reason: "REVIEW_NOT_ELIGIBLE" };
}

/** One page, newest first. A thing that does not exist has no reviews to read. */
export async function getReviewPage(input: {
  targetType: TargetType;
  targetId: string;
  viewerId: string | null;
  cursor?: string | null;
}): Promise<ReviewPage> {
  const { targetType, targetId, viewerId, cursor } = input;
  const after = cursor ? decodeCursor(cursor) : null;
  if (!(await describeTarget(targetType, targetId))) {
    throw new ReviewError("REVIEW_NOT_FOUND", "There is nothing here to review.");
  }

  const rows = await authorQuery()
    .where(
      and(
        counted(targetType, targetId),
        after
          ? or(lt(t.createdAt, after.createdAt), and(eq(t.createdAt, after.createdAt), lt(t.id, after.id)))
          : undefined,
      ),
    )
    .orderBy(desc(t.createdAt), desc(t.id))
    .limit(REVIEWS_PAGE_SIZE + 1);

  const page = rows.slice(0, REVIEWS_PAGE_SIZE);
  const last = page[page.length - 1];
  const verified = await verifiedUsers(targetType, targetId, page.map((r) => r.review.userId));

  return {
    summary: await getSummary(targetType, targetId),
    items: page.map((r) => toItem(r, verified.has(r.review.userId), viewerId)),
    nextCursor:
      rows.length > REVIEWS_PAGE_SIZE && last
        ? encodeCursor(last.review.createdAt, last.review.id)
        : null,
    viewer: await viewerState(targetType, targetId, viewerId),
  };
}

async function itemById(id: string, viewerId: string): Promise<ReviewItem> {
  const [row] = await authorQuery().where(eq(t.id, id)).limit(1);
  if (!row) throw new ReviewError("REVIEW_NOT_FOUND");
  const { targetType, targetId, userId } = row.review;
  const verified = await verifiedUsers(targetType, targetId, [userId]);
  return toItem(row, verified.has(userId), viewerId);
}

export async function createReview(userId: string, input: CreateReviewInput): Promise<ReviewItem> {
  const { targetType, targetId, rating, body } = input;
  if (!(await describeTarget(targetType, targetId))) {
    throw new ReviewError("REVIEW_NOT_FOUND", "There is nothing here to review.");
  }
  const state = await viewerState(targetType, targetId, userId);
  if (state.mine) throw new ReviewError("REVIEW_EXISTS");
  if (!state.canReview) {
    throw new ReviewError("REVIEW_NOT_ELIGIBLE", notEligibleSentence(targetType));
  }

  const [created] = await db
    .insert(t)
    .values({ id: generateId("review"), targetType, targetId, userId, rating, body })
    // Two taps at once: the unique index decides, and the second is told so.
    .onConflictDoNothing({ target: [t.targetType, t.targetId, t.userId] })
    .returning({ id: t.id });
  if (!created) throw new ReviewError("REVIEW_EXISTS");

  publish(targetType, targetId);
  return itemById(created.id, userId);
}

/**
 * The author's own row, or the answer a missing id gets (R58, R88). Somebody
 * else's review and no review at all are the same 404.
 */
export async function ownedReview(userId: string, id: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(t)
    .where(and(eq(t.id, id), eq(t.userId, userId)))
    .limit(1);
  if (!row) throw new ReviewError("REVIEW_NOT_FOUND");
  // Deleting and posting again would undo a moderator, so a hidden review stays as it is.
  if (row.status === "hidden") {
    throw new ReviewError(
      "REVIEW_NOT_ELIGIBLE",
      "A moderator has hidden this review, so it cannot be changed.",
    );
  }
  return row;
}

export async function updateReview(
  userId: string,
  id: string,
  patch: UpdateReviewInput,
): Promise<ReviewItem> {
  const row = await ownedReview(userId, id);
  await db
    .update(t)
    .set({
      ...(patch.rating !== undefined ? { rating: patch.rating } : {}),
      ...(patch.body !== undefined ? { body: patch.body } : {}),
      updatedAt: new Date().toISOString(),
    })
    // Still visible at the moment of the write: a moderator may have hidden it since it was read.
    .where(and(eq(t.id, id), eq(t.userId, userId), eq(t.status, "visible")));
  publish(row.targetType, row.targetId);
  return itemById(id, userId);
}

export async function deleteReview(userId: string, id: string): Promise<void> {
  const row = await ownedReview(userId, id);
  const gone = await db
    .delete(t)
    .where(and(eq(t.id, id), eq(t.userId, userId), eq(t.status, "visible")))
    .returning({ id: t.id });
  // Hidden or removed between the read and the delete: answer for what it is now.
  if (gone.length === 0) await ownedReview(userId, id);
  publish(row.targetType, row.targetId);
}

/* ------------------------------------------------------------- moderation */

/** Hide or show. Returns both sides for the audit row the route writes. */
export async function setReviewStatus(
  id: string,
  status: "visible" | "hidden",
  reason: string | null,
) {
  const [row] = await db.select().from(t).where(eq(t.id, id)).limit(1);
  if (!row) throw new ReviewError("REVIEW_NOT_FOUND");
  const before = { status: row.status, hiddenReason: row.hiddenReason };
  const after = { status, hiddenReason: status === "hidden" ? reason : null };
  await db.update(t).set(after).where(eq(t.id, id));
  publish(row.targetType, row.targetId);
  return { before, after, targetType: row.targetType, targetId: row.targetId, userId: row.userId };
}

/** The row a report points at, for the moderation queue and its buttons. */
export async function reviewsByIds(
  ids: string[],
): Promise<Map<string, { body: string; rating: number; userId: string; status: string }>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: t.id, body: t.body, rating: t.rating, userId: t.userId, status: t.status })
    .from(t)
    .where(inArray(t.id, ids));
  return new Map(rows.map((r) => [r.id, r]));
}

export interface AdminReview {
  id: string;
  targetType: TargetType;
  targetTitle: string;
  targetPath: string | null;
  rating: number;
  body: string;
  status: "visible" | "hidden";
  hiddenReason: string | null;
  authorName: string;
  authorHandle: string | null;
  createdAt: string;
}

export async function listReviewsForAdmin(status?: "visible" | "hidden"): Promise<AdminReview[]> {
  const rows = await authorQuery()
    .where(status ? eq(t.status, status) : undefined)
    .orderBy(desc(t.createdAt))
    .limit(100);
  return Promise.all(
    rows.map(async (r) => {
      const target = await describeTarget(r.review.targetType, r.review.targetId);
      return {
        id: r.review.id,
        targetType: r.review.targetType,
        targetTitle: target?.title ?? "No longer on the site",
        targetPath: target?.path ?? null,
        rating: r.review.rating,
        body: r.review.body,
        status: r.review.status,
        hiddenReason: r.review.hiddenReason,
        authorName: r.displayName || r.name || "Viewer",
        authorHandle: r.handle,
        createdAt: toIso(r.review.createdAt),
      };
    }),
  );
}

/** Everything one account wrote, for their data export. */
export async function reviewsByAuthor(userId: string): Promise<Row[]> {
  return db.select().from(t).where(eq(t.userId, userId)).orderBy(desc(t.createdAt));
}

/* ------------------------------------------------------------------ search */

export interface SeoReviews {
  count: number;
  average: number | null;
  items: Array<{ rating: number; body: string; author: string; createdAt: string }>;
}

/**
 * What structured data may say about one thing: stored, visible reviews only.
 * A failed read says nothing rather than breaking the page.
 */
export async function reviewsForSeo(type: TargetType, id: string): Promise<SeoReviews | null> {
  try {
    const summary = await getSummary(type, id);
    if (summary.count === 0) return null;
    const rows = await authorQuery()
      .where(counted(type, id))
      .orderBy(desc(t.createdAt), desc(t.id))
      .limit(5);
    return {
      count: summary.count,
      average: summary.average,
      items: rows.map((r) => ({
        rating: r.review.rating,
        body: r.review.body,
        author: r.displayName || r.name || r.handle || "Viewer",
        createdAt: toIso(r.review.createdAt),
      })),
    };
  } catch (err) {
    log.error("reviews.seo_failed", { error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}
