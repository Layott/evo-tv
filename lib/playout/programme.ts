import { clampInOut, episodeSubtitle, playedMs } from "./editor";
import { checkProgramme } from "./validate-sync";

/**
 * Turning what the schedule editor sends into a programme the store accepts:
 * fill the title from the mapped show, work out the end from the file's length
 * and its In/Out points, keep the rules the plugin's pushes are held to. Pure.
 */
export interface FileInfo {
  fileId: string;
  name: string;
  durationMs: number;
  showTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
}

export interface Draft {
  start?: string;
  end?: string;
  title?: string;
  subtitle?: string;
  kind?: "file" | "live";
  fileId?: string | null;
  inPointMs?: number;
  outPointMs?: number;
  scene?: string | null;
}

export interface Programme {
  start: string;
  end: string;
  title: string;
  subtitle: string;
  kind: "file" | "live";
  fileId: string | null;
  inPointMs: number;
  outPointMs: number;
  scene: string | null;
}

export type Built = { ok: true; programme: Programme } | { ok: false; message: string };

const bad = (message: string): Built => ({ ok: false, message });
const validDate = (s: string | undefined): s is string => !!s && !Number.isNaN(Date.parse(s));

function stripExt(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{2,4}$/, "");
}

/** The title and subtitle a file gives when the admin has not typed their own. */
export function defaultsFromFile(f: FileInfo): { title: string; subtitle: string } {
  const title = (f.showTitle ?? stripExt(f.name)).slice(0, 200);
  const subtitle = f.seasonNumber != null && f.episodeNumber != null ? episodeSubtitle(f.seasonNumber, f.episodeNumber, f.episodeTitle ?? "").slice(0, 300) : "";
  return { title, subtitle };
}

/** A new programme from a draft. `file` is the library file when the draft names one. */
export function buildNew(d: Draft, file: FileInfo | null, scenes: string[]): Built {
  const kind = d.kind ?? "file";
  if (!validDate(d.start)) return bad("Pick a start time.");
  const start = new Date(d.start).toISOString();
  const inP = d.inPointMs ?? 0;
  const outP = d.outPointMs ?? 0;

  if (kind === "live") {
    if (!d.title?.trim()) return bad("Give the live block a title.");
    if (!validDate(d.end)) return bad("Give the live block an end time.");
    if (!d.scene || !scenes.includes(d.scene)) return bad("Pick one of the scenes the plugin reported.");
    const p: Programme = { start, end: new Date(d.end).toISOString(), title: d.title.trim(), subtitle: (d.subtitle ?? "").trim(), kind, fileId: null, inPointMs: 0, outPointMs: 0, scene: d.scene };
    const problem = checkProgramme({ ...p, start: new Date(p.start), end: new Date(p.end) });
    return problem ? bad(problem) : { ok: true, programme: p };
  }

  if (!file) return bad("Pick a video from the library.");
  const io = clampInOut(file.durationMs, inP, outP);
  let end: string;
  if (file.durationMs > 0) {
    end = new Date(Date.parse(start) + playedMs(file.durationMs, io.inPointMs, io.outPointMs)).toISOString();
  } else if (validDate(d.end)) {
    end = new Date(d.end).toISOString();
  } else {
    return bad("This file has no length on record, so give an end time.");
  }
  const def = defaultsFromFile(file);
  const p: Programme = {
    start,
    end,
    title: (d.title?.trim() || def.title).slice(0, 200),
    subtitle: ((d.subtitle ?? def.subtitle) || "").trim().slice(0, 300),
    kind,
    fileId: file.fileId,
    inPointMs: io.inPointMs,
    outPointMs: io.outPointMs,
    scene: null,
  };
  if (!p.title) return bad("Give the programme a title.");
  const problem = checkProgramme({ ...p, start: new Date(p.start), end: new Date(p.end) });
  return problem ? bad(problem) : { ok: true, programme: p };
}

/**
 * An edit of a stored programme. Moving it (a new `start` alone) keeps its
 * length; changing the file or its In/Out recomputes the end from the file; an
 * explicit `end` is honoured for a live block or a file with no length.
 * `file` is the file the programme will point at after the edit.
 */
export function buildPatched(existing: Programme, patch: Draft, file: FileInfo | null, scenes: string[]): Built {
  const kind = patch.kind ?? existing.kind;
  const start = patch.start !== undefined ? patch.start : existing.start;
  if (!validDate(start)) return bad("Pick a start time.");
  const length = Date.parse(existing.end) - Date.parse(existing.start);
  const touchesFile = patch.fileId !== undefined || patch.inPointMs !== undefined || patch.outPointMs !== undefined || patch.kind !== undefined;

  if (kind === "live") {
    const end = patch.end ?? (patch.start !== undefined ? new Date(Date.parse(start) + length).toISOString() : existing.end);
    return buildNew(
      { kind, start, end, title: patch.title ?? existing.title, subtitle: patch.subtitle ?? existing.subtitle, scene: patch.scene !== undefined ? patch.scene : existing.scene },
      null,
      scenes,
    );
  }

  const fileChanged = patch.fileId !== undefined && patch.fileId !== existing.fileId;
  const base: Draft = {
    kind,
    start,
    inPointMs: patch.inPointMs ?? (fileChanged ? 0 : existing.inPointMs),
    outPointMs: patch.outPointMs ?? (fileChanged ? 0 : existing.outPointMs),
    title: patch.title ?? (fileChanged ? undefined : existing.title),
    subtitle: patch.subtitle ?? (fileChanged ? undefined : existing.subtitle),
  };
  if (touchesFile) {
    base.end = patch.end;
    return buildNew(base, file, scenes);
  }
  // A move or a retitle: the end follows the start unless one was given.
  const end = patch.end ?? new Date(Date.parse(start) + length).toISOString();
  if (!file) {
    // A programme whose file the library does not know (the plugin pushed it) can still be moved or retitled.
    const p: Programme = {
      start: new Date(start).toISOString(),
      end,
      title: (patch.title ?? existing.title).trim().slice(0, 200),
      subtitle: (patch.subtitle ?? existing.subtitle).trim().slice(0, 300),
      kind,
      fileId: existing.fileId,
      inPointMs: existing.inPointMs,
      outPointMs: existing.outPointMs,
      scene: null,
    };
    if (!p.title) return bad("Give the programme a title.");
    const problem = checkProgramme({ ...p, start: new Date(p.start), end: new Date(p.end) });
    return problem ? bad(problem) : { ok: true, programme: p };
  }
  const built = buildNew({ ...base, end }, file, scenes);
  if (!built.ok) return built;
  // Keep the stored length for a plain move even if the file's length has since changed.
  return { ok: true, programme: { ...built.programme, end } };
}
