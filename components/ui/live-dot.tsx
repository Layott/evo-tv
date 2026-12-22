import { cn } from "@/lib/utils";

/**
 * The one live indicator dot. The beat lives in `.live-dot` in globals.css
 * (flat scale and opacity, stopped under prefers-reduced-motion), so a call
 * site only chooses size and colour.
 */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("live-dot inline-block size-1.5 shrink-0 rounded-full bg-red-500", className)}
    />
  );
}

/**
 * The one "LIVE" label: a solid red fill with white text and no dot. It sits in
 * the text row beside a name, never on top of a thumbnail or the player.
 */
export function LiveBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex w-fit shrink-0 items-center rounded-md bg-live px-2 py-0.5 text-[10px] font-medium text-white",
        className,
      )}
    >
      LIVE
    </span>
  );
}
