"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { PageHeader } from "@/components/admin/page-header";
import { HowTo } from "@/components/admin/how-to";
import { StatusBadge } from "@/components/admin/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatDuration } from "@/lib/playout/format";
import { apiGet, apiSend } from "@/lib/client/_fetch";

/**
 * Media library: the videos the streaming PC says it can play (names and lengths
 * only), grouped by the folder the operator shared, and what each one is mapped
 * to in the shows catalogue. A mapped file fills in the title of a programme in
 * the schedule editor. Mapping a whole folder proposes episodes from the numbers
 * in the file names and waits for the admin to confirm.
 */

interface FileView {
  fileId: string;
  folderId: string;
  relativePath: string;
  name: string;
  durationMs: number;
  missing: boolean;
  showId: string | null;
  seasonId: string | null;
  episodeId: string | null;
  showTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
}
interface Listing {
  channel: { id: string; name: string };
  channels: { id: string; name: string; isMain: boolean }[];
  folders: { id: string; label: string; files: FileView[] }[];
  scenes: string[];
}
interface Tree {
  show: { id: string; title: string } | null;
  seasons: { id: string; seasonNumber: number; title: string }[];
  episodes: { id: string; seasonId: string; seasonNumber: number; episodeNumber: number; title: string }[];
}
interface Proposal {
  fileId: string;
  name: string;
  relativePath: string;
  number: number | null;
  episodeId: string | null;
  reason: string;
}

const REASON: Record<string, string> = {
  matched: "Matched by number",
  no_number: "No episode number in the name",
  no_such_episode: "No episode with that number",
  duplicate: "Another file already took this number",
  other_season: "The name says a different season",
};

const NONE = "__none__";

function mappingText(f: FileView): string {
  if (!f.showTitle) return "Not mapped";
  if (f.seasonNumber != null && f.episodeNumber != null) return `${f.showTitle}, S${f.seasonNumber}E${f.episodeNumber}${f.episodeTitle ? ` ${f.episodeTitle}` : ""}`;
  return f.showTitle;
}

export function PlayoutLibraryPage() {
  const qc = useQueryClient();
  const [streamId, setStreamId] = React.useState<string>("");
  const key = ["admin", "playout-library", streamId] as const;
  const q = useQuery({
    queryKey: key,
    queryFn: () => apiGet<Listing>("/api/admin/playout-library", streamId ? { streamId } : undefined),
    refetchInterval: 20000,
  });
  const data = q.data;
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [mapping, setMapping] = React.useState<{ files: FileView[]; folderLabel?: string } | null>(null);
  const [filter, setFilter] = React.useState("");

  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  const needle = filter.trim().toLowerCase();
  const folders = (data?.folders ?? [])
    .map((f) => ({ ...f, files: needle ? f.files.filter((x) => `${x.name} ${x.showTitle ?? ""} ${x.episodeTitle ?? ""}`.toLowerCase().includes(needle)) : f.files }))
    .filter((f) => f.files.length > 0 || !needle);
  const all = (data?.folders ?? []).flatMap((f) => f.files);
  const chosen = all.filter((f) => selected.has(f.fileId));

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Media library"
        description="The videos on the streaming PC, by name and length. Map them to shows and episodes so the schedule editor can fill in the details."
        actions={
          data && data.channels.length > 1 ? (
            <Select
              value={data.channel.id}
              onValueChange={(v) => {
                setStreamId(v);
                setSelected(new Set());
              }}
            >
              <SelectTrigger className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {data.channels.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null
        }
      />
      <HowTo page="playoutLibrary" />

      {q.isLoading ? (
        <p className="rounded-lg bg-card p-4 text-sm text-muted-foreground">Loading the library</p>
      ) : !data ? (
        <p className="rounded-lg bg-red-500/10 p-4 text-sm text-red-300">Could not load the library. {(q.error as Error | null)?.message ?? ""}</p>
      ) : all.length === 0 ? (
        <p className="rounded-lg bg-card p-6 text-sm text-muted-foreground">
          Nothing here yet. Once the plugin on the streaming PC is connected with a key that may share the media list, and the operator has picked the folders to share, the videos appear here.
        </p>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Search by file or show" className="max-w-xs" aria-label="Search the library" />
            <Button disabled={chosen.length === 0} onClick={() => setMapping({ files: chosen })}>
              Map {chosen.length || ""} selected
            </Button>
            {chosen.length > 0 ? (
              <Button variant="secondary" onClick={() => setSelected(new Set())}>
                Clear selection
              </Button>
            ) : null}
            <span className="text-xs text-muted-foreground">
              {all.length} files, {all.filter((f) => f.missing).length} missing, {all.filter((f) => !f.showId).length} not mapped
              {data.scenes.length ? ` / ${data.scenes.length} scenes reported` : ""}
            </span>
          </div>

          <div className="space-y-6">
            {folders.map((folder) => (
              <section key={folder.id}>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-foreground">
                    {folder.label} <span className="font-normal text-muted-foreground">({folder.files.length})</span>
                  </h2>
                  <Button size="sm" variant="secondary" onClick={() => setMapping({ files: folder.files, folderLabel: folder.label })}>
                    Map this folder
                  </Button>
                </div>
                <ul className="space-y-1">
                  {folder.files.map((f, i) => (
                    <li key={f.fileId} className={`flex flex-wrap items-center gap-3 rounded-lg px-3 py-2 ${i % 2 ? "bg-card/60" : "bg-card"}`}>
                      <Checkbox checked={selected.has(f.fileId)} onCheckedChange={(c) => toggle(f.fileId, !!c)} aria-label={`Select ${f.name}`} />
                      <div className="min-w-0 flex-1 basis-56">
                        <p className="truncate text-sm text-foreground" title={f.relativePath}>
                          {f.name}
                        </p>
                        <p className={`truncate text-xs ${f.showId ? "text-muted-foreground" : "text-amber-300"}`}>{mappingText(f)}</p>
                      </div>
                      <span className="w-16 text-right text-xs tabular-nums text-muted-foreground">{formatDuration(f.durationMs)}</span>
                      {f.missing ? <StatusBadge tone="amber">Missing</StatusBadge> : null}
                      <Button size="sm" variant="secondary" onClick={() => setMapping({ files: [f] })}>
                        Map
                      </Button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}

      {data && mapping ? (
        <MapDialog
          streamId={data.channel.id}
          target={mapping}
          onClose={() => setMapping(null)}
          onDone={() => {
            setMapping(null);
            setSelected(new Set());
            qc.invalidateQueries({ queryKey: ["admin", "playout-library"] });
          }}
        />
      ) : null}
    </div>
  );
}

function MapDialog({
  streamId,
  target,
  onClose,
  onDone,
}: {
  streamId: string;
  target: { files: FileView[]; folderLabel?: string };
  onClose: () => void;
  onDone: () => void;
}) {
  const single = target.files.length === 1;
  const [term, setTerm] = React.useState("");
  const [showId, setShowId] = React.useState(target.files[0]?.showId ?? "");
  const [seasonId, setSeasonId] = React.useState(target.files[0]?.seasonId ?? "");
  const [episodeId, setEpisodeId] = React.useState(target.files[0]?.episodeId ?? "");
  const [proposals, setProposals] = React.useState<Proposal[] | null>(null);

  const shows = useQuery({
    queryKey: ["admin", "playout-targets", term],
    queryFn: () => apiGet<{ shows: { id: string; title: string }[] }>("/api/admin/playout-library/targets", { q: term }),
  });
  const tree = useQuery({
    queryKey: ["admin", "playout-tree", showId],
    queryFn: () => apiGet<Tree>("/api/admin/playout-library/targets", { showId }),
    enabled: !!showId,
  });
  const seasons = tree.data?.seasons ?? [];
  const episodes = (tree.data?.episodes ?? []).filter((e) => e.seasonId === seasonId);

  const propose = useMutation({
    mutationFn: () => apiSend<{ files: Proposal[] }>("POST", "/api/admin/playout-library/match", { streamId, fileIds: target.files.map((f) => f.fileId), showId, seasonId }),
    onSuccess: (r) => setProposals(r.files),
    onError: (e: Error) => toast.error(e.message || "Could not match the files"),
  });
  const save = useMutation({
    mutationFn: (mappings: { fileId: string; showId: string | null; seasonId: string | null; episodeId: string | null }[]) =>
      apiSend<{ mapped: number; changed: number }>("PATCH", "/api/admin/playout-library", { streamId, mappings }),
    onSuccess: (r) => {
      toast.success(r.changed ? `Mapped ${r.changed} file${r.changed === 1 ? "" : "s"}` : "Nothing changed");
      onDone();
    },
    onError: (e: Error) => toast.error(e.message || "Could not save the mapping"),
  });

  const title = single ? target.files[0].name : target.folderLabel ? `Map the folder ${target.folderLabel}` : `Map ${target.files.length} files`;

  return (
    <Dialog open onOpenChange={(o) => (!o ? onClose() : undefined)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="break-all">{title}</DialogTitle>
          <DialogDescription>
            {single ? "Pick the show, the season and the episode this video is." : "Pick the show and the season, then let the numbers in the file names propose the episodes. Check them and confirm."}
          </DialogDescription>
        </DialogHeader>

        {!proposals ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <span className="text-sm font-medium text-foreground">Show</span>
              <Input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search shows by title" aria-label="Search shows" />
              <ul className="max-h-44 space-y-1 overflow-y-auto">
                {(shows.data?.shows ?? []).map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setShowId(s.id);
                        setSeasonId("");
                        setEpisodeId("");
                      }}
                      className={`w-full rounded-md px-3 py-2 text-left text-sm focus-visible:outline-2 ${s.id === showId ? "bg-primary text-primary-foreground" : "bg-card text-foreground"}`}
                    >
                      {s.title}
                    </button>
                  </li>
                ))}
                {shows.data && shows.data.shows.length === 0 ? <li className="px-1 text-sm text-muted-foreground">No show matches. Add it under Content first.</li> : null}
              </ul>
            </div>

            {showId ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="text-sm font-medium text-foreground">Season</span>
                  <Select
                    value={seasonId || NONE}
                    onValueChange={(v) => {
                      setSeasonId(v === NONE ? "" : v);
                      setEpisodeId("");
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Pick a season" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NONE}>No season</SelectItem>
                      {seasons.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          Season {s.seasonNumber}
                          {s.title ? `, ${s.title}` : ""}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {single ? (
                  <div className="space-y-1.5">
                    <span className="text-sm font-medium text-foreground">Episode</span>
                    <Select value={episodeId || NONE} onValueChange={(v) => setEpisodeId(v === NONE ? "" : v)} disabled={!seasonId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Pick an episode" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>No episode</SelectItem>
                        {episodes.map((e) => (
                          <SelectItem key={e.id} value={e.id}>
                            E{e.episodeNumber} {e.title}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <ul className="space-y-1">
            {proposals.map((p) => (
              <li key={p.fileId} className="flex flex-wrap items-center gap-3 rounded-lg bg-card px-3 py-2">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-sm text-foreground" title={p.relativePath}>
                    {p.name}
                  </p>
                  <p className={`text-xs ${p.reason === "matched" ? "text-muted-foreground" : "text-amber-300"}`}>{REASON[p.reason] ?? p.reason}</p>
                </div>
                <Select
                  value={p.episodeId ?? NONE}
                  onValueChange={(v) => setProposals((list) => list?.map((x) => (x.fileId === p.fileId ? { ...x, episodeId: v === NONE ? null : v, reason: v === NONE ? x.reason : "matched" } : x)) ?? null)}
                >
                  <SelectTrigger className="w-52">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>Season only, no episode</SelectItem>
                    {episodes.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        E{e.episodeNumber} {e.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </li>
            ))}
          </ul>
        )}

        <DialogFooter className="gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {target.files.some((f) => f.showId) ? (
            <Button
              variant="secondary"
              disabled={save.isPending}
              onClick={() => save.mutate(target.files.map((f) => ({ fileId: f.fileId, showId: null, seasonId: null, episodeId: null })))}
            >
              Clear mapping
            </Button>
          ) : null}
          {proposals ? (
            <>
              <Button variant="secondary" onClick={() => setProposals(null)}>
                Back
              </Button>
              <Button disabled={save.isPending} onClick={() => save.mutate(proposals.map((p) => ({ fileId: p.fileId, showId, seasonId, episodeId: p.episodeId })))}>
                {save.isPending ? "Saving" : `Confirm ${proposals.length} file${proposals.length === 1 ? "" : "s"}`}
              </Button>
            </>
          ) : single ? (
            <Button
              disabled={!showId || save.isPending}
              onClick={() => save.mutate([{ fileId: target.files[0].fileId, showId, seasonId: seasonId || null, episodeId: episodeId || null }])}
            >
              {save.isPending ? "Saving" : "Save"}
            </Button>
          ) : (
            <Button disabled={!showId || !seasonId || propose.isPending} onClick={() => propose.mutate()}>
              {propose.isPending ? "Matching" : "Propose matches"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
