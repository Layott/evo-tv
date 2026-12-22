"use client";

import { accountIncludes } from "@/lib/plans/model";
import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/ui/user-avatar";
import { useAuth } from "@/components/providers";
import { Edit, Flag, Trash2 } from "@/components/icons";
import {
  editReview,
  fetchReviews,
  liveReviewsUrl,
  postReview,
  removeReview,
} from "@/lib/reviews/client";
import { notEligibleSentence, VERIFIED_LABEL } from "@/lib/reviews/words";
import type { ReviewItem, ReviewPage, ReviewSummary, TargetType } from "@/lib/reviews/types";

import { ReportReviewDialog } from "./report-review-dialog";
import { ReviewForm } from "./review-form";
import { Stars } from "./stars";

/**
 * The reviews of one thing (R90). Asks the Reviews model for everything: the
 * average, the count and who may write are never worked out here.
 */

type Pages = InfiniteData<ReviewPage, string | null>;
type Draft = { rating: number; body: string };

const PENDING_ID = "pending";

/** A fixed zone, so the server and the browser print the same day. */
const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Lagos",
});

export function ReviewsSection({
  targetType,
  targetId,
  title = "Reviews",
  initial,
  refreshPage = false,
}: {
  targetType: TargetType;
  targetId: string;
  title?: string;
  /** The first page, when a server component already has it, so it is in the HTML. */
  initial?: ReviewPage;
  /** Set where the server page prints the rating too, so a change re-renders it. */
  refreshPage?: boolean;
}) {
  const { user, ready, includedTier } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const key = React.useMemo(() => ["reviews", targetType, targetId] as const, [targetType, targetId]);

  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => fetchReviews(targetType, targetId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    initialData: initial ? { pages: [initial], pageParams: [null] } : undefined,
    staleTime: 30_000,
  });

  const refetch = React.useCallback(
    () => void queryClient.invalidateQueries({ queryKey: key }),
    [queryClient, key],
  );

  // Signing in or out changes who may write and which review is yours.
  const signedInAs = ready ? (user?.id ?? null) : undefined;
  const before = React.useRef<string | null | undefined>(undefined);
  React.useEffect(() => {
    if (signedInAs === undefined) return;
    if (before.current !== undefined && before.current !== signedInAs) refetch();
    before.current = signedInAs;
  }, [signedInAs, refetch]);

  // Live: a review posted, edited, hidden or removed anywhere shows here without a reload.
  React.useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(liveReviewsUrl(targetType, targetId));
    const nudge = (event: MessageEvent) => {
      if (typeof event.data === "string" && event.data.includes('"hello"')) return;
      refetch();
      if (refreshPage) router.refresh();
    };
    source.addEventListener("message", nudge);
    return () => {
      source.removeEventListener("message", nudge);
      source.close();
    };
  }, [targetType, targetId, refetch, refreshPage, router]);

  const [editing, setEditing] = React.useState(false);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  const [reporting, setReporting] = React.useState<string | null>(null);
  /** Kept so a refused post leaves the words in the box. */
  const [draft, setDraft] = React.useState<Draft | undefined>(undefined);

  /** Show the change at once and hand back how to undo it (R91). */
  async function optimistic(change: (page: ReviewPage, index: number) => ReviewPage) {
    await queryClient.cancelQueries({ queryKey: key });
    const previous = queryClient.getQueryData<Pages>(key);
    if (previous) {
      queryClient.setQueryData<Pages>(key, { ...previous, pages: previous.pages.map(change) });
    }
    return { previous };
  }

  function rollBack(error: Error, context?: { previous?: Pages }) {
    if (context?.previous) queryClient.setQueryData(key, context.previous);
    toast.error(error.message);
  }

  const post = useMutation({
    mutationFn: (input: Draft) => postReview({ targetType, targetId, ...input }),
    onMutate: (input) => {
      setDraft(input);
      const now = new Date().toISOString();
      return optimistic((page, index) =>
        index === 0
          ? {
              ...page,
              items: [
                {
                  id: PENDING_ID,
                  ...input,
                  createdAt: now,
                  updatedAt: now,
                  verified: false,
                  mine: true,
                  author: {
                    name: user?.displayName ?? "You",
                    handle: user?.handle ?? null,
                    image: user?.avatarUrl ?? null,
                  },
                },
                ...page.items,
              ],
              viewer: { signedIn: true, canReview: false, reason: "REVIEW_EXISTS" },
            }
          : page,
      );
    },
    onSuccess: () => setDraft(undefined),
    onError: (error, _input, context) => rollBack(error, context),
    onSettled: refetch,
  });

  const edit = useMutation({
    mutationFn: ({ id, ...input }: Draft & { id: string }) => editReview(id, input),
    onMutate: ({ id, ...input }) => {
      setEditing(false);
      return optimistic((page) => ({
        ...page,
        items: page.items.map((item) => (item.id === id ? { ...item, ...input } : item)),
        viewer: page.viewer.mine
          ? { ...page.viewer, mine: { ...page.viewer.mine, ...input } }
          : page.viewer,
      }));
    },
    onError: (error, _input, context) => rollBack(error, context),
    onSettled: refetch,
  });

  const remove = useMutation({
    mutationFn: (id: string) => removeReview(id),
    onMutate: (id) => {
      setConfirmingDelete(false);
      return optimistic((page) => ({
        ...page,
        items: page.items.filter((item) => item.id !== id),
        viewer: { signedIn: true, canReview: true },
      }));
    },
    onError: (error, _id, context) => rollBack(error, context),
    onSettled: refetch,
  });

  const first = query.data?.pages[0];
  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const viewer = first?.viewer;
  const mine = viewer?.mine;

  return (
    <section aria-label={title} className="mt-10 space-y-4">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>

      {query.isError && !first ? (
        <div className="rounded-2xl bg-card/60 p-4 text-sm text-muted-foreground">
          <p>Reviews did not load.</p>
          <Button variant="secondary" className="mt-3 h-11" onClick={() => query.refetch()}>
            Try again
          </Button>
        </div>
      ) : !first ? (
        <div aria-busy="true" aria-label="Loading reviews" className="space-y-3">
          <Skeleton className="h-24 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      ) : (
        <>
          {first.summary.count > 0 ? (
            <Summary summary={first.summary} />
          ) : items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No reviews yet</p>
          ) : null}

          {items.length > 0 ? (
            <ul className="space-y-3">
              {items.map((item) => (
                <li key={item.id} className="rounded-2xl bg-card/60 p-4">
                  <ReviewRow
                    item={item}
                    targetType={targetType}
                    onReport={viewer?.signedIn && !item.mine ? () => setReporting(item.id) : undefined}
                  />
                </li>
              ))}
            </ul>
          ) : null}

          {query.hasNextPage ? (
            <Button
              variant="secondary"
              className="h-11"
              disabled={query.isFetchingNextPage}
              onClick={() => query.fetchNextPage()}
            >
              Show more reviews
            </Button>
          ) : null}

          {viewer && !viewer.signedIn ? (
            <Button asChild className="h-11">
              <Link href={`/login?next=${encodeURIComponent(pathname ?? "/")}`}>
                Sign in to write a review
              </Link>
            </Button>
          ) : mine?.hidden ? (
            <p className="text-sm text-muted-foreground">A moderator has hidden your review.</p>
          ) : mine ? (
            editing ? (
              <ReviewForm
                initial={mine}
                submitLabel="Save changes"
                busy={edit.isPending}
                onSubmit={(input) => edit.mutate({ id: mine.id, ...input })}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-1 text-sm text-muted-foreground">Your review:</span>
                <Stars value={mine.rating} />
                <Button variant="secondary" className="h-11" onClick={() => setEditing(true)}>
                  <Edit className="size-4" /> Edit
                </Button>
                {confirmingDelete ? (
                  <>
                    <Button variant="destructive" className="h-11" onClick={() => remove.mutate(mine.id)}>
                      Yes, delete it
                    </Button>
                    <Button variant="ghost" className="h-11" onClick={() => setConfirmingDelete(false)}>
                      Keep it
                    </Button>
                  </>
                ) : (
                  <Button variant="ghost" className="h-11" onClick={() => setConfirmingDelete(true)}>
                    <Trash2 className="size-4" /> Delete
                  </Button>
                )}
              </div>
            )
          ) : viewer?.canReview ? (
            <ReviewForm
              // Remounts after a refused post, with the words put back.
              key={post.isError ? "retry" : "new"}
              initial={draft}
              submitLabel="Post review"
              busy={post.isPending}
              onSubmit={(input) => post.mutate(input)}
            />
          ) : viewer?.reason === "REVIEW_NOT_ELIGIBLE" ? (
            <p className="text-sm text-muted-foreground">
              {notEligibleSentence(targetType)}{" "}
              {targetType === "plan" && !accountIncludes(includedTier, "premium") ? (
                <Link href="/upgrade" className="font-medium text-sky-400 hover:text-sky-300">
                  See Premium
                </Link>
              ) : null}
            </p>
          ) : null}
        </>
      )}

      <ReportReviewDialog reviewId={reporting} onClose={() => setReporting(null)} />
    </section>
  );
}

function Summary({ summary }: { summary: ReviewSummary }) {
  return (
    <div className="grid gap-4 rounded-2xl bg-card/60 p-4 sm:grid-cols-[auto_minmax(0,18rem)] sm:justify-start sm:gap-10">
      <div>
        <p className="text-4xl font-bold tabular-nums text-foreground">{summary.average?.toFixed(1)}</p>
        <Stars value={summary.average ?? 0} className="mt-1" />
        <p className="mt-1 text-xs text-muted-foreground">
          {summary.count === 1 ? "1 review" : `${summary.count} reviews`}
        </p>
      </div>
      <ul className="space-y-1.5 self-center">
        {(["5", "4", "3", "2", "1"] as const).map((star) => (
          <li key={star} className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="w-3 tabular-nums">{star}</span>
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-rating"
                style={{ width: `${(summary.distribution[star] / summary.count) * 100}%` }}
              />
            </span>
            <span className="w-6 text-right tabular-nums">{summary.distribution[star]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Text is rendered as text: what somebody typed is never read as markup. */
function ReviewRow({
  item,
  targetType,
  onReport,
}: {
  item: ReviewItem;
  targetType: TargetType;
  onReport?: () => void;
}) {
  return (
    <article>
      <div className="flex items-center gap-3">
        <UserAvatar
          src={item.author.image ?? ""}
          name={item.author.name}
          handle={item.author.handle ?? undefined}
          seed={item.id}
          decorative
          className="size-9 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-foreground">{item.author.name}</p>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Stars value={item.rating} />
            <span className="text-xs text-muted-foreground">
              {DAY.format(new Date(item.createdAt))}
            </span>
            {item.verified ? (
              <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-foreground/80">
                {VERIFIED_LABEL[targetType]}
              </span>
            ) : null}
          </div>
        </div>
        {onReport ? (
          <button
            type="button"
            onClick={onReport}
            aria-label={`Report the review by ${item.author.name}`}
            className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Flag className="size-4" />
          </button>
        ) : null}
      </div>
      {item.body ? (
        <p className="mt-3 whitespace-pre-line break-words text-sm leading-relaxed text-foreground/80">
          {item.body}
        </p>
      ) : null}
    </article>
  );
}
