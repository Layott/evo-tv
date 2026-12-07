"use client";

import * as React from "react";
import { toast } from "sonner";
import { Loader2 } from "@/components/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { OnAirCardsEditor } from "@/components/admin/on-air-cards-editor";
import {
  LIMITS,
  type ChannelBreaks,
  type OnAirCards,
} from "@/lib/channel-breaks-shape";

/**
 * The rhythm of the always-on channel, in one card.
 *
 * Three parts, in the order a viewer meets them: ad breaks, the filler that
 * covers a dropped feed, and the on-air cards. The on-air cards can be set for
 * the whole channel or for one stream, through the same editor.
 */

const CHANNEL = "__channel__";

interface StreamRow {
  id: string;
  title: string;
  isMainChannel: boolean;
  isLive: boolean;
  hasOwnSettings: boolean;
}

interface StreamSettings {
  override: OnAirCards | null;
  effective: ChannelBreaks;
}

function cards(from: ChannelBreaks): OnAirCards {
  return structuredClone({ lowerThird: from.lowerThird, upNext: from.upNext });
}

export function ChannelBreaksCard() {
  const qc = useQueryClient();
  const [draft, setDraft] = React.useState<ChannelBreaks | null>(null);
  const [scope, setScope] = React.useState<string>(CHANNEL);

  const { data } = useQuery({
    queryKey: ["admin", "channel-breaks"],
    queryFn: async (): Promise<ChannelBreaks> => {
      const res = await fetch("/api/admin/channel-breaks", { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
  });

  const { data: streams } = useQuery({
    queryKey: ["admin", "channel-breaks", "streams"],
    queryFn: async (): Promise<StreamRow[]> => {
      const res = await fetch("/api/admin/channel-breaks/streams", { credentials: "include" });
      if (!res.ok) throw new Error(String(res.status));
      return ((await res.json()) as { streams: StreamRow[] }).streams;
    },
  });

  React.useEffect(() => {
    if (data && !draft) setDraft(data);
  }, [data, draft]);

  const save = useMutation({
    mutationFn: async (next: ChannelBreaks) => {
      const res = await fetch("/api/admin/channel-breaks", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: () => {
      toast.success("Channel settings saved");
      void qc.invalidateQueries({ queryKey: ["admin", "channel-breaks"] });
    },
    onError: () => toast.error("Could not save the channel settings"),
  });

  if (!draft) {
    return (
      <div className="mb-6 rounded-2xl bg-card/40 p-5">
        <p className="text-sm text-muted-foreground">Loading channel breaks…</p>
      </div>
    );
  }

  const set = <K extends keyof ChannelBreaks>(key: K, value: ChannelBreaks[K]) =>
    setDraft({ ...draft, [key]: value });

  const clampTo = (v: string, r: { min: number; max: number }) =>
    Math.max(r.min, Math.min(r.max, Math.round(Number(v)) || r.min));

  return (
    <div className="mb-6 space-y-6 rounded-2xl bg-card/40 p-5">
      <div>
        <h2 className="text-base font-semibold text-foreground">Channel breaks</h2>
        <p className="mt-0.5 max-w-[70ch] text-sm text-muted-foreground">
          The always-on channel plays one programme after another. Three extras can
          appear around the programmes, and each has its own settings on this page.
        </p>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-xl bg-muted/30 p-3">
            <dt className="font-semibold text-foreground">Ad breaks</dt>
            <dd className="mt-1 text-muted-foreground">
              Every so many minutes a short video ad takes the screen, then the
              programme comes back where it is live. The ads are the ones set up
              with the <strong>Channel break</strong> placement further down this
              page. Example: with 20 minutes and 30 seconds, at 20 minutes past
              there is a 30 second ad, then back to the programme.
            </dd>
          </div>
          <div className="rounded-xl bg-muted/30 p-3">
            <dt className="font-semibold text-foreground">On-air cards</dt>
            <dd className="mt-1 text-muted-foreground">
              Graphics that say what is on and what is next. A small lower third
              at the bottom, and a full-screen card just before a programme
              starts. Choose how many times, which designs, and in what order.
            </dd>
          </div>
          <div className="rounded-xl bg-muted/30 p-3">
            <dt className="font-semibold text-foreground">Filler</dt>
            <dd className="mt-1 text-muted-foreground">
              If the live feed stops, the ads set up with the{" "}
              <strong>Filler</strong> placement play on a loop until it comes
              back, so viewers see something moving instead of a black screen.
              It has its own switch and works even when ad breaks are off.
            </dd>
          </div>
        </dl>
        <p className="mt-3 max-w-[70ch] text-sm text-muted-foreground">
          Anyone on a paid plan never sees ad breaks or filler ads. Test with a free
          account. Ad breaks and filler apply to the whole channel. The on-air cards
          can also be set for one stream.
        </p>
      </div>

      {/* Ad breaks */}
      <section className="space-y-4" aria-labelledby="ad-breaks-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id="ad-breaks-heading" className="text-sm font-semibold text-foreground">
              Ad breaks
            </h3>
            <p className="mt-0.5 max-w-[60ch] text-xs text-muted-foreground">
              Off means no ad breaks at all. The on-air cards and the filler below
              have their own switches and are not affected.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="breaks-enabled" className="text-sm">
              {draft.enabled ? "On" : "Off"}
            </Label>
            <Switch
              id="breaks-enabled"
              checked={draft.enabled}
              onCheckedChange={(v) => set("enabled", v)}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="adIntervalMin" className="text-sm">
              Minutes between ad breaks
            </Label>
            <Input
              id="adIntervalMin"
              type="number"
              min={LIMITS.adIntervalMin.min}
              max={LIMITS.adIntervalMin.max}
              value={draft.adIntervalMin}
              disabled={!draft.enabled}
              onChange={(e) => set("adIntervalMin", clampTo(e.target.value, LIMITS.adIntervalMin))}
              className="mt-1"
            />
            <p className="mt-1 text-xs text-muted-foreground">0 means no breaks</p>
          </div>
          <div>
            <Label htmlFor="adMaxSec" className="text-sm">
              Longest an ad may hold the screen
            </Label>
            <Input
              id="adMaxSec"
              type="number"
              min={LIMITS.adMaxSec.min}
              max={LIMITS.adMaxSec.max}
              value={draft.adMaxSec}
              disabled={!draft.enabled}
              onChange={(e) => set("adMaxSec", clampTo(e.target.value, LIMITS.adMaxSec))}
              className="mt-1"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              seconds, then the programme returns whatever the file does
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/*
            Not disabled with the ad switch.

            Covering an outage is not advertising on a schedule, and gating it
            behind the master switch meant an operator with a filler creative
            uploaded and breaks off got a black rectangle when the feed died.
          */}
          <Switch
            id="filler-on-drop"
            checked={draft.fillerOnDrop}
            onCheckedChange={(v) => set("fillerOnDrop", v)}
          />
          <Label htmlFor="filler-on-drop" className="text-sm">
            Cover a dropped feed with filler
            <span className="ml-1 text-xs text-muted-foreground">
              (works even with ad breaks off)
            </span>
          </Label>
        </div>
      </section>

      {/* On-air cards */}
      <section className="space-y-4" aria-labelledby="on-air-heading">
        <div>
          <h3 id="on-air-heading" className="text-sm font-semibold text-foreground">
            On-air cards
          </h3>
          <p className="mt-0.5 max-w-[70ch] text-xs text-muted-foreground">
            What the channel says on screen. The words come from the schedule: the
            programme name from the show, the second line from the slot, the time
            from the grid. Nothing is written per show.
          </p>
        </div>

        <div className="max-w-md space-y-1.5">
          <Label htmlFor="on-air-scope" className="text-sm">
            Settings for
          </Label>
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger id="on-air-scope" className="w-full bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={CHANNEL}>Whole channel (every stream by default)</SelectItem>
              {(streams ?? []).map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.title}
                  {s.isMainChannel ? " (main channel)" : ""}
                  {s.hasOwnSettings ? " (own settings)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            A stream uses the channel settings unless you give it its own.
          </p>
        </div>

        {scope === CHANNEL ? (
          <>
            <OnAirCardsEditor
              idPrefix="channel"
              value={cards(draft)}
              onChange={(next) => setDraft({ ...draft, ...next })}
            />
            <Button
              onClick={() => save.mutate(draft)}
              disabled={save.isPending}
              className="bg-sky-500 text-ink hover:bg-sky-500/90"
            >
              {save.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
              Save channel settings
            </Button>
          </>
        ) : (
          <StreamOnAir
            key={scope}
            streamId={scope}
            stream={(streams ?? []).find((s) => s.id === scope)}
            channelCards={data ? cards(data) : cards(draft)}
          />
        )}
      </section>

      {scope === CHANNEL ? null : (
        <Button
          variant="secondary"
          onClick={() => save.mutate(draft)}
          disabled={save.isPending}
        >
          {save.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
          Save ad breaks and filler
        </Button>
      )}
    </div>
  );
}

/** One stream's own on-air cards, or "use the channel settings". */
function StreamOnAir({
  streamId,
  stream,
  channelCards,
}: {
  streamId: string;
  stream: StreamRow | undefined;
  /** The saved channel cards, used as the starting point for a new override. */
  channelCards: OnAirCards;
}) {
  const qc = useQueryClient();
  const [own, setOwn] = React.useState<OnAirCards | null | undefined>(undefined);

  const { data, isPending, isError } = useQuery({
    queryKey: ["admin", "channel-breaks", "stream", streamId],
    queryFn: async (): Promise<StreamSettings> => {
      const res = await fetch(`/api/admin/channel-breaks/streams/${encodeURIComponent(streamId)}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
  });

  React.useEffect(() => {
    if (data && own === undefined) setOwn(data.override);
  }, [data, own]);

  const save = useMutation({
    mutationFn: async (override: OnAirCards | null) => {
      const res = await fetch(`/api/admin/channel-breaks/streams/${encodeURIComponent(streamId)}`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ override }),
      });
      if (!res.ok) throw new Error(await res.text());
      return res.json();
    },
    onSuccess: () => {
      toast.success("Stream settings saved");
      void qc.invalidateQueries({ queryKey: ["admin", "channel-breaks"] });
    },
    onError: () => toast.error("Could not save the stream settings"),
  });

  if (isPending || own === undefined) {
    return <p className="text-sm text-muted-foreground">Loading this stream…</p>;
  }
  if (isError) {
    return <p className="text-sm text-muted-foreground">Could not load this stream. Try again.</p>;
  }

  const useChannel = own === null;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Switch
          id={`use-channel-${streamId}`}
          checked={useChannel}
          onCheckedChange={(v) => setOwn(v ? null : structuredClone(channelCards))}
        />
        <Label htmlFor={`use-channel-${streamId}`} className="text-sm">
          Use the channel settings
        </Label>
      </div>

      {stream && !stream.isMainChannel ? (
        <p className="max-w-[70ch] rounded-md bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          This is not the main channel. The cards are drawn from the programme
          schedule, which only the main channel has today, so they will not show on
          this stream yet. The settings are saved for when they do.
        </p>
      ) : null}

      {own === null ? (
        <p className="max-w-[70ch] rounded-md bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
          This stream follows the channel settings, so a change there reaches it
          too. Switch this off to give it its own lower third and full-screen card.
          Ad breaks and the filler stay channel-wide.
        </p>
      ) : (
        <OnAirCardsEditor idPrefix={`stream-${streamId}`} value={own} onChange={setOwn} />
      )}

      <Button
        onClick={() => save.mutate(own)}
        disabled={save.isPending}
        className="bg-sky-500 text-ink hover:bg-sky-500/90"
      >
        {save.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
        Save for this stream
      </Button>
    </div>
  );
}
