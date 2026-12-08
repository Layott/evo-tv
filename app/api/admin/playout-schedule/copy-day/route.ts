import { PLAYOUT_PLANNING, playoutRoom } from "@/lib/auth/capabilities";
import { NextResponse, type NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { auditProgramme, bad, channelFor } from "@/lib/playout/admin-api";
import { dayBounds, shiftToDay } from "@/lib/playout/editor";
import { copyDay } from "@/lib/playout/schedule-store";

/**
 * POST /api/admin/playout-schedule/copy-day   { streamId, from, to: ["YYYY-MM-DD", ...], replace? }
 *
 * Copies one channel day's programmes onto other days, keeping the time of day.
 * A target day that already has programmes is refused (409, naming the days)
 * unless `replace` is true, which removes them first.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const guard = await requireCapability(PLAYOUT_PLANNING);
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as { streamId?: string; from?: string; to?: unknown; replace?: unknown } | null;
  if (!body) return bad("Invalid JSON body");
  const channel = await channelFor(body.streamId ?? null);
  if (!channel) return bad("That channel does not exist.", 404);
  const from = dayBounds(body.from ?? "");
  if (!from || !body.from) return bad("from must be YYYY-MM-DD.");
  const dates = Array.from(new Set(Array.isArray(body.to) ? body.to.filter((d): d is string => typeof d === "string") : [])).filter((d) => d !== body.from);
  if (dates.length === 0) return bad("Pick at least one other day to copy to.");
  if (dates.length > 62) return bad("Copy to at most 62 days at once.");
  const targets = [];
  for (const date of dates) {
    const b = dayBounds(date);
    if (!b) return bad(`${date} is not a date (YYYY-MM-DD).`);
    targets.push({ date, start: b.start, end: b.end, shift: (i: { start: string; end: string }) => shiftToDay(i, body.from as string, date) });
  }

  const result = await copyDay({ streamId: channel.id, from, targets, replace: body.replace === true });
  if (!result.ok) {
    return NextResponse.json({ error: `These days already have programmes: ${result.busy.join(", ")}. Tick "replace" to overwrite them.`, busy: result.busy }, { status: 409 });
  }
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: playoutRoom(guard.role),
    action: "playout.schedule.copy_day",
    targetType: "playout_day",
    targetId: `${channel.id}:${body.from}`,
    before: result.removed.length ? Object.fromEntries(result.removed.map((r) => [r.id, auditProgramme(r)])) : null,
    after: Object.fromEntries(result.created.map((c) => [c.id, auditProgramme(c)])),
    meta: { channel: channel.name, from: body.from, to: dates, created: result.created.length, removed: result.removed.length },
  });
  return NextResponse.json({ created: result.created.length, removed: result.removed.length, days: dates.length });
}
