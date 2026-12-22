"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { prepareBotCheck } from "@/lib/bot-check/client";
import { REVIEW_BODY_MAX } from "@/lib/reviews/types";
import { StarPicker } from "./stars";

/** Write or edit one review. The words stay in the box when a send fails. */
export function ReviewForm({
  initial,
  submitLabel,
  busy,
  onSubmit,
  onCancel,
}: {
  initial?: { rating: number; body: string };
  submitLabel: string;
  busy: boolean;
  onSubmit: (input: { rating: number; body: string }) => void;
  onCancel?: () => void;
}) {
  const [rating, setRating] = React.useState(initial?.rating ?? 0);
  const [body, setBody] = React.useState(initial?.body ?? "");

  // Posting a new review needs a solved bot check (R68); editing one does not.
  // Fetch the challenge before the tap, so Post review answers at once.
  const isNew = !initial;
  const prepare = React.useCallback(() => {
    if (isNew) prepareBotCheck();
  }, [isNew]);
  React.useEffect(() => prepare(), [prepare]);

  return (
    <form
      className="space-y-3 rounded-2xl bg-card/60 p-4"
      onFocus={prepare}
      onSubmit={(e) => {
        e.preventDefault();
        if (rating > 0) onSubmit({ rating, body: body.trim() });
      }}
    >
      <StarPicker value={rating} onChange={setRating} disabled={busy} />
      <label className="block space-y-1.5">
        <span className="text-xs text-muted-foreground">Your review. Optional.</span>
        <Textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={REVIEW_BODY_MAX}
          className="min-h-24 border-0 bg-muted shadow-none dark:bg-muted"
        />
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" className="h-11 sm:min-w-40" disabled={rating === 0 || busy}>
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" className="h-11" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}
