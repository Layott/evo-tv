"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Trash2 } from "@/components/icons";
import {
  adminAddDestination,
  adminDeleteDestination,
  adminGetRestream,
  adminUpdateDestination,
  adminUpdateStream,
  type RestreamDestination,
} from "@/lib/client";
import { PLATFORMS, PLATFORM_PRESETS, type Platform } from "@/lib/restream/platforms";
import { RUNGS } from "@/lib/video/rungs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/**
 * Restream and server ladder, in a stream's detail sheet.
 *
 * Stream keys are write-only here: the field is blank after saving and the row
 * shows only the last four characters. Surfaces are filled, not outlined.
 */

const STATUS_TEXT: Record<RestreamDestination["lastStatus"], { text: string; tone: string }> = {
  idle: { text: "Waiting for the stream to go live", tone: "text-muted-foreground" },
  starting: { text: "Starting", tone: "text-amber-300" },
  running: { text: "Sending", tone: "text-emerald-400" },
  retrying: { text: "Retrying", tone: "text-amber-300" },
  stopped: { text: "Off", tone: "text-muted-foreground" },
  error: { text: "Error", tone: "text-red-400" },
};

function StatusDot({ status }: { status: RestreamDestination["lastStatus"] }) {
  const color =
    status === "running" ? "bg-emerald-400" : status === "error" ? "bg-red-400" : status === "retrying" || status === "starting" ? "bg-amber-300" : "bg-muted-foreground/50";
  return <span className={`inline-block h-2 w-2 rounded-full ${color}`} aria-hidden />;
}

export function RestreamPanel({ streamId }: { streamId: string }) {
  const qc = useQueryClient();
  const queryKey = React.useMemo(() => ["admin", "restream", streamId], [streamId]);
  const q = useQuery({
    queryKey,
    queryFn: () => adminGetRestream(streamId),
    refetchInterval: 5000,
  });
  const refresh = () => qc.invalidateQueries({ queryKey });
  const fail = (e: Error) => toast.error(e.message || "That did not save");

  const addMut = useMutation({
    mutationFn: (input: Parameters<typeof adminAddDestination>[1]) => adminAddDestination(streamId, input),
    onSuccess: () => {
      toast.success("Destination added");
      refresh();
    },
    onError: fail,
  });
  const updMut = useMutation({
    mutationFn: (a: { id: string; patch: Parameters<typeof adminUpdateDestination>[2]; done?: string }) =>
      adminUpdateDestination(streamId, a.id, a.patch).then((r) => ({ r, done: a.done })),
    onSuccess: ({ done }) => {
      if (done) toast.success(done);
      refresh();
    },
    onError: fail,
  });
  const delMut = useMutation({
    mutationFn: (id: string) => adminDeleteDestination(streamId, id),
    onSuccess: () => {
      toast.success("Destination removed");
      refresh();
    },
    onError: fail,
  });
  const ladderMut = useMutation({
    mutationFn: (patch: { serverLadderEnabled?: boolean; serverLadderRungs?: string[] }) => adminUpdateStream(streamId, patch),
    onSuccess: () => {
      toast.success("Ladder setting saved");
      refresh();
    },
    onError: fail,
  });

  const data = q.data;
  if (q.isLoading) return <div className="rounded-lg bg-card/40 p-4 text-xs text-muted-foreground">Loading restream settings</div>;
  if (!data) return <div className="rounded-lg bg-card/40 p-4 text-xs text-red-400">Could not load restream settings.</div>;
  const rtmp = data.ingestKind === "rtmp";
  const cap = data.capabilities;

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-card/40 p-4">
        <h4 className="text-sm font-semibold text-foreground">Restream</h4>
        <p className="mt-1 text-xs text-muted-foreground">
          Send this broadcast to other platforms as well. The server forwards the stream as it is, with no re-encoding, so each
          destination costs upload bandwidth equal to the source bitrate while it is on.
        </p>
        {!rtmp ? (
          <p className="mt-3 rounded-md bg-background/60 p-3 text-xs text-muted-foreground">
            Restreaming needs the self-hosted RTMP ingest. This stream ingests through {data.ingestKind === "cloudflare" ? "Cloudflare Stream" : "a manual playback URL"}, so there is nothing for the server to forward.
          </p>
        ) : null}

        {!cap.keysStorable ? (
          <p className="mt-3 rounded-md bg-red-500/10 p-3 text-xs text-red-300">
            Restreaming is switched off on this server: it has no key to store stream keys safely (SECRET_BOX_KEY). Nothing can be added until the person who runs the server sets it.
          </p>
        ) : !cap.agentConfigured ? (
          <p className="mt-3 rounded-md bg-amber-500/10 p-3 text-xs text-amber-300">
            The restream relay is not set up on this server (RESTREAM_SECRET is missing), so destinations you add will not send until it is.
          </p>
        ) : !cap.relayRunning ? (
          <p className="mt-3 rounded-md bg-background/60 p-3 text-xs text-muted-foreground">
            The restream relay is not running right now. Destinations are saved and will start sending when it is.
          </p>
        ) : null}

        <div className="mt-3 space-y-2">
          {data.destinations.length === 0 ? (
            <p className="rounded-md bg-background/60 p-3 text-xs text-muted-foreground">No destinations yet. Add one below.</p>
          ) : (
            data.destinations.map((d) => (
              <DestinationRow
                key={d.id}
                d={d}
                busy={updMut.isPending || delMut.isPending}
                onToggle={(enabled) => updMut.mutate({ id: d.id, patch: { enabled } })}
                onReplaceKey={(streamKey) => updMut.mutate({ id: d.id, patch: { streamKey }, done: "Key replaced" })}
                onRemove={() => delMut.mutate(d.id)}
              />
            ))
          )}
        </div>

        <AddDestination
          presets={data.presets}
          busy={addMut.isPending}
          onAdd={(input, reset) => addMut.mutate(input, { onSuccess: reset })}
        />
      </div>

      <div className="rounded-lg bg-card/40 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-semibold text-foreground">Quality ladder made by the server</h4>
            <p className="mt-1 text-xs text-muted-foreground">
              On: the office sends one input to the ingest application and the server makes the sizes below. Off: the office sends each size itself.
              Needs the transcode server to be running.
            </p>
          </div>
          <Switch
            checked={data.ladder.enabled}
            disabled={ladderMut.isPending || (!data.ladder.enabled && !cap.transcoderRunning)}
            onCheckedChange={(v) => ladderMut.mutate({ serverLadderEnabled: v })}
            aria-label="Server makes the quality ladder"
          />
        </div>
        {!data.ladder.enabled && !cap.transcoderRunning ? (
          <p className="mt-3 rounded-md bg-background/60 p-3 text-xs text-muted-foreground">
            The transcode server is not running or cannot reach this site, so this cannot be switched on yet. The encoder keeps sending the sizes as it does now.
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {RUNGS.map((r) => {
            const on = data.ladder.rungs.includes(r.suffix);
            return (
              <button
                key={r.suffix}
                type="button"
                disabled={ladderMut.isPending}
                aria-pressed={on}
                onClick={() => {
                  const next = RUNGS.map((x) => x.suffix).filter((s) => (s === r.suffix ? !on : data.ladder.rungs.includes(s)));
                  if (next.length === 0) {
                    toast.error("Keep at least one size");
                    return;
                  }
                  ladderMut.mutate({ serverLadderRungs: next });
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium ${on ? "bg-blue-500/25 text-blue-100" : "bg-background/60 text-muted-foreground hover:bg-accent"}`}
              >
                {r.label}
                <span className="ml-1.5 text-[10px] opacity-70">{r.videoKbps + r.audioKbps} kbps</span>
              </button>
            );
          })}
        </div>
        {data.ladder.enabled ? (
          <div className="mt-3 rounded-md bg-background/60 p-3 text-xs text-muted-foreground">
            Publish ONE stream, 1080p at about 5 to 6 Mbps with a 2 second keyframe interval, to
            <code className="mx-1 break-all font-mono text-foreground/80">{data.ladder.inputServer}</code>
            with the stream key from Broadcast settings. Not to the live address: the server makes the other sizes.
          </div>
        ) : null}
        <p className="mt-2 text-[11px] text-muted-foreground">
          Every size is one more x264 encode running all day. 720p and 1080p are Premium only for viewers.
        </p>
      </div>
    </div>
  );
}

function DestinationRow({
  d,
  busy,
  onToggle,
  onReplaceKey,
  onRemove,
}: {
  d: RestreamDestination;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onReplaceKey: (key: string) => void;
  onRemove: () => void;
}) {
  const [replacing, setReplacing] = React.useState(false);
  const [key, setKey] = React.useState("");
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const st = STATUS_TEXT[d.lastStatus];
  return (
    <div className="rounded-lg bg-background/60 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium text-foreground">
            <StatusDot status={d.lastStatus} />
            <span className="truncate">{d.label}</span>
            <span className="rounded bg-card px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">{PLATFORM_PRESETS[d.platform].label}</span>
          </div>
          <div className="mt-1 break-all font-mono text-[11px] text-muted-foreground">{d.ingestUrl}</div>
          <div className="mt-1 text-[11px] text-muted-foreground">
            Key <span className="font-mono">{d.keyHint || "saved"}</span>
          </div>
          <div className={`mt-1 text-[11px] ${st.tone}`}>
            {st.text}
            {d.lastError ? <span className="text-red-300">: {d.lastError}</span> : null}
          </div>
        </div>
        <Switch checked={d.enabled} disabled={busy} onCheckedChange={onToggle} aria-label={`Send to ${d.label}`} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {replacing ? (
          <>
            <Input
              type="password"
              autoComplete="off"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="New stream key"
              className="h-8 max-w-xs bg-card text-xs"
            />
            <Button
              size="sm"
              disabled={busy || key.trim().length < 4}
              onClick={() => {
                onReplaceKey(key.trim());
                setKey("");
                setReplacing(false);
              }}
            >
              Save key
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { setKey(""); setReplacing(false); }}>
              Cancel
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" className="bg-card text-foreground hover:bg-accent" onClick={() => setReplacing(true)}>
            Replace key
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          className={confirmRemove ? "bg-red-600 text-white hover:bg-red-500" : "bg-card text-foreground hover:bg-accent"}
          disabled={busy}
          onClick={() => (confirmRemove ? onRemove() : setConfirmRemove(true))}
          onBlur={() => setConfirmRemove(false)}
        >
          <Trash2 className="h-3.5 w-3.5" />
          {confirmRemove ? "Confirm remove" : "Remove"}
        </Button>
      </div>
    </div>
  );
}

function AddDestination({
  presets,
  busy,
  onAdd,
}: {
  presets: Array<{ platform: Platform; label: string; ingestUrl: string; hint: string }>;
  busy: boolean;
  onAdd: (input: { platform: Platform; label: string; ingestUrl: string; streamKey: string }, reset: () => void) => void;
}) {
  const [platform, setPlatform] = React.useState<Platform>("twitch");
  const [label, setLabel] = React.useState("");
  const [url, setUrl] = React.useState(PLATFORM_PRESETS.twitch.ingestUrl);
  const [key, setKey] = React.useState("");
  const preset = presets.find((p) => p.platform === platform) ?? PLATFORM_PRESETS[platform];

  function pick(p: Platform) {
    setPlatform(p);
    // Picking a platform fills its ingest URL; the operator can still edit it.
    setUrl(PLATFORM_PRESETS[p].ingestUrl);
  }

  return (
    <div className="mt-4 space-y-2 rounded-lg bg-background/60 p-3">
      <h5 className="text-xs font-semibold text-foreground">Add a destination</h5>
      <Select value={platform} onValueChange={(v) => pick(v as Platform)}>
        <SelectTrigger className="h-9 bg-card text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {PLATFORMS.map((p) => (
            <SelectItem key={p} value={p}>
              {PLATFORM_PRESETS[p].label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={`Label (default ${PLATFORM_PRESETS[platform].label})`} className="h-9 bg-card text-xs" />
      <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="rtmp://... or rtmps://..." className="h-9 bg-card font-mono text-xs" />
      <Input
        type="password"
        autoComplete="off"
        value={key}
        onChange={(e) => setKey(e.target.value)}
        placeholder="Stream key (saved encrypted, never shown again)"
        className="h-9 bg-card text-xs"
      />
      <p className="text-[11px] text-muted-foreground">{preset.hint}</p>
      <Button
        size="sm"
        disabled={busy || key.trim().length < 4 || url.trim().length === 0}
        onClick={() =>
          onAdd({ platform, label: label.trim(), ingestUrl: url.trim(), streamKey: key.trim() }, () => {
            setKey("");
            setLabel("");
          })
        }
      >
        <Plus className="h-3.5 w-3.5" />
        Add destination
      </Button>
    </div>
  );
}
