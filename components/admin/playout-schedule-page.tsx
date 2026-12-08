"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { ChevronLeft, ChevronRight, Copy, Edit, Plus, Trash2 } from "@/components/icons";
import { PageHeader } from "@/components/admin/page-header";
import { HowTo } from "@/components/admin/how-to";
import { StatusBadge } from "@/components/admin/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiGet, apiSend } from "@/lib/client/_fetch";
import { defaultNextStart, playedMs } from "@/lib/playout/editor";
import { addDays, channelDay, channelTimeToIso, clockInChannel, formatDuration, parseDuration } from "@/lib/playout/format";

/**
 * Channel schedule: one channel day at a time, built from the PC's library.
 * Whatever is saved here goes to the plugin through the changes feed and to the
 * public guide at once. A day that lists programmes here replaces the weekly
 * rotation for that day; "Use the weekly rotation" hands it back.
 */

interface FileView {
  fileId: string;
  name: string;
  durationMs: number;
  missing: boolean;
  showTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
}
interface Item {
  id: string;
  start: string;
  end: string;
  title: string;
  subtitle: string;
  kind: "file" | "live";
  fileId: string | null;
  inPointMs: number;
  outPointMs: number;
  scene: string | null;
  origin: "website" | "plugin";
  file: FileView | null;
}
interface Day {
  channel: { id: string; name: string };
  channels: { id: string; name: string; isMain: boolean }[];
  dayStart: string;
  dayEnd: string;
  scenes: string[];
  items: Item[];
}

const todayKey = () => channelDay(new Date().toISOString());

function fileLine(f: FileView): string {
  const bits = [f.showTitle, f.seasonNumber != null && f.episodeNumber != null ? `S${f.seasonNumber}E${f.episodeNumber}` : null, f.episodeTitle].filter(Boolean);
  return bits.length ? bits.join(" ") : f.name;
}

export function PlayoutSchedulePage() {
  const qc = useQueryClient();
  const [streamId, setStreamId] = React.useState("");
  const [date, setDate] = React.useState(todayKey);
  const key = ["admin", "playout-schedule", streamId, date] as const;
  const q = useQuery({
    queryKey: key,
    queryFn: () => apiGet<Day>("/api/admin/playout-schedule", { streamId: streamId || undefined, date }),
    refetchInterval: 15000,
  });
  const day = q.data;
  const [editing, setEditing] = React.useState<Item | "new" | null>(null);
  const [removing, setRemoving] = React.useState<Item | null>(null);
  const [copying, setCopying] = React.useState(false);
  const [releasing, setReleasing] = React.useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "playout-schedule"] });
  const sid = day?.channel.id ?? streamId;

  const del = useMutation({
    mutationFn: (id: string) => apiSend("DELETE", `/api/admin/playout-schedule/${encodeURIComponent(id)}?streamId=${encodeURIComponent(sid)}`),
    onSuccess: () => {
      toast.success("Removed");
      setRemoving(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message || "Could not remove that"),
  });
  const chain = useMutation({
    mutationFn: (fromId: string) => apiSend<{ moved: number }>("POST", "/api/admin/playout-schedule/chain", { streamId: sid, date, fromId }),
    onSuccess: (r) => {
      toast.success(r.moved ? `Moved ${r.moved} programme${r.moved === 1 ? "" : "s"} up to follow on` : "Already back to back");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message || "Could not chain the times"),
  });
  const release = useMutation({
    mutationFn: () => apiSend<{ removed: number }>("DELETE", `/api/admin/playout-schedule?streamId=${encodeURIComponent(sid)}&date=${date}`),
    onSuccess: (r) => {
      toast.success(`Back to the weekly rotation (${r.removed} removed)`);
      setReleasing(false);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message || "Could not hand the day back"),
  });

  const items = day?.items ?? [];
  const nowIso = new Date().toISOString();
  const nextStart = day ? defaultNextStart(items, day.dayStart) : "";

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Channel schedule"
        description="Build a channel day from the videos on the streaming PC. The plugin picks the changes up and plays them; changes made on the PC come back here."
        actions={
          day && day.channels.length > 1 ? (
            <Select value={day.channel.id} onValueChange={setStreamId}>
              <SelectTrigger className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {day.channels.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null
        }
      />
      <HowTo page="playoutSchedule" />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" aria-label="Previous day" onClick={() => setDate((d) => addDays(d, -1))}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-44" aria-label="Day" />
        <Button variant="secondary" size="icon" aria-label="Next day" onClick={() => setDate((d) => addDays(d, 1))}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        <Button variant="secondary" onClick={() => setDate(todayKey())} disabled={date === todayKey()}>
          Today
        </Button>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setCopying(true)} disabled={items.length === 0}>
            <Copy className="mr-1 h-4 w-4" /> Copy day
          </Button>
          <Button onClick={() => setEditing("new")} disabled={!day}>
            <Plus className="mr-1 h-4 w-4" /> Add programme
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <p className="rounded-lg bg-card p-4 text-sm text-muted-foreground">Loading the day</p>
      ) : !day ? (
        <p className="rounded-lg bg-red-500/10 p-4 text-sm text-red-300">Could not load the day. {(q.error as Error | null)?.message ?? ""}</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg bg-card p-6 text-sm text-muted-foreground">
          Nothing is set for this day. Until you add a programme the guide shows the weekly rotation. Adding one makes this day show only what is listed here.
        </p>
      ) : (
        <ul className="space-y-1">
          {items.map((it, i) => {
            const onAir = it.start <= nowIso && nowIso < it.end;
            const missing = it.kind === "file" && (!it.file || it.file.missing);
            return (
              <li key={it.id} className={`flex flex-wrap items-center gap-3 rounded-lg px-3 py-2.5 ${onAir ? "bg-primary/15" : i % 2 ? "bg-card/60" : "bg-card"}`}>
                <div className="w-24 shrink-0 text-sm tabular-nums text-foreground">
                  {clockInChannel(it.start)} to {clockInChannel(it.end)}
                </div>
                <div className="min-w-0 flex-1 basis-56">
                  <p className="truncate text-sm font-medium text-foreground">{it.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {it.subtitle || (it.kind === "live" ? `Scene: ${it.scene ?? "none"}` : it.file?.name ?? "File not in the library")}
                  </p>
                </div>
                <span className="text-xs tabular-nums text-muted-foreground">{formatDuration(Date.parse(it.end) - Date.parse(it.start))}</span>
                {onAir ? <StatusBadge tone="emerald">On air</StatusBadge> : null}
                {it.kind === "live" ? <StatusBadge tone="blue">Live block</StatusBadge> : null}
                {missing ? <StatusBadge tone="amber">File missing</StatusBadge> : null}
                {it.origin === "plugin" ? <StatusBadge>From the PC</StatusBadge> : null}
                <div className="flex gap-1">
                  <Button size="sm" variant="secondary" onClick={() => setEditing(it)} aria-label={`Edit ${it.title}`}>
                    <Edit className="h-4 w-4" />
                  </Button>
                  {i < items.length - 1 ? (
                    <Button size="sm" variant="secondary" onClick={() => chain.mutate(it.id)} disabled={chain.isPending} title="Make every later programme start when the one before ends">
                      Chain after
                    </Button>
                  ) : null}
                  <Button size="sm" variant="secondary" onClick={() => setRemoving(it)} aria-label={`Remove ${it.title}`}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {day && items.length > 0 ? (
        <p className="mt-4 text-xs text-muted-foreground">
          This day shows only what is listed above.{" "}
          <button type="button" className="underline focus-visible:outline-2" onClick={() => setReleasing(true)}>
            Use the weekly rotation for this day instead
          </button>
        </p>
      ) : null}

      {day && editing ? (
        <EditDialog
          day={day}
          date={date}
          item={editing === "new" ? null : editing}
          defaultStart={nextStart}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      ) : null}

      {day && copying ? (
        <CopyDialog
          streamId={day.channel.id}
          from={date}
          onClose={() => setCopying(false)}
          onDone={() => {
            setCopying(false);
            refresh();
          }}
        />
      ) : null}

      <AlertDialog open={!!removing} onOpenChange={(o) => (!o ? setRemoving(null) : undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove &quot;{removing?.title}&quot;?</AlertDialogTitle>
            <AlertDialogDescription>It leaves the guide and the plugin stops playing it. The change is recorded in the audit log.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => removing && del.mutate(removing.id)}>Remove</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={releasing} onOpenChange={setReleasing}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Use the weekly rotation on {date}?</AlertDialogTitle>
            <AlertDialogDescription>
              Every programme listed for this day is removed, and the guide shows the standing weekly rotation for it again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => release.mutate()}>Hand the day back</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function EditDialog({
  day,
  date,
  item,
  defaultStart,
  onClose,
  onSaved,
}: {
  day: Day;
  date: string;
  item: Item | null;
  defaultStart: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [kind, setKind] = React.useState<"file" | "live">(item?.kind ?? "file");
  const [term, setTerm] = React.useState("");
  const [file, setFile] = React.useState<FileView | null>(item?.file ?? null);
  const [title, setTitle] = React.useState(item?.title ?? "");
  const [subtitle, setSubtitle] = React.useState(item?.subtitle ?? "");
  const [titleTouched, setTitleTouched] = React.useState(!!item);
  const [startClock, setStartClock] = React.useState(clockInChannel(item?.start ?? defaultStart));
  const [endClock, setEndClock] = React.useState(clockInChannel(item?.end ?? defaultStart));
  const [inText, setInText] = React.useState(formatDuration(item?.inPointMs ?? 0));
  const [outText, setOutText] = React.useState(item && item.outPointMs > 0 ? formatDuration(item.outPointMs) : "");
  const [scene, setScene] = React.useState(item?.scene ?? "");

  const found = useQuery({
    queryKey: ["admin", "playout-files", day.channel.id, term],
    // view=files: the flat list even with an empty search box (apiGet drops an empty search=).
    queryFn: () => apiGet<{ files: FileView[] }>("/api/admin/playout-library", { streamId: day.channel.id, view: "files", search: term }),
    enabled: kind === "file",
  });

  const start = channelTimeToIso(date, startClock);
  const inMs = parseDuration(inText) ?? 0;
  const outMs = outText.trim() ? parseDuration(outText) : 0;
  const played = file && file.durationMs > 0 && outMs != null ? playedMs(file.durationMs, inMs, outMs) : null;
  const liveEnd = channelTimeToIso(date, endClock);

  const pick = (f: FileView) => {
    setFile(f);
    if (!titleTouched || !title) {
      setTitle(f.showTitle ?? f.name.replace(/\.[A-Za-z0-9]{2,4}$/, ""));
      setSubtitle(f.seasonNumber != null && f.episodeNumber != null ? `S${f.seasonNumber}E${f.episodeNumber}${f.episodeTitle ? ` - ${f.episodeTitle}` : ""}` : "");
    }
    setInText("0:00");
    setOutText("");
  };

  const save = useMutation({
    mutationFn: () => {
      const body =
        kind === "live"
          ? { streamId: day.channel.id, kind, title, subtitle, start, end: liveEnd, scene }
          : {
              streamId: day.channel.id,
              kind,
              fileId: file?.fileId,
              start,
              title,
              subtitle,
              inPointMs: inMs,
              outPointMs: outMs ?? 0,
              ...(file && file.durationMs === 0 ? { end: liveEnd } : {}),
            };
      return item ? apiSend("PATCH", `/api/admin/playout-schedule/${encodeURIComponent(item.id)}`, body) : apiSend("POST", "/api/admin/playout-schedule", body);
    },
    onSuccess: () => {
      toast.success(item ? "Saved" : "Added");
      onSaved();
    },
    onError: (e: Error) => toast.error(e.message || "Could not save the programme"),
  });

  const ready = !!start && !!title.trim() && (kind === "live" ? !!liveEnd && !!scene : !!file && outMs != null && parseDuration(inText) != null);

  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{item ? "Edit programme" : "Add programme"}</DialogTitle>
          <DialogDescription>Times are channel time (Lagos). A video programme ends by itself after the part of the file you choose.</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {!item ? (
            <div className="flex gap-2">
              <Button variant={kind === "file" ? "default" : "secondary"} onClick={() => setKind("file")}>
                Video from the library
              </Button>
              <Button variant={kind === "live" ? "default" : "secondary"} onClick={() => setKind("live")}>
                Live block
              </Button>
            </div>
          ) : null}

          {kind === "file" ? (
            <div className="space-y-1.5">
              <span className="text-sm font-medium text-foreground">Video</span>
              {file ? (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-card px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm text-foreground">{fileLine(file)}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {file.name} / {formatDuration(file.durationMs)}
                    </p>
                  </div>
                  {file.missing ? <StatusBadge tone="amber">File missing</StatusBadge> : null}
                  <Button size="sm" variant="secondary" onClick={() => setFile(null)}>
                    Change
                  </Button>
                </div>
              ) : (
                <>
                  <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by file name, show or episode" aria-label="Search the library" />
                  <ul className="max-h-52 space-y-1 overflow-y-auto">
                    {(found.data?.files ?? []).map((f) => (
                      <li key={f.fileId}>
                        <button type="button" onClick={() => pick(f)} className="flex w-full items-center gap-2 rounded-md bg-card px-3 py-2 text-left focus-visible:outline-2">
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-foreground">{fileLine(f)}</span>
                            <span className="block truncate text-xs text-muted-foreground">{f.name}</span>
                          </span>
                          <span className="text-xs tabular-nums text-muted-foreground">{formatDuration(f.durationMs)}</span>
                          {f.missing ? <StatusBadge tone="amber">Missing</StatusBadge> : null}
                        </button>
                      </li>
                    ))}
                    {found.data && (found.data.files ?? []).length === 0 ? <li className="px-1 text-sm text-muted-foreground">Nothing in the library matches.</li> : null}
                  </ul>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <span className="text-sm font-medium text-foreground">Scene</span>
              <Select value={scene || undefined} onValueChange={setScene}>
                <SelectTrigger>
                  <SelectValue placeholder={day.scenes.length ? "Pick a scene" : "The plugin has not reported any scenes yet"} />
                </SelectTrigger>
                <SelectContent>
                  {day.scenes.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-foreground">Title</span>
              <Input
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setTitleTouched(true);
                }}
                maxLength={200}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-foreground">Subtitle</span>
              <Input value={subtitle} onChange={(e) => setSubtitle(e.target.value)} maxLength={300} />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-foreground">Starts (HH:MM)</span>
              <Input value={startClock} onChange={(e) => setStartClock(e.target.value)} inputMode="numeric" placeholder="20:00" />
            </label>
            {kind === "live" || (file && file.durationMs === 0) ? (
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-foreground">Ends (HH:MM)</span>
                <Input value={endClock} onChange={(e) => setEndClock(e.target.value)} inputMode="numeric" placeholder="21:00" />
              </label>
            ) : (
              <div className="space-y-1.5">
                <span className="text-sm font-medium text-foreground">Ends</span>
                <p className="flex h-9 items-center text-sm text-muted-foreground">
                  {start && played != null ? clockInChannel(new Date(Date.parse(start) + played).toISOString()) : "Pick a video"}
                </p>
              </div>
            )}
            {kind === "file" ? (
              <>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-foreground">In (mm:ss)</span>
                  <Input value={inText} onChange={(e) => setInText(e.target.value)} inputMode="numeric" />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-foreground">Out (mm:ss, empty for the end)</span>
                  <Input value={outText} onChange={(e) => setOutText(e.target.value)} inputMode="numeric" placeholder={file ? formatDuration(file.durationMs) : ""} />
                </label>
              </>
            ) : null}
          </div>
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "Saving" : item ? "Save" : "Add to the day"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CopyDialog({ streamId, from, onClose, onDone }: { streamId: string; from: string; onClose: () => void; onDone: () => void }) {
  const [picked, setPicked] = React.useState<string[]>([]);
  const [adding, setAdding] = React.useState("");
  const [replace, setReplace] = React.useState(false);
  const quick = [1, 2, 3, 4, 5, 6, 7].map((n) => addDays(from, n));

  const copy = useMutation({
    mutationFn: () => apiSend<{ created: number; removed: number; days: number }>("POST", "/api/admin/playout-schedule/copy-day", { streamId, from, to: picked, replace }),
    onSuccess: (r) => {
      toast.success(`Copied ${r.created} programme${r.created === 1 ? "" : "s"} onto ${r.days} day${r.days === 1 ? "" : "s"}${r.removed ? `, replacing ${r.removed}` : ""}`);
      onDone();
    },
    onError: (e: Error) => toast.error(e.message || "Could not copy the day"),
  });
  const toggle = (d: string) => setPicked((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d].sort()));

  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Copy {from} to other days</DialogTitle>
          <DialogDescription>Each programme keeps its time of day. A day that already has programmes is left alone unless you tick replace.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {quick.map((d) => (
              <Button key={d} size="sm" variant={picked.includes(d) ? "default" : "secondary"} onClick={() => toggle(d)}>
                {d.slice(5)}
              </Button>
            ))}
          </div>
          <div className="flex gap-2">
            <Input type="date" value={adding} onChange={(e) => setAdding(e.target.value)} className="w-44" aria-label="Another day" />
            <Button
              variant="secondary"
              disabled={!adding || adding === from || picked.includes(adding)}
              onClick={() => {
                toggle(adding);
                setAdding("");
              }}
            >
              Add day
            </Button>
          </div>
          {picked.length ? <p className="text-xs text-muted-foreground">{picked.join(", ")}</p> : null}
          <label className="flex items-center gap-2 text-sm text-foreground">
            <Checkbox checked={replace} onCheckedChange={(c) => setReplace(!!c)} /> Replace what those days already have
          </label>
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={picked.length === 0 || copy.isPending} onClick={() => copy.mutate()}>
            {copy.isPending ? "Copying" : `Copy to ${picked.length} day${picked.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
