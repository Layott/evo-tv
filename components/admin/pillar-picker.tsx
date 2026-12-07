"use client";

import * as React from "react";

import { PILLARS, PILLAR_LABELS, togglePillar, type Pillar } from "@/lib/pillars";

/**
 * Choose any number of pillars for a programme (none, one, or several).
 *
 * Three toggle chips, filled muted when off and a stronger fill with the
 * primary text colour when on. No ring, no outline: the state is the fill.
 * Nothing chosen means "No pillar", which is a real answer (the programme is
 * none of the three and shows under Everything only), so there is no extra
 * "None" chip to fall out of step with the list.
 *
 * The names and the order come from `lib/pillars.ts`, the one place that
 * decides them.
 */
export function PillarPicker({
  value,
  onChange,
  id,
  disabled,
}: {
  value: readonly Pillar[];
  onChange: (next: Pillar[]) => void;
  /** Id for the group, so a `<Label htmlFor>` can name it. */
  id?: string;
  disabled?: boolean;
}) {
  return (
    <div
      id={id}
      role="group"
      aria-label="Pillars"
      className="flex flex-wrap items-center gap-2"
    >
      {PILLARS.map((p) => {
        const on = value.includes(p);
        return (
          <button
            key={p}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onChange(togglePillar(value, p))}
            className={[
              "rounded-md px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50",
              on
                ? "bg-primary font-semibold text-primary-foreground"
                : "bg-muted text-muted-foreground hover:bg-muted/70 hover:text-foreground",
            ].join(" ")}
          >
            {PILLAR_LABELS[p]}
          </button>
        );
      })}
      {value.length === 0 ? (
        <span className="text-sm text-muted-foreground">No pillar</span>
      ) : null}
    </div>
  );
}
