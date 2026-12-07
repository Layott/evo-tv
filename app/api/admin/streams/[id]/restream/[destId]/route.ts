import { NextResponse, type NextRequest } from "next/server";
import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { isPlatform, validateDestinationKey, validateIngestUrl, type Platform } from "@/lib/restream/platforms";
import { auditShape, deleteDestination, getOne, toView, updateDestination } from "@/lib/restream/store";
import { SecretBoxKeyError } from "@/lib/crypto/secret-box";

/**
 * PATCH  /api/admin/streams/[id]/restream/[destId]   label, ingestUrl, enabled, streamKey (replace)
 * DELETE /api/admin/streams/[id]/restream/[destId]
 */
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; destId: string }> };

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const { id, destId } = await params;
  const existing = await getOne(id, destId);
  if (!existing) return new NextResponse("Destination not found", { status: 404 });

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

  const patch: { label?: string; ingestUrl?: string; enabled?: boolean; key?: string; platform?: Platform } = {};
  if ("label" in body) {
    if (typeof body.label !== "string") return NextResponse.json({ error: "label must be a string" }, { status: 400 });
    patch.label = body.label.trim().slice(0, 80);
  }
  if ("platform" in body) {
    if (!isPlatform(body.platform)) return NextResponse.json({ error: "Unknown platform" }, { status: 400 });
    patch.platform = body.platform;
  }
  if ("ingestUrl" in body) {
    const url = validateIngestUrl(body.ingestUrl, { allowInternal: process.env.RESTREAM_ALLOW_INTERNAL === "1" });
    if (!url.ok) return NextResponse.json({ error: url.error }, { status: 400 });
    patch.ingestUrl = url.url;
  }
  if ("enabled" in body) {
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled must be a boolean" }, { status: 400 });
    patch.enabled = body.enabled;
  }
  if ("streamKey" in body) {
    const key = validateDestinationKey(body.streamKey);
    if (!key.ok) return NextResponse.json({ error: key.error }, { status: 400 });
    patch.key = key.key;
  }
  if (Object.keys(patch).length === 0) return NextResponse.json({ error: "No fields to update" }, { status: 400 });

  let next;
  try {
    next = await updateDestination(existing, patch);
  } catch (err) {
    if (err instanceof SecretBoxKeyError) {
      return NextResponse.json({ error: "Restream keys cannot be stored: SECRET_BOX_KEY is not set on the server" }, { status: 503 });
    }
    throw err;
  }

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "broadcast",
    action: "stream.destination.update",
    targetType: "stream_destination",
    targetId: destId,
    before: auditShape(existing),
    after: auditShape(next),
    meta: { streamId: id, label: next.label, fields: Object.keys(patch).map((f) => (f === "key" ? "streamKey" : f)) },
  });

  return NextResponse.json({ destination: toView(next) });
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const guard = await requireCapability("broadcast");
  if (!guard.ok) return guard.response;
  const { id, destId } = await params;
  const existing = await getOne(id, destId);
  if (!existing) return new NextResponse("Destination not found", { status: 404 });

  await deleteDestination(destId);

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "broadcast",
    action: "stream.destination.delete",
    targetType: "stream_destination",
    targetId: destId,
    before: auditShape(existing),
    after: null,
    meta: { streamId: id, label: existing.label },
  });

  return NextResponse.json({ ok: true });
}
