import { RatingStar } from "@/components/icons";
import { cn } from "@/lib/utils";

/** A rating drawn as five filled marks. Read out as "4 out of 5". */
export function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span role="img" aria-label={`${value} out of 5`} className={cn("inline-flex gap-0.5", className)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <RatingStar
          key={n}
          aria-hidden
          className={cn("size-4", n <= Math.round(value) ? "text-amber-400" : "text-muted-foreground/30")}
        />
      ))}
    </span>
  );
}

/** The input: five 44px targets, one of which is chosen. */
export function StarPicker({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (rating: number) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Your rating" className="flex">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n} out of 5`}
          disabled={disabled}
          onClick={() => onChange(n)}
          className="flex size-11 items-center justify-center rounded-lg hover:bg-muted focus-visible:outline-2"
        >
          <RatingStar
            aria-hidden
            className={cn("size-7", n <= value ? "text-amber-400" : "text-muted-foreground/30")}
          />
        </button>
      ))}
    </div>
  );
}
