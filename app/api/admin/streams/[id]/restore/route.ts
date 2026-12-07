import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";

/**
 * POST /api/admin/streams/[id]/restore
 *
 * Reverts a soft-deleted stream (sets deletedAt back to null). Does NOT
 * restart the broadcast - admin can manually go live again, or leave it
 * as a historical row visible in the admin UI.
 *
 * The main channel: `is_main_channel` survives a soft delete, and a unique
 * partial index (migration 0034) allows one true row in the whole table.
 * Setting another stream as main clears every true row, deleted ones included,
 * so a restored stream is the main channel only if nothing replaced it while it
 * was in the bin, and two can never coexist. The answer says which, so the UI
 * can tell the operator instead of leaving them to find out on the home page.
 *
 * Requires admin+.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const row = (
    await db.select().from(schema.streams).where(eq(schema.streams.id, id)).limit(1)
  )[0];
  if (!row) return new NextResponse("Stream not found", { status: 404 });
  if (!row.deletedAt) {
    return NextResponse.json({ error: "Stream is not deleted" }, { status: 409 });
  }

  await db.update(schema.streams).set({ deletedAt: null }).where(eq(schema.streams.id, id));

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "broadcast",
    action: "stream.restore",
    before: { deletedAt: row.deletedAt, isMainChannel: row.isMainChannel },
    after: { deletedAt: null, isMainChannel: row.isMainChannel },
    targetType: "stream",
    targetId: id,
    meta: { role: guard.role, streamerName: row.streamerName, channelId: row.channelId },
  });

  return NextResponse.json({
    ok: true,
    streamId: id,
    isMainChannel: row.isMainChannel,
  });
}
