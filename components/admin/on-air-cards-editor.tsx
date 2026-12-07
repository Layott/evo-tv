"use client";

import * as React from "react";

import { ArrowDown, ArrowUp, Plus, X } from "@/components/icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { MediaUpload } from "@/components/admin/media-upload";
import { LowerThird, UpNextCard } from "@/components/stream/channel-overlays";
import {
  LIMITS,
  OVERLAY_STYLES,
  UP_NEXT_STYLES,
  UP_NEXT_FINAL_SEC,
  lowerThirdOffsets,
  upNextOffsets,
  type LowerThirdMode,
  type LowerThirdSettings,
  type OnAirCards,
  type OverlayStyle,
  type UpNextSettings,
  type UpNextStyle,
} from "@/lib/channel-breaks-shape";

/**
 * The two on-air cards, edited as one value.
 *
 * Used for the channel's settings and for a single stream's own settings, so
 * the two cannot drift apart: it takes an `OnAirCards` and hands one back, and
 * knows nothing about where it is stored. The previews draw with the same two
 * components the player uses, so what is chosen here is what goes out.
 */

/** What each layout looks like in a sentence, so the list can be read. */
export const LOWER_THIRD_LABELS: Record<OverlayStyle, string> = {
  bar: "Bar: full width strip",
  slab: "Slab: time block then name",
  ticker: "Ticker: one line in brand colour",
  plate: "Plate: carries the poster",
  stack: "Stack: on now, then up next",
};

export const UP_NEXT_LABELS: Record<UpNextStyle, string> = {
  centre: "Centre: name and time only",
  band: "Band: artwork with a solid band",
  split: "Split: words left, artwork right",
  countdown: "Countdown: a clock that runs",
  lineup: "Line-up: the next four",
};

/** The words the preview stands in with, so the layout can be judged. */
const PREVIEW = {
  title: "NEED FOR SPEED",
  subtitle: "Apex Legends",
  startLabel: "07:00",
  nowTitle: "Uncut and Uncensored",
  durationMin: 120,
  pillar: "esports",
  lineup: [
    { startLabel: "07:00", title: "NEED FOR SPEED" },
    { startLabel: "09:00", title: "EAFC" },
    { startLabel: "11:00", title: "OgTegs: OG Vibes & Victory Runs" },
    { startLabel: "12:00", title: "Breakfast Show with Jeremiah" },
  ],
};

function clamp(value: string, min: number, max: number): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function NumberField({
  id,
  label,
  hint,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <div>
      <Label htmlFor={id} className="text-sm">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(clamp(e.target.value, min, max))}
        className="mt-1"
      />
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function SegButton({
  on,
  disabled,
  onClick,
  children,
}: {
  on: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={
        on
          ? "rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
          : "rounded-md bg-card px-3 py-1.5 text-xs text-muted-foreground hover:bg-accent disabled:opacity-50"
      }
    >
      {children}
    </button>
  );
}

/**
 * The ordered list an operator builds. Rows can be moved with the arrow
 * buttons, which are real buttons and work from the keyboard. The same design
 * may be added again. The number on each row is the order it goes up in.
 */
function DesignOrder<T extends string>({
  idPrefix,
  all,
  labels,
  designs,
  disabled,
  selected,
  onSelect,
  onChange,
}: {
  idPrefix: string;
  all: readonly T[];
  labels: Record<T, string>;
  designs: T[];
  disabled: boolean;
  selected: number;
  onSelect: (i: number) => void;
  onChange: (next: T[]) => void;
}) {
  const move = (from: number, to: number) => {
    if (to < 0 || to >= designs.length) return;
    const next = [...designs];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item!);
    onChange(next);
    onSelect(to);
  };
  const remove = (i: number) => {
    onChange(designs.filter((_, idx) => idx !== i));
    onSelect(Math.max(0, Math.min(selected, designs.length - 2)));
  };

  return (
    <div className="space-y-2">
      <Label className="text-sm">Designs, in the order they go up</Label>
      {designs.length === 0 ? (
        <p className="rounded-md bg-card px-3 py-2 text-xs text-muted-foreground">
          No designs yet. Add at least one below, or this card has nothing to show.
        </p>
      ) : (
        <ol className="space-y-1.5">
          {designs.map((design, i) => (
            <li
              key={`${i}-${design}`}
              className={
                i === selected
                  ? "flex items-center gap-2 rounded-md bg-accent px-2 py-1.5"
                  : "flex items-center gap-2 rounded-md bg-card px-2 py-1.5"
              }
            >
              <span className="w-5 shrink-0 text-center text-xs font-semibold text-muted-foreground">
                {i + 1}
              </span>
              <button
                type="button"
                onClick={() => onSelect(i)}
                disabled={disabled}
                aria-label={`Preview number ${i + 1}, ${labels[design]}`}
                className="min-w-0 flex-1 truncate text-left text-sm text-foreground"
              >
                {labels[design]}
              </button>
              <button
                type="button"
                onClick={() => move(i, i - 1)}
                disabled={disabled || i === 0}
                aria-label={`Move number ${i + 1} up`}
                className="rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30"
              >
                <ArrowUp className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => move(i, i + 1)}
                disabled={disabled || i === designs.length - 1}
                aria-label={`Move number ${i + 1} down`}
                className="rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-30"
              >
                <ArrowDown className="size-4" />
              </button>
              <button
                type="button"
                onClick={() => remove(i)}
                disabled={disabled}
                aria-label={`Remove number ${i + 1}`}
                className="rounded p-1 text-muted-foreground hover:bg-accent"
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="text-xs text-muted-foreground">
        {designs.length > 1
          ? "Each time the card goes up it uses the next one. After the last, it starts again from number 1."
          : "With one design it is the same every time. Add more to vary it."}
      </p>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Add a design">
        {all.map((design) => (
          <button
            key={design}
            id={`${idPrefix}-add-${design}`}
            type="button"
            disabled={disabled || designs.length >= LIMITS.designs.max}
            onClick={() => {
              onChange([...designs, design]);
              onSelect(designs.length);
            }}
            className="inline-flex items-center gap-1 rounded-md bg-card px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-accent disabled:opacity-50"
          >
            <Plus className="size-3" />
            {labels[design]}
          </button>
        ))}
      </div>
    </div>
  );
}

function CardHeader({
  id,
  title,
  blurb,
  enabled,
  onToggle,
}: {
  id: string;
  title: string;
  blurb: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <h4 className="text-sm font-semibold text-foreground">{title}</h4>
        <p className="mt-0.5 max-w-[60ch] text-xs text-muted-foreground">{blurb}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Label htmlFor={id} className="text-sm">
          {enabled ? "On" : "Off"}
        </Label>
        <Switch
          id={id}
          checked={enabled}
          onCheckedChange={onToggle}
          aria-label={`${title} on or off`}
        />
      </div>
    </div>
  );
}

function LowerThirdPanel({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: LowerThirdSettings;
  onChange: (next: LowerThirdSettings) => void;
}) {
  const [selected, setSelected] = React.useState(0);
  const off = !value.enabled;
  const set = <K extends keyof LowerThirdSettings>(k: K, v: LowerThirdSettings[K]) =>
    onChange({ ...value, [k]: v });
  const shown = value.designs[Math.min(selected, value.designs.length - 1)];

  return (
    <div className="space-y-4 rounded-xl bg-muted/30 p-4">
      <CardHeader
        id={`${idPrefix}-lt-on`}
        title="Lower third"
        blurb="A small card at the bottom of the picture saying what is on and what is next."
        enabled={value.enabled}
        onToggle={(v) => set("enabled", v)}
      />

      <div className={off ? "space-y-4 opacity-60" : "space-y-4"}>
        <div className="space-y-2">
          <Label className="text-sm">How often it goes up</Label>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["perProgramme", "Times per programme"],
                ["everyMinutes", "Every few minutes"],
              ] as [LowerThirdMode, string][]
            ).map(([mode, label]) => (
              <SegButton
                key={mode}
                on={value.mode === mode}
                disabled={off}
                onClick={() => set("mode", mode)}
              >
                {label}
              </SegButton>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {value.mode === "perProgramme" ? (
              <NumberField
                id={`${idPrefix}-lt-times`}
                label="Times per programme"
                hint="Spread evenly through each programme, using its length from the schedule."
                value={value.times}
                min={LIMITS.lowerThirdTimes.min}
                max={LIMITS.lowerThirdTimes.max}
                disabled={off}
                onChange={(n) => set("times", n)}
              />
            ) : (
              <NumberField
                id={`${idPrefix}-lt-every`}
                label="Minutes between appearances"
                hint="On a clock, whatever is on."
                value={value.everyMin}
                min={LIMITS.lowerThirdEveryMin.min}
                max={LIMITS.lowerThirdEveryMin.max}
                disabled={off}
                onChange={(n) => set("everyMin", n)}
              />
            )}
            <NumberField
              id={`${idPrefix}-lt-dur`}
              label="How long it stays"
              hint="seconds"
              value={value.durationSec}
              min={LIMITS.lowerThirdDurationSec.min}
              max={LIMITS.lowerThirdDurationSec.max}
              disabled={off}
              onChange={(n) => set("durationSec", n)}
            />
          </div>
          {value.mode === "perProgramme" ? (
            <p className="text-xs text-muted-foreground">
              {(() => {
                const at = lowerThirdOffsets(value.times, 3600, value.durationSec);
                return at.length === 0
                  ? "A 60 minute programme would get none with these settings."
                  : `For a 60 minute programme it goes up ${at.length === 1 ? "once" : `${at.length} times`}, at ${at
                      .map((s) => Math.round(s / 60))
                      .join(", ")} minutes in.`;
              })()}{" "}
              Programmes too short to fit them all get fewer, and a programme with no length in the schedule gets none.
            </p>
          ) : null}
        </div>

        <DesignOrder
          idPrefix={`${idPrefix}-lt`}
          all={OVERLAY_STYLES}
          labels={LOWER_THIRD_LABELS}
          designs={value.designs}
          disabled={off}
          selected={selected}
          onSelect={setSelected}
          onChange={(d) => set("designs", d)}
        />

        <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
          {value.url ? (
            // eslint-disable-next-line @next/next/no-img-element -- operator artwork
            <img
              src={value.url}
              alt=""
              className="absolute inset-0 h-full w-full object-cover opacity-70"
            />
          ) : null}
          {shown ? (
            <LowerThird
              key={shown}
              style={shown}
              copy={{ ...PREVIEW, templateUrl: value.url || undefined }}
            />
          ) : (
            <p className="absolute inset-0 grid place-items-center text-xs text-white/60">
              Add a design to see it here
            </p>
          )}
        </div>

        <MediaUpload
          label="Artwork behind it (optional)"
          value={value.url}
          onChange={(url) => set("url", url)}
          kind="image"
          folder="overlays"
          hint="Wide strip, transparent PNG"
        />
      </div>
    </div>
  );
}

function UpNextPanel({
  idPrefix,
  value,
  onChange,
}: {
  idPrefix: string;
  value: UpNextSettings;
  onChange: (next: UpNextSettings) => void;
}) {
  const [selected, setSelected] = React.useState(0);
  const off = !value.enabled;
  const set = <K extends keyof UpNextSettings>(k: K, v: UpNextSettings[K]) =>
    onChange({ ...value, [k]: v });
  const shown = value.designs[Math.min(selected, value.designs.length - 1)];
  const offsets = upNextOffsets(value.times, value.leadMin * 60, value.holdSec);

  const when = (sec: number) =>
    sec % 60 === 0 ? `${sec / 60} min` : sec > 60 ? `${Math.floor(sec / 60)} min ${sec % 60} s` : `${sec} s`;

  return (
    <div className="space-y-4 rounded-xl bg-muted/30 p-4">
      <CardHeader
        id={`${idPrefix}-un-on`}
        title="Full-screen card"
        blurb="A card that takes the whole picture shortly before a programme starts, announcing it."
        enabled={value.enabled}
        onToggle={(v) => set("enabled", v)}
      />

      <div className={off ? "space-y-4 opacity-60" : "space-y-4"}>
        <div className="grid gap-3 sm:grid-cols-3">
          <NumberField
            id={`${idPrefix}-un-times`}
            label="Times before each programme"
            hint="1 to 4"
            value={value.times}
            min={LIMITS.upNextTimes.min}
            max={LIMITS.upNextTimes.max}
            disabled={off}
            onChange={(n) => set("times", n)}
          />
          <NumberField
            id={`${idPrefix}-un-lead`}
            label="First one, minutes before"
            hint="minutes"
            value={value.leadMin}
            min={LIMITS.upNextLeadMin.min}
            max={LIMITS.upNextLeadMin.max}
            disabled={off}
            onChange={(n) => set("leadMin", n)}
          />
          <NumberField
            id={`${idPrefix}-un-hold`}
            label="How long each one holds"
            hint="seconds"
            value={value.holdSec}
            min={LIMITS.upNextHoldSec.min}
            max={LIMITS.upNextHoldSec.max}
            disabled={off}
            onChange={(n) => set("holdSec", n)}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {offsets.length === 0
            ? "This would never fit before a programme. Lower the hold time or raise the lead."
            : `It goes up ${offsets.length === 1 ? "once" : `${offsets.length} times`}: ${offsets
                .map((o) => `${when(o)} before`)
                .join(", then ")} the programme starts.${
                value.times > 1 ? ` The last one is ${UP_NEXT_FINAL_SEC} seconds out.` : ""
              }`}
        </p>

        <DesignOrder
          idPrefix={`${idPrefix}-un`}
          all={UP_NEXT_STYLES}
          labels={UP_NEXT_LABELS}
          designs={value.designs}
          disabled={off}
          selected={selected}
          onSelect={setSelected}
          onChange={(d) => set("designs", d)}
        />

        <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
          {shown ? (
            <UpNextCard
              key={shown}
              style={shown}
              secondsToStart={252}
              copy={{ ...PREVIEW, templateUrl: value.url || undefined }}
            />
          ) : (
            <p className="absolute inset-0 grid place-items-center text-xs text-white/60">
              Add a design to see it here
            </p>
          )}
        </div>

        <MediaUpload
          label="Artwork behind it (optional)"
          value={value.url}
          onChange={(url) => set("url", url)}
          kind="image"
          folder="overlays"
          hint="16:9, 1920 by 1080"
        />
      </div>
    </div>
  );
}

export function OnAirCardsEditor({
  idPrefix,
  value,
  onChange,
}: {
  /** Keeps element ids unique when two editors could be on one page. */
  idPrefix: string;
  value: OnAirCards;
  onChange: (next: OnAirCards) => void;
}) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <LowerThirdPanel
        idPrefix={idPrefix}
        value={value.lowerThird}
        onChange={(lowerThird) => onChange({ ...value, lowerThird })}
      />
      <UpNextPanel
        idPrefix={idPrefix}
        value={value.upNext}
        onChange={(upNext) => onChange({ ...value, upNext })}
      />
    </div>
  );
}
