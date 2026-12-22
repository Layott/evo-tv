import { PLAYOUT_PLANNING, playoutRoom } from "@/lib/auth/capabilities";
import { NextResponse, type NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { refreshShowStatus } from "@/lib/api/show-state";
import { bad, channelFor } from "@/lib/playout/admin-api";
import { checkMapping, playoutChannels, readLibrary, searchFiles, writeMappings, type FileMapping } from "@/lib/playout/library-store";

/**
 * GET   /api/admin/playout-library?streamId=   the channel's media list, by folder, with what each file is mapped to
 * GET   /api/admin/playout-library?streamId=&view=files&search=text   a flat list for the schedule editor's picker
 *       (`view=files` says so even when the search box is empty: the client drops an empty `search=`, and without
 *       `view` the request would get the folder view, which has no `files`; that crashed Add programme until 8 December 2026)
 * PATCH /api/admin/playout-library   map files to a show, season and episode (one or many); null clears
 *
 * Room: editorial. Mapping a video to a show is planning what airs, the same
 * room that holds the shows and the schedule. Playout KEYS stay in broadcast.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const q = req.nextUrl.searchParams;
  const channel = await channelFor(q.get("streamId"));
  if (!channel) return bad("That channel does not exist.", 404);
  const search = q.get("search");
  if (q.get("view") === "files" || search !== null) {
    return NextResponse.json({ files: await searchFiles(channel.id, search ?? "") });
  }
  const [library, channels] = await Promise.all([readLibrary(channel.id), playoutChannels()]);
  return NextResponse.json({ channel, channels, ...library });
}

const id = (v: unknown): string | null => (typeof v === "string" && v.length > 0 && v.length <= 100 ? v : null);

export async function PATCH(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as { streamId?: unknown; mappings?: unknown } | null;
  if (!body || !Array.isArray(body.mappings) || body.mappings.length === 0) return bad("Send at least one mapping.");
  if (body.mappings.length > 5000) return bad("Map at most 5000 files at once.");
  const channel = await channelFor(typeof body.streamId === "string" ? body.streamId : null);
  if (!channel) return bad("That channel does not exist.", 404);

  const parsed: { fileId: string; mapping: FileMapping }[] = [];
  for (const m of body.mappings as Record<string, unknown>[]) {
    const fileId = id(m?.fileId);
    if (!fileId) return bad("Every mapping needs a fileId.");
    parsed.push({ fileId, mapping: { showId: id(m.showId), seasonId: id(m.seasonId), episodeId: id(m.episodeId) } });
  }
  // One check per distinct mapping, not per file: a folder of 200 files maps to a handful of seasons.
  const checked = new Map<string, Awaited<ReturnType<typeof checkMapping>>>();
  for (const p of parsed) {
    const k = `${p.mapping.showId}|${p.mapping.seasonId}|${p.mapping.episodeId}`;
    if (!checked.has(k)) checked.set(k, await checkMapping(p.mapping));
    const r = checked.get(k)!;
    if (!r.ok) return bad(r.message, 422);
  }

  const done = await writeMappings(channel.id, parsed);
  const changed = done.filter((d) => d.before.showId !== d.after.showId || d.before.seasonId !== d.after.seasonId || d.before.episodeId !== d.after.episodeId);
  if (changed.length) {
    await writeAudit({
      actorId: guard.user.id,
      actorRole: guard.role,
      capability: playoutRoom(guard.role),
      action: "playout.library.map",
      targetType: "playout_library",
      targetId: channel.id,
      before: Object.fromEntries(changed.map((d) => [d.fileId, d.before])),
      after: Object.fromEntries(changed.map((d) => [d.fileId, d.after])),
      meta: { channel: channel.name, files: changed.map((d) => d.name).slice(0, 50), count: changed.length },
    });
  }
  // A show gains or loses airings when its files move, so its status is worked out again now.
  const shows = new Set(changed.flatMap((d) => [d.before.showId, d.after.showId]).filter((s): s is string => Boolean(s)));
  for (const showId of shows) await refreshShowStatus(showId);
  return NextResponse.json({ mapped: done.length, changed: changed.length });
}
