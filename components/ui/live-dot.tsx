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

/** The small "Live" chip used on cards and heroes. */
export function LiveBadge() {
  return (
    <span className="flex items-center gap-1 rounded-md bg-red-500/20 px-2 py-0.5 text-[10px] text-red-400">
      <LiveDot />
      Live
    </span>
  );
}
