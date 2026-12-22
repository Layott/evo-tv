"use client";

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

  async function moderate(id: string, status: "visible" | "hidden", why?: string) {
    try {
      await adminModerateReview(id, status, why);
      toast.success(status === "hidden" ? "Review hidden" : "Review is showing again");
      setHiding(null);
      setReason("");
      void queryClient.invalidateQueries({ queryKey: ["admin", "reviews"] });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not change the review");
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
                <Button size="sm" variant="secondary" onClick={() => moderate(r.id, "visible")}>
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
                  <Button type="submit" size="sm" variant="destructive" disabled={!reason.trim()}>
                    Hide it
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setHiding(null)}>
                    Cancel
                  </Button>
                </form>
              ) : (
                <Button
                  size="sm"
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
