"use client";

import { cn } from "@/lib/utils";
import { CHIP_TONES } from "@/components/ui/status-chip";

type Tone = "emerald" | "amber" | "red" | "blue" | "neutral";

/**
 * The admin names for the shared chip tones. The fills live in one place,
 * components/ui/status-chip.tsx.
 */
const tones: Record<Tone, string> = {
  emerald: CHIP_TONES.positive,
  amber: CHIP_TONES.warning,
  red: CHIP_TONES.danger,
  blue: CHIP_TONES.neutral,
  neutral: CHIP_TONES.neutral,
};

export function StatusBadge({
  tone = "neutral",
  children,
  className,
  dot,
}: {
  tone?: Tone;
  children: React.ReactNode;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium",
        tones[tone],
        className,
      )}
    >
      {dot ? (
        <span
          // Flat dot in the colour of the text on the fill.
          className="h-1.5 w-1.5 rounded-full bg-current"
        />
      ) : null}
      {children}
    </span>
  );
}
