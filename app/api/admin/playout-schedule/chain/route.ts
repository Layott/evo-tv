import { PLAYOUT_PLANNING, playoutRoom } from "@/lib/auth/capabilities";
import { NextResponse, type NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { bad, channelFor } from "@/lib/playout/admin-api";
import { chainFrom, dayBounds } from "@/lib/playout/editor";
import { listBetween, updateProgrammes } from "@/lib/playout/schedule-store";

/**
 * POST /api/admin/playout-schedule/chain   { streamId, date, fromId }
 *
 * Chain times: every programme after `fromId` on that channel day starts when
 * the one before it ends, keeping its own length.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as { streamId?: string; date?: string; fromId?: string } | null;
  if (!body?.fromId) return bad("Say which programme to chain from.");
  const channel = await channelFor(body.streamId ?? null);
  if (!channel) return bad("That channel does not exist.", 404);
  const bounds = dayBounds(body.date ?? "");
  if (!bounds) return bad("date must be YYYY-MM-DD.");

  const day = await listBetween(channel.id, bounds.start, bounds.end);
  const moves = chainFrom(day, body.fromId);
  const done = moves.length ? await updateProgrammes(channel.id, moves.map((m) => ({ id: m.id, changes: { start: m.start, end: m.end } }))) : [];
  if (done.length) {
    await writeAudit({
      actorId: guard.user.id,
      actorRole: guard.role,
      capability: playoutRoom(guard.role),
      action: "playout.schedule.chain",
      targetType: "playout_day",
      targetId: `${channel.id}:${body.date}`,
      before: Object.fromEntries(done.map((d) => [d.before.id, { start: d.before.start, end: d.before.end }])),
      after: Object.fromEntries(done.map((d) => [d.after.id, { start: d.after.start, end: d.after.end }])),
      meta: { channel: channel.name, count: done.length },
    });
  }
  return NextResponse.json({ moved: done.length });
}
