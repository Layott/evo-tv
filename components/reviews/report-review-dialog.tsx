"use client";

import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { REPORT_REASONS, reportReview, type ReportReason } from "@/lib/client";
import { cn } from "@/lib/utils";

/** Report one review. The queue is the same one stream reports land in. */
export function ReportReviewDialog({
  reviewId,
  onClose,
}: {
  reviewId: string | null;
  onClose: () => void;
}) {
  const [reason, setReason] = React.useState<ReportReason | null>(null);
  const [sending, setSending] = React.useState(false);

  React.useEffect(() => setReason(null), [reviewId]);

  async function send() {
    if (!reviewId || !reason) return;
    setSending(true);
    try {
      await reportReview(reviewId, reason);
      toast.success("Report sent. A moderator will look at it.");
      onClose();
    } catch {
      toast.error("Could not send the report. Try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <Dialog open={Boolean(reviewId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Report this review</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            What is wrong with it?
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1">
          {REPORT_REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              aria-pressed={reason === r.value}
              onClick={() => setReason(r.value)}
              className={cn(
                "min-h-11 rounded-lg px-3 py-2.5 text-left text-sm",
                reason === r.value ? "bg-sky-500/25 text-sky-100" : "bg-muted hover:bg-accent",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" className="h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button className="h-11" disabled={!reason || sending} onClick={send}>
            Send report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
