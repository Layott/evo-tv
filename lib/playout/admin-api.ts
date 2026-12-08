import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { NextResponse } from "next/server";

import { db, schema } from "@/lib/db";

/**
 * Small helpers the playout admin routes share: which channel a request means,
 * and the plain JSON error every one of them answers with.
 */
export function bad(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

/** The channel a request names, or the main channel when it names none. Null when it does not exist. */
export async function channelFor(streamId: string | null | undefined): Promise<{ id: string; name: string } | null> {
  const t = schema.streams;
  const rows = streamId
    ? await db.select({ id: t.id, name: t.title }).from(t).where(and(eq(t.id, streamId), isNull(t.deletedAt))).limit(1)
    : await db.select({ id: t.id, name: t.title }).from(t).where(and(eq(t.isMainChannel, true), isNull(t.deletedAt))).limit(1);
  return rows[0] ?? null;
}

import { filesByIds, type LibraryFileView } from "./library-store";
import type { FileInfo } from "./programme";

export function fileInfo(f: LibraryFileView): FileInfo {
  return {
    fileId: f.fileId,
    name: f.name,
    durationMs: f.durationMs,
    showTitle: f.showTitle,
    seasonNumber: f.seasonNumber,
    episodeNumber: f.episodeNumber,
    episodeTitle: f.episodeTitle,
  };
}

export async function loadFile(streamId: string, fileId: string | null | undefined): Promise<LibraryFileView | null> {
  if (!fileId) return null;
  return (await filesByIds(streamId, [fileId]))[0] ?? null;
}

/** What the audit log keeps of a programme: the fields an operator edits. */
export function auditProgramme(i: {
  start: string;
  end: string;
  title: string;
  subtitle: string;
  kind: string;
  fileId: string | null;
  inPointMs: number;
  outPointMs: number;
  scene: string | null;
}): Record<string, unknown> {
  return {
    start: i.start,
    end: i.end,
    title: i.title,
    subtitle: i.subtitle,
    kind: i.kind,
    fileId: i.fileId,
    inPointMs: i.inPointMs,
    outPointMs: i.outPointMs,
    scene: i.scene,
  };
}
