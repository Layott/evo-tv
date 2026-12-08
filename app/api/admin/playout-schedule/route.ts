import { PLAYOUT_PLANNING, playoutRoom } from "@/lib/auth/capabilities";
import { NextResponse, type NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { auditProgramme, bad, channelFor, fileInfo, loadFile } from "@/lib/playout/admin-api";
import { dayBounds } from "@/lib/playout/editor";
import { filesByIds, listScenes, playoutChannels } from "@/lib/playout/library-store";
import { buildNew, type Draft } from "@/lib/playout/programme";
import { createProgramme, listBetween, releaseDay } from "@/lib/playout/schedule-store";

/**
 * GET  /api/admin/playout-schedule?streamId=&date=YYYY-MM-DD   one channel day (Africa/Lagos) with its files
 * POST /api/admin/playout-schedule                              add a programme
 * DELETE /api/admin/playout-schedule?streamId=&date=            hand the day back to the weekly rotation
 *
 * The website's side of the two-way schedule. A programme written here carries
 * origin "website" and updatedAt now, flows to the plugin through the changes
 * feed, and shows in the public guide at once. Room: editorial, the room that
 * plans what airs (the plugin's keys stay in broadcast).
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const q = req.nextUrl.searchParams;
  const channel = await channelFor(q.get("streamId"));
  if (!channel) return bad("That channel does not exist.", 404);
  const bounds = dayBounds(q.get("date") ?? "");
  if (!bounds) return bad("date must be YYYY-MM-DD.");

  const items = await listBetween(channel.id, bounds.start, bounds.end);
  const [files, scenes, channels] = await Promise.all([
    filesByIds(channel.id, Array.from(new Set(items.map((i) => i.fileId).filter((x): x is string => !!x)))),
    listScenes(channel.id),
    playoutChannels(),
  ]);
  const byId = new Map(files.map((f) => [f.fileId, f]));
  return NextResponse.json({
    channel,
    channels,
    date: q.get("date"),
    dayStart: bounds.start,
    dayEnd: bounds.end,
    scenes,
    items: items.map((i) => ({ ...i, file: i.fileId ? (byId.get(i.fileId) ?? null) : null })),
  });
}

export async function POST(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as (Draft & { streamId?: string }) | null;
  if (!body) return bad("Invalid JSON body");
  const channel = await channelFor(typeof body.streamId === "string" ? body.streamId : null);
  if (!channel) return bad("That channel does not exist.", 404);

  const file = body.kind === "live" ? null : await loadFile(channel.id, body.fileId);
  if (body.kind !== "live" && body.fileId && !file) return bad("That video is not in this channel's library.", 422);
  const built = buildNew(body, file ? fileInfo(file) : null, await listScenes(channel.id));
  if (!built.ok) return bad(built.message, 422);

  const created = await createProgramme(channel.id, built.programme);
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: playoutRoom(guard.role),
    action: "playout.schedule.add",
    targetType: "playout_item",
    targetId: created.id,
    before: null,
    after: auditProgramme(created),
    meta: { channel: channel.name, channelId: channel.id },
  });
  return NextResponse.json({ item: { ...created, file } }, { status: 201 });
}

/** Remove every programme of the day and let the guide show the weekly rotation there again. */
export async function DELETE(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const q = req.nextUrl.searchParams;
  const channel = await channelFor(q.get("streamId"));
  if (!channel) return bad("That channel does not exist.", 404);
  const date = q.get("date") ?? "";
  if (!dayBounds(date)) return bad("date must be YYYY-MM-DD.");
  const removed = await releaseDay(channel.id, date);
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: playoutRoom(guard.role),
    action: "playout.schedule.release_day",
    targetType: "playout_day",
    targetId: `${channel.id}:${date}`,
    before: Object.fromEntries(removed.map((r) => [r.id, auditProgramme(r)])),
    after: null,
    meta: { channel: channel.name, date, removed: removed.length },
  });
  return NextResponse.json({ removed: removed.length });
}
