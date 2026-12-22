"use client";

import { ApiError } from "@/lib/client/_fetch";
import * as React from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Stars } from "@/components/reviews/stars";
import { adminListReviews, adminModerateReview, type AdminReviewRow } from "@/lib/client";
import { StatusBadge } from "./status-badge";
import { timeAgo } from "./utils";

const REFUSALS: Record<number, string> = {
  401: "Sign in again, then try once more.",
  403: "Your role cannot moderate reviews.",
  404: "That review is no longer there.",
  422: "Say why it is hidden.",
};

function refusal(err: unknown): string {
  const known = err instanceof ApiError ? REFUSALS[err.status] : undefined;
  return known ?? "Could not change the review. Try again.";
}

/**
 * Every review on the site, newest first. A moderator hides one with a reason
 * or puts it back; nothing here deletes what somebody wrote.
 */
export function ReviewsPanel() {
  const queryClient = useQueryClient();
  const [filter, setFilter] = React.useState<"all" | "visible" | "hidden">("all");
  const [hiding, setHiding] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");

  const query = useQuery({
    queryKey: ["admin", "reviews", filter],
    queryFn: () => adminListReviews(filter === "all" ? undefined : filter),
  });
  const rows: AdminReviewRow[] = query.data ?? [];

  /**
   * The row changes at once and the server is asked after (R91). A refusal puts
   * the old rows back and says why in plain words.
   */
  async function moderate(id: string, status: "visible" | "hidden", why?: string) {
    const queryKey = ["admin", "reviews"];
    await queryClient.cancelQueries({ queryKey });
    const before = queryClient.getQueriesData<AdminReviewRow[]>({ queryKey });
    queryClient.setQueriesData<AdminReviewRow[]>({ queryKey }, (old) =>
      old?.map((r) =>
        r.id === id ? { ...r, status, hiddenReason: status === "hidden" ? (why ?? null) : null } : r,
      ),
    );
    setHiding(null);
    setReason("");
    try {
      await adminModerateReview(id, status, why);
      toast.success(status === "hidden" ? "Review hidden" : "Review is showing again");
    } catch (err) {
      for (const [key, rows] of before) queryClient.setQueryData(key, rows);
      toast.error(refusal(err));
    } finally {
      void queryClient.invalidateQueries({ queryKey });
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {(["all", "visible", "hidden"] as const).map((f) => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? "default" : "secondary"}
            onClick={() => setFilter(f)}
          >
            {f === "all" ? "All" : f === "visible" ? "Showing" : "Hidden"}
          </Button>
        ))}
      </div>

      {query.isError ? (
        <p className="rounded-xl bg-card/60 p-6 text-center text-sm text-muted-foreground">
          Reviews did not load.
        </p>
      ) : query.isPending ? (
        <p className="rounded-xl bg-card/60 p-6 text-center text-sm text-muted-foreground">
          Loading reviews
        </p>
      ) : rows.length === 0 ? (
        <p className="rounded-xl bg-card/60 p-6 text-center text-sm text-muted-foreground">
          No reviews here.
        </p>
      ) : (
        rows.map((r) => (
          <div key={r.id} className="rounded-xl bg-card/60 p-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <Stars value={r.rating} />
              <span className="font-medium text-foreground">{r.authorName}</span>
              <span>on</span>
              {r.targetPath ? (
                <Link href={r.targetPath} className="text-sky-400 hover:text-sky-300">
                  {r.targetTitle}
                </Link>
              ) : (
                <span>{r.targetTitle}</span>
              )}
              <span>{timeAgo(r.createdAt)}</span>
              {r.status === "hidden" ? (
                <StatusBadge tone="neutral" className="ml-auto">
                  Hidden
                </StatusBadge>
              ) : null}
            </div>
            {r.body ? (
              <p className="mt-2 whitespace-pre-line break-words text-sm text-foreground">{r.body}</p>
            ) : null}
            {r.hiddenReason ? (
              <p className="mt-2 text-xs text-muted-foreground">Reason: {r.hiddenReason}</p>
            ) : null}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {r.status === "hidden" ? (
                <Button size="sm" className="h-11" variant="secondary" onClick={() => moderate(r.id, "visible")}>
                  Show again
                </Button>
              ) : hiding === r.id ? (
                <form
                  className="flex w-full flex-wrap gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (reason.trim()) void moderate(r.id, "hidden", reason.trim());
                  }}
                >
                  <Input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    maxLength={500}
                    placeholder="Why is it hidden?"
                    aria-label="Why is it hidden?"
                    className="min-w-0 flex-1 border-0 bg-muted"
                    autoFocus
                  />
                  <Button type="submit" size="sm" className="h-11" variant="destructive" disabled={!reason.trim()}>
                    Hide it
                  </Button>
                  <Button type="button" size="sm" className="h-11" variant="ghost" onClick={() => setHiding(null)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <Button
                  size="sm"
                  className="h-11"
                  variant="secondary"
                  onClick={() => {
                    setHiding(r.id);
                    setReason("");
                  }}
                >
                  Hide
                </Button>
              )}
            </div>
          </div>
        ))
      )}
    </div>
  );
}
