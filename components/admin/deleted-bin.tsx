"use client";

import * as React from "react";
import { toast } from "sonner";

import { RotateCcw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { deletedLabel } from "@/lib/admin/soft-delete";
import { cn } from "@/lib/utils";

/**
 * The one way every admin list shows and undoes a soft delete.
 *
 * Streams, videos and clips each had a restore endpoint, and each list hid it
 * somewhere different (a status dropdown option, a switch called "Include
 * pulled"). These pieces are the same everywhere now: a "Deleted (N)" chip next
 * to the list, a "Deleted 3 hours ago" line and a Restore button on the row,
 * and an Undo on the toast that confirms a delete.
 */

/** Filled chip, no ring. Selected is the stronger fill. */
export function DeletedChip({
  count,
  active,
  onToggle,
}: {
  count: number;
  active: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onToggle}
      className={cn(
        "inline-flex h-9 items-center rounded-full px-4 text-sm font-medium",
        active
          ? "bg-sky-600 text-white"
          : "bg-card text-muted-foreground hover:text-foreground",
      )}
    >
      Deleted ({count})
    </button>
  );
}

/** "Deleted 3 hours ago", in the red that already means removed. */
export function DeletedMarker({
  deletedAt,
  className,
}: {
  deletedAt: string | null | undefined;
  className?: string;
}) {
  if (!deletedAt) return null;
  return (
    <span className={cn("text-xs font-medium text-red-400", className)}>
      {deletedLabel(deletedAt)}
    </span>
  );
}

/** Restore, right on the row. Stops the click so a clickable row stays closed. */
export function RestoreButton({
  onRestore,
  pending,
  label = "Restore",
}: {
  onRestore: () => void;
  pending?: boolean;
  label?: string;
}) {
  return (
    <Button
      type="button"
      size="sm"
      className="bg-sky-600 text-white hover:bg-sky-500"
      disabled={pending}
      onClick={(e) => {
        e.stopPropagation();
        onRestore();
      }}
    >
      <RotateCcw className="h-3.5 w-3.5" />
      {label}
    </Button>
  );
}

/**
 * The toast that confirms a delete, with an Undo that restores it.
 *
 * Long enough to reach on a phone. `undo` is the same restore call the row
 * button makes, so Undo is audited exactly like a restore.
 */
export function toastDeleted(message: string, undo: () => void) {
  toast.success(message, {
    duration: 10_000,
    action: { label: "Undo", onClick: undo },
  });
}
