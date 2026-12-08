import { PLAYOUT_PLANNING, playoutRoom } from "@/lib/auth/capabilities";
import { NextResponse, type NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { auditProgramme, bad, channelFor, fileInfo, loadFile } from "@/lib/playout/admin-api";
import { listScenes } from "@/lib/playout/library-store";
import { buildPatched, type Draft } from "@/lib/playout/programme";
import { deleteProgrammes, getLive, updateProgrammes } from "@/lib/playout/schedule-store";

/**
 * PATCH  /api/admin/playout-schedule/:id   edit a programme (a new start moves it, a new file or In/Out re-times it)
 * DELETE /api/admin/playout-schedule/:id   remove it (the plugin is told through the changes feed)
 *
 * The channel comes from `streamId` in the body (PATCH) or the query (DELETE).
 */
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as (Draft & { streamId?: string }) | null;
  if (!body) return bad("Invalid JSON body");
  const channel = await channelFor(typeof body.streamId === "string" ? body.streamId : null);
  if (!channel) return bad("That channel does not exist.", 404);
  const existing = await getLive(channel.id, id);
  if (!existing) return bad("That programme no longer exists.", 404);

  const fileId = body.fileId !== undefined ? body.fileId : existing.fileId;
  const file = body.kind === "live" ? null : await loadFile(channel.id, fileId);
  if (body.fileId && !file) return bad("That video is not in this channel's library.", 422);
  const built = buildPatched(existing, body, file ? fileInfo(file) : null, await listScenes(channel.id));
  if (!built.ok) return bad(built.message, 422);

  const [done] = await updateProgrammes(channel.id, [{ id, changes: built.programme }]);
  if (!done) return bad("That programme no longer exists.", 404);
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: playoutRoom(guard.role),
    action: "playout.schedule.edit",
    targetType: "playout_item",
    targetId: id,
    before: auditProgramme(done.before),
    after: auditProgramme(done.after),
    meta: { channel: channel.name, channelId: channel.id, title: done.after.title },
  });
  return NextResponse.json({ item: { ...done.after, file: await loadFile(channel.id, done.after.fileId) } });
}

export async function DELETE(req: NextRequest, ctx: Ctx) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  const channel = await channelFor(req.nextUrl.searchParams.get("streamId"));
  if (!channel) return bad("That channel does not exist.", 404);
  const [before] = await deleteProgrammes(channel.id, [id]);
  if (!before) return bad("That programme no longer exists.", 404);
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: playoutRoom(guard.role),
    action: "playout.schedule.delete",
    targetType: "playout_item",
    targetId: id,
    before: auditProgramme(before),
    after: null,
    meta: { channel: channel.name, channelId: channel.id, title: before.title },
  });
  return NextResponse.json({ ok: true });
}
