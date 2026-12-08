import "server-only";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import type { ParsedLibrary } from "./validate-sync";

/**
 * The one owner of `playout_media_folders`, `playout_media_files` and
 * `playout_scenes`: the list of videos the streaming PC says it can play, and
 * what an admin mapped each one to. Names and lengths only, never the files.
 */
const CHUNK = 500;

/** The database, or one transaction of it: the readers below take either, so a caller can read from one snapshot. */
type Exec = Pick<typeof db, "select">;

function iso(v: string | null): string | null {
  if (!v) return null;
  const t = new Date(v);
  return Number.isNaN(t.getTime()) ? v : t.toISOString();
}

/**
 * Full replace of a channel's media list. Files the list no longer names are
 * kept and marked missing (so what an admin mapped to them survives); a file that
 * comes back is cleared of the flag. Mappings are never touched here.
 */
export async function replaceLibrary(streamId: string, lib: ParsedLibrary): Promise<{ files: number; missing: number }> {
  const stamp = new Date().toISOString();
  return db.transaction(async (tx) => {
    const f = schema.playoutMediaFiles;
    for (let i = 0; i < lib.folders.length; i += CHUNK) {
      await tx
        .insert(schema.playoutMediaFolders)
        .values(lib.folders.slice(i, i + CHUNK).map((d) => ({ streamId, folderId: d.id, label: d.label, updatedAt: stamp })))
        .onConflictDoUpdate({
          target: [schema.playoutMediaFolders.streamId, schema.playoutMediaFolders.folderId],
          set: { label: sql`excluded.label`, updatedAt: sql`excluded.updated_at` },
        });
    }
    for (let i = 0; i < lib.files.length; i += CHUNK) {
      await tx
        .insert(f)
        .values(
          lib.files.slice(i, i + CHUNK).map((d) => ({
            streamId,
            fileId: d.id,
            folderId: d.folderId,
            relativePath: d.relativePath,
            name: d.name,
            durationMs: d.durationMs,
            sizeBytes: d.sizeBytes,
            modifiedAt: d.modifiedAt,
            missingAt: null,
            updatedAt: stamp,
          })),
        )
        .onConflictDoUpdate({
          target: [f.streamId, f.fileId],
          // The mapping columns are deliberately absent: a re-send never unmaps a file.
          set: {
            folderId: sql`excluded.folder_id`,
            relativePath: sql`excluded.relative_path`,
            name: sql`excluded.name`,
            durationMs: sql`excluded.duration_ms`,
            sizeBytes: sql`excluded.size_bytes`,
            modifiedAt: sql`excluded.modified_at`,
            missingAt: sql`NULL`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }
    // Everything this run did not touch was not listed.
    await tx
      .update(f)
      .set({ missingAt: stamp })
      .where(and(eq(f.streamId, streamId), ne(f.updatedAt, stamp), isNull(f.missingAt)));

    const sc = schema.playoutScenes;
    await tx.delete(sc).where(eq(sc.streamId, streamId));
    for (let i = 0; i < lib.scenes.length; i += CHUNK) {
      await tx.insert(sc).values(lib.scenes.slice(i, i + CHUNK).map((name) => ({ streamId, name, updatedAt: stamp })));
    }

    const [{ n }] = await tx
      .select({ n: sql<number>`count(*) filter (where ${f.missingAt} is not null)::int` })
      .from(f)
      .where(eq(f.streamId, streamId));
    return { files: lib.files.length, missing: n };
  });
}

export async function listScenes(streamId: string, exec: Exec = db): Promise<string[]> {
  const rows = await exec
    .select({ name: schema.playoutScenes.name })
    .from(schema.playoutScenes)
    .where(eq(schema.playoutScenes.streamId, streamId))
    .orderBy(asc(schema.playoutScenes.name));
  return rows.map((r) => r.name);
}

export interface LibraryFileView {
  fileId: string;
  folderId: string;
  relativePath: string;
  name: string;
  durationMs: number;
  sizeBytes: number;
  missing: boolean;
  missingAt: string | null;
  showId: string | null;
  seasonId: string | null;
  episodeId: string | null;
  showTitle: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
}

/** The mapping columns of a file, as the audit log records them. */
export interface FileMapping {
  showId: string | null;
  seasonId: string | null;
  episodeId: string | null;
}

const fileSelect = {
  fileId: schema.playoutMediaFiles.fileId,
  folderId: schema.playoutMediaFiles.folderId,
  relativePath: schema.playoutMediaFiles.relativePath,
  name: schema.playoutMediaFiles.name,
  durationMs: schema.playoutMediaFiles.durationMs,
  sizeBytes: schema.playoutMediaFiles.sizeBytes,
  missingAt: schema.playoutMediaFiles.missingAt,
  showId: schema.playoutMediaFiles.showId,
  seasonId: schema.playoutMediaFiles.seasonId,
  episodeId: schema.playoutMediaFiles.episodeId,
  showTitle: schema.shows.title,
  seasonNumber: schema.episodes.seasonNumber,
  episodeNumber: schema.episodes.episodeNumber,
  episodeTitle: schema.episodes.title,
};

type Selected = {
  [K in keyof typeof fileSelect]: (typeof fileSelect)[K] extends { _: { data: infer D } } ? D : never;
};

function view(r: Selected): LibraryFileView {
  return {
    fileId: r.fileId,
    folderId: r.folderId,
    relativePath: r.relativePath,
    name: r.name,
    durationMs: r.durationMs,
    sizeBytes: r.sizeBytes,
    missing: r.missingAt != null,
    missingAt: iso(r.missingAt),
    showId: r.showId,
    seasonId: r.seasonId,
    episodeId: r.episodeId,
    showTitle: r.showTitle ?? null,
    seasonNumber: r.seasonNumber ?? null,
    episodeNumber: r.episodeNumber ?? null,
    episodeTitle: r.episodeTitle ?? null,
  };
}

function filesQuery(exec: Exec = db) {
  return exec
    .select(fileSelect)
    .from(schema.playoutMediaFiles)
    .leftJoin(schema.shows, eq(schema.shows.id, schema.playoutMediaFiles.showId))
    .leftJoin(schema.episodes, eq(schema.episodes.id, schema.playoutMediaFiles.episodeId));
}

export interface LibraryView {
  folders: { id: string; label: string; files: LibraryFileView[] }[];
  scenes: string[];
}

/**
 * The whole library of a channel, grouped by folder, files by path.
 *
 * Read from ONE snapshot. The plugin replaces folders, files and scenes in one
 * transaction (`replaceLibrary`), but three reads on three pool connections can
 * land on either side of its commit: seen on 8 December 2026 in the end to end
 * test, a read just after the first send listed the three files under a bare
 * folder id with no scenes. A repeatable read, read only transaction sees the
 * list either wholly before or wholly after a send.
 */
export async function readLibrary(streamId: string): Promise<LibraryView> {
  const { folders, files, scenes } = await db.transaction(
    async (tx) => {
      const folders = await tx
        .select()
        .from(schema.playoutMediaFolders)
        .where(eq(schema.playoutMediaFolders.streamId, streamId))
        .orderBy(asc(schema.playoutMediaFolders.label));
      const files = await filesQuery(tx)
        .where(eq(schema.playoutMediaFiles.streamId, streamId))
        .orderBy(asc(schema.playoutMediaFiles.relativePath));
      const scenes = await listScenes(streamId, tx);
      return { folders, files, scenes };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  const byFolder = new Map<string, LibraryFileView[]>();
  for (const r of files) {
    const list = byFolder.get(r.folderId) ?? [];
    list.push(view(r as Selected));
    byFolder.set(r.folderId, list);
  }
  const out = folders.map((d) => ({ id: d.folderId, label: d.label, files: byFolder.get(d.folderId) ?? [] }));
  // A file whose folder row is somehow gone still shows, under its folder id.
  for (const [id, list] of byFolder) if (!folders.some((d) => d.folderId === id)) out.push({ id, label: id, files: list });
  return { folders: out, scenes };
}

/** Files by id (for the editor and the mapping routes). Any channel's files can be asked for, only this channel's are returned. */
export async function filesByIds(streamId: string, ids: string[]): Promise<LibraryFileView[]> {
  if (ids.length === 0) return [];
  const rows = await filesQuery().where(and(eq(schema.playoutMediaFiles.streamId, streamId), inArray(schema.playoutMediaFiles.fileId, ids)));
  return rows.map((r) => view(r as Selected));
}

/** Library search for the schedule editor: by file name, show title or episode title. */
export async function searchFiles(streamId: string, q: string, limit = 40): Promise<LibraryFileView[]> {
  const term = `%${q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  const rows = await filesQuery()
    .where(
      and(
        eq(schema.playoutMediaFiles.streamId, streamId),
        q.trim()
          ? sql`(${schema.playoutMediaFiles.name} ilike ${term} or ${schema.shows.title} ilike ${term} or ${schema.episodes.title} ilike ${term})`
          : undefined,
      ),
    )
    .orderBy(asc(schema.playoutMediaFiles.missingAt), asc(schema.playoutMediaFiles.relativePath))
    .limit(limit);
  return rows.map((r) => view(r as Selected));
}

export type MappingCheck =
  | { ok: true }
  | { ok: false; message: string };

/**
 * Is this mapping a real show, a season of that show and an episode of that
 * season? A season needs a show, and an episode needs its season.
 */
export async function checkMapping(m: FileMapping): Promise<MappingCheck> {
  if (!m.showId) {
    return m.seasonId || m.episodeId ? { ok: false, message: "Pick a show before a season or an episode." } : { ok: true };
  }
  const show = (await db.select({ id: schema.shows.id }).from(schema.shows).where(and(eq(schema.shows.id, m.showId), isNull(schema.shows.deletedAt))).limit(1))[0];
  if (!show) return { ok: false, message: "That show does not exist." };
  if (m.seasonId) {
    const s = (await db.select({ showId: schema.seasons.showId }).from(schema.seasons).where(eq(schema.seasons.id, m.seasonId)).limit(1))[0];
    if (!s || s.showId !== m.showId) return { ok: false, message: "That season is not part of the show." };
  }
  if (m.episodeId) {
    const e = (
      await db
        .select({ showId: schema.episodes.showId, seasonId: schema.episodes.seasonId })
        .from(schema.episodes)
        .where(and(eq(schema.episodes.id, m.episodeId), isNull(schema.episodes.deletedAt)))
        .limit(1)
    )[0];
    if (!e || e.showId !== m.showId) return { ok: false, message: "That episode is not part of the show." };
    if (m.seasonId && e.seasonId !== m.seasonId) return { ok: false, message: "That episode is not part of the season." };
  }
  return { ok: true };
}

/**
 * Write mappings (one per file) in one transaction. Returns each file as it was,
 * for the audit row. Files that do not belong to this channel are skipped.
 */
export async function writeMappings(
  streamId: string,
  mappings: { fileId: string; mapping: FileMapping }[],
): Promise<{ fileId: string; name: string; before: FileMapping; after: FileMapping }[]> {
  const f = schema.playoutMediaFiles;
  return db.transaction(async (tx) => {
    const out: { fileId: string; name: string; before: FileMapping; after: FileMapping }[] = [];
    for (const m of mappings) {
      const cur = (await tx.select().from(f).where(and(eq(f.streamId, streamId), eq(f.fileId, m.fileId))).limit(1))[0];
      if (!cur) continue;
      await tx
        .update(f)
        .set({ showId: m.mapping.showId, seasonId: m.mapping.seasonId, episodeId: m.mapping.episodeId })
        .where(and(eq(f.streamId, streamId), eq(f.fileId, m.fileId)));
      out.push({
        fileId: m.fileId,
        name: cur.name,
        before: { showId: cur.showId, seasonId: cur.seasonId, episodeId: cur.episodeId },
        after: m.mapping,
      });
    }
    return out;
  });
}

/** Seasons and episodes of a show, for picking and for the auto-match. */
export async function showTree(showId: string): Promise<{
  show: { id: string; title: string } | null;
  seasons: { id: string; seasonNumber: number; title: string }[];
  episodes: { id: string; seasonId: string; seasonNumber: number; episodeNumber: number; title: string }[];
}> {
  const show = (await db.select({ id: schema.shows.id, title: schema.shows.title }).from(schema.shows).where(and(eq(schema.shows.id, showId), isNull(schema.shows.deletedAt))).limit(1))[0] ?? null;
  if (!show) return { show: null, seasons: [], episodes: [] };
  const [seasons, episodes] = await Promise.all([
    db
      .select({ id: schema.seasons.id, seasonNumber: schema.seasons.seasonNumber, title: schema.seasons.title })
      .from(schema.seasons)
      .where(eq(schema.seasons.showId, showId))
      .orderBy(asc(schema.seasons.seasonNumber)),
    db
      .select({
        id: schema.episodes.id,
        seasonId: schema.episodes.seasonId,
        seasonNumber: schema.episodes.seasonNumber,
        episodeNumber: schema.episodes.episodeNumber,
        title: schema.episodes.title,
      })
      .from(schema.episodes)
      .where(and(eq(schema.episodes.showId, showId), isNull(schema.episodes.deletedAt)))
      .orderBy(asc(schema.episodes.seasonNumber), asc(schema.episodes.episodeNumber)),
  ]);
  return { show, seasons, episodes };
}

export async function searchShows(q: string, limit = 30): Promise<{ id: string; title: string }[]> {
  const term = `%${q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
  return db
    .select({ id: schema.shows.id, title: schema.shows.title })
    .from(schema.shows)
    .where(and(isNull(schema.shows.deletedAt), q.trim() ? sql`${schema.shows.title} ilike ${term}` : undefined))
    .orderBy(asc(schema.shows.title))
    .limit(limit);
}

/** The channels the playout screens can be pointed at: the main channel, and any with a key or a library. */
export async function playoutChannels(): Promise<{ id: string; name: string; isMain: boolean }[]> {
  const rows = await db
    .select({ id: schema.streams.id, name: schema.streams.title, isMain: schema.streams.isMainChannel })
    .from(schema.streams)
    .where(
      and(
        isNull(schema.streams.deletedAt),
        sql`(${schema.streams.isMainChannel} = true
          or exists (select 1 from playout_keys k where k.stream_id = ${schema.streams.id} and k.revoked_at is null)
          or exists (select 1 from playout_media_files m where m.stream_id = ${schema.streams.id}))`,
      ),
    )
    .orderBy(sql`${schema.streams.isMainChannel} desc`, asc(schema.streams.title));
  return rows;
}
