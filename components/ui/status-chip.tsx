import { cn } from "@/lib/utils";

/**
 * The one place a chip or notice gets its colour. Every tone is an opaque fill
 * with text that contrasts it: a see-through tint with pale text reads as glow.
 * Neutral is for information, positive is the brand mint, danger is for errors
 * and destructive actions, warning is only for something that must stand out.
 */
export const CHIP_TONES = {
  neutral: "bg-muted text-foreground",
  positive: "bg-sky-500 text-ink",
  danger: "bg-red-600 text-white",
  warning: "bg-amber-400 text-ink",
} as const;

export type ChipTone = keyof typeof CHIP_TONES;

export function StatusChip({
  tone = "neutral",
  className,
  ...props
}: React.ComponentProps<"span"> & { tone?: ChipTone }) {
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium",
        CHIP_TONES[tone],
        className,
      )}
      {...props}
    />
  );
}

export function Notice({
  tone = "neutral",
  className,
  ...props
}: React.ComponentProps<"div"> & { tone?: ChipTone }) {
  return <div className={cn("rounded-xl p-4 text-sm", CHIP_TONES[tone], className)} {...props} />;
}
