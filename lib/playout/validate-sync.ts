import { z } from "zod";

/**
 * Body rules of the phase 2 playout API (library and two-way sync). Pure: the
 * routes and the tests both call these, and docs/PLAYOUT-API.md states the same
 * numbers.
 */
export const MAX_LIBRARY_FILES = 20_000;
export const MAX_LIBRARY_BODY_BYTES = 8 * 1024 * 1024;
export const MAX_SYNC_ITEMS = 5000;
export const MAX_SYNC_BODY_BYTES = 2_500_000;
export const MAX_WINDOW_DAYS = 62;
/** Longest single programme or live block accepted from a publisher. */
export const MAX_ITEM_HOURS = 72;
/** Longest video the library accepts (a week), so a bad duration cannot overflow a column. */
export const MAX_DURATION_MS = 7 * 24 * 3_600_000;

const iso = z
  .string()
  .max(40)
  .refine((s) => !Number.isNaN(Date.parse(s)) && /^\d{4}-\d{2}-\d{2}T/.test(s), "must be an ISO 8601 date and time");

/** A path under a shared folder: forward slashes, never a drive letter, never above the folder. */
export function isSafeRelativePath(p: string): boolean {
  if (!p || p.length > 1000) return false;
  if (p.includes("\\") || p.includes("\0")) return false;
  if (p.startsWith("/") || /^[A-Za-z]:/.test(p)) return false;
  return !p.split("/").some((seg) => seg === ".." || seg === "" || seg === ".");
}

/** A folder label or file name is a plain name: no separators, no drive letter, so no path leaks through it. */
export function isPlainName(n: string): boolean {
  return n.trim().length > 0 && !/[\/\u0000]/.test(n) && !/^[A-Za-z]:/.test(n) && n !== "." && n !== "..";
}
const plainName = (max: number) =>
  z.string().min(1).max(max).refine(isPlainName, "must be a plain name, not a path (no slashes, no drive letter)");

const libraryFile = z.object({
  id: z.string().min(1).max(100),
  folderId: z.string().min(1).max(100),
  relativePath: z.string().refine(isSafeRelativePath, "must be a relative path with forward slashes, no drive letter and nothing above the shared folder"),
  name: plainName(300),
  durationMs: z.number().int().min(0).max(MAX_DURATION_MS),
  sizeBytes: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional().default(0),
  modifiedAt: iso.optional(),
});

export const librarySchema = z.object({
  format: z.literal("evotv-playout-library"),
  version: z.literal(1),
  generatedAt: iso.optional(),
  folders: z.array(z.object({ id: z.string().min(1).max(100), label: plainName(200) })).max(500),
  scenes: z.array(z.string().min(1).max(200)).max(500).optional().default([]),
  files: z.array(libraryFile).max(MAX_LIBRARY_FILES),
});

export interface ParsedLibrary {
  folders: { id: string; label: string }[];
  scenes: string[];
  files: {
    id: string;
    folderId: string;
    relativePath: string;
    name: string;
    durationMs: number;
    sizeBytes: number;
    modifiedAt: string | null;
  }[];
}

export type LibraryCheck = { ok: true; library: ParsedLibrary } | { ok: false; message: string };

function firstIssue(err: z.ZodError): string {
  const i = err.issues[0];
  const path = i.path.length ? i.path.join(".") : "body";
  return `${path}: ${i.message}`;
}

export function checkLibrary(raw: unknown): LibraryCheck {
  const parsed = librarySchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  const b = parsed.data;
  const folderIds = new Set<string>();
  for (const f of b.folders) {
    if (folderIds.has(f.id)) return { ok: false, message: `folders: duplicate id "${f.id}"` };
    folderIds.add(f.id);
  }
  const fileIds = new Set<string>();
  for (let i = 0; i < b.files.length; i++) {
    const f = b.files[i];
    if (!folderIds.has(f.folderId)) return { ok: false, message: `files.${i}: folderId "${f.folderId}" is not in folders` };
    if (fileIds.has(f.id)) return { ok: false, message: `files.${i}: duplicate id "${f.id}"` };
    fileIds.add(f.id);
  }
  return {
    ok: true,
    library: {
      folders: b.folders,
      scenes: Array.from(new Set(b.scenes)),
      files: b.files.map((f) => ({
        id: f.id,
        folderId: f.folderId,
        relativePath: f.relativePath,
        name: f.name,
        durationMs: f.durationMs,
        sizeBytes: f.sizeBytes,
        modifiedAt: f.modifiedAt ? new Date(f.modifiedAt).toISOString() : null,
      })),
    },
  };
}

// ---------------------------------------------------------------- changes

const changeItem = z.object({
  id: z.string().min(1).max(100),
  start: iso,
  end: iso,
  title: z.string().min(1).max(200),
  subtitle: z.string().max(300).optional().default(""),
  kind: z.enum(["file", "live"]),
  fileId: z.string().min(1).max(100).nullable().optional().default(null),
  inPointMs: z.number().int().min(0).max(MAX_DURATION_MS).optional().default(0),
  outPointMs: z.number().int().min(0).max(MAX_DURATION_MS).optional().default(0),
  scene: z.string().min(1).max(200).nullable().optional().default(null),
  updatedAt: iso,
});

export const changesSchema = z.object({
  generatedAt: iso.optional(),
  items: z.array(changeItem).max(MAX_SYNC_ITEMS).optional().default([]),
  deletions: z.array(z.object({ id: z.string().min(1).max(100), deletedAt: iso })).max(MAX_SYNC_ITEMS).optional().default([]),
});

export interface ParsedChange {
  id: string;
  start: Date;
  end: Date;
  title: string;
  subtitle: string;
  kind: "file" | "live";
  fileId: string | null;
  inPointMs: number;
  outPointMs: number;
  scene: string | null;
  updatedAt: Date;
}

export interface ParsedDeletion {
  id: string;
  deletedAt: Date;
}

export type ChangesCheck =
  | { ok: true; items: ParsedChange[]; deletions: ParsedDeletion[] }
  | { ok: false; message: string };

const clamp = (d: Date, now: Date) => (d.getTime() > now.getTime() ? now : d);

/**
 * The rules for what a programme may be, shared by the plugin's push and the
 * website's editor so a bad value is refused the same way on both sides.
 */
export function checkProgramme(p: {
  start: Date;
  end: Date;
  kind: "file" | "live";
  fileId: string | null;
  inPointMs: number;
  outPointMs: number;
  scene: string | null;
}): string | null {
  if (Number.isNaN(p.start.getTime()) || Number.isNaN(p.end.getTime())) return "start and end must be dates";
  if (!(p.end.getTime() > p.start.getTime())) return "end must be after start";
  if (p.end.getTime() - p.start.getTime() > MAX_ITEM_HOURS * 3_600_000) return `a programme may not be longer than ${MAX_ITEM_HOURS} hours`;
  if (p.kind === "live" && p.fileId) return "a live block has no file";
  if (p.kind === "file" && p.scene) return "a file programme has no scene";
  if (p.outPointMs !== 0 && p.outPointMs <= p.inPointMs) return "outPointMs must be after inPointMs (0 means play to the end)";
  return null;
}

export function checkChanges(raw: unknown, now: Date = new Date()): ChangesCheck {
  const parsed = changesSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, message: firstIssue(parsed.error) };
  const b = parsed.data;
  const items: ParsedChange[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < b.items.length; i++) {
    const it = b.items[i];
    if (seen.has(it.id)) return { ok: false, message: `items.${i}: duplicate id (an item id is one programme)` };
    seen.add(it.id);
    const p = {
      id: it.id,
      start: new Date(it.start),
      end: new Date(it.end),
      title: it.title,
      subtitle: it.subtitle ?? "",
      kind: it.kind,
      fileId: it.fileId ?? null,
      inPointMs: it.inPointMs ?? 0,
      outPointMs: it.outPointMs ?? 0,
      scene: it.scene ?? null,
      updatedAt: clamp(new Date(it.updatedAt), now),
    } satisfies ParsedChange;
    const problem = checkProgramme(p);
    if (problem) return { ok: false, message: `items.${i}: ${problem}` };
    items.push(p);
  }
  const deletions: ParsedDeletion[] = [];
  const gone = new Set<string>();
  for (let i = 0; i < b.deletions.length; i++) {
    const d = b.deletions[i];
    if (seen.has(d.id)) return { ok: false, message: `deletions.${i}: id is also in items (send one or the other)` };
    if (gone.has(d.id)) return { ok: false, message: `deletions.${i}: duplicate id` };
    gone.add(d.id);
    deletions.push({ id: d.id, deletedAt: clamp(new Date(d.deletedAt), now) });
  }
  return { ok: true, items, deletions };
}

// ---------------------------------------------------------------- cursor

/** The cursor is opaque to callers: a version tag and the change sequence. */
export function encodeCursor(seq: number): string {
  return Buffer.from(`c1.${Math.max(0, Math.floor(seq))}`).toString("base64url");
}

export function decodeCursor(cursor: string | null | undefined): number | null {
  if (!cursor) return null;
  try {
    const m = /^c1\.(\d{1,15})$/.exec(Buffer.from(cursor, "base64url").toString("utf8"));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

export const changesQuerySchema = z.object({
  from: iso,
  to: iso,
});

export type WindowCheck = { ok: true; from: Date; to: Date } | { ok: false; message: string };

export function checkWindow(fromRaw: string | null, toRaw: string | null): WindowCheck {
  const p = changesQuerySchema.safeParse({ from: fromRaw ?? "", to: toRaw ?? "" });
  if (!p.success) return { ok: false, message: `${p.error.issues[0].path.join(".") || "query"}: ${p.error.issues[0].message}` };
  const from = new Date(p.data.from);
  const to = new Date(p.data.to);
  if (!(to.getTime() > from.getTime())) return { ok: false, message: "to must be after from" };
  if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * 86_400_000) {
    return { ok: false, message: `the window may not be longer than ${MAX_WINDOW_DAYS} days` };
  }
  return { ok: true, from, to };
}
