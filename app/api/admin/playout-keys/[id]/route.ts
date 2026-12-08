import { NextResponse, type NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { auditShape, getKeyRow, revokeKey } from "@/lib/playout/keys";

/**
 * DELETE /api/admin/playout-keys/[id]   revoke. The row stays, so the log and the
 * list can still say what the key was and when it stopped working.
 */
export const dynamic = "force-dynamic";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const existing = await getKeyRow(id);
  if (!existing) return NextResponse.json({ error: "Key not found" }, { status: 404 });
  if (existing.revokedAt) return NextResponse.json({ error: "That key is already revoked." }, { status: 409 });

  const done = await revokeKey(id);
  if (!done) return NextResponse.json({ error: "That key is already revoked." }, { status: 409 });

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "broadcast",
    action: "playout.key.revoke",
    targetType: "playout_key",
    targetId: id,
    before: auditShape(done.before),
    after: auditShape(done.after),
    meta: { label: done.before.label },
  });

  return NextResponse.json({ ok: true });
}
