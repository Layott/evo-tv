import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "@/lib/db";
import { requireMinRole } from "@/lib/auth/guards";
import {
  readChannelBreaks,
  readStreamOnAirOverride,
  resolveOnAir,
} from "@/lib/channel-breaks";
import { onAirCardsSchema } from "@/lib/channel-breaks-schema";
import { writeAudit } from "@/lib/api/audit";

/**
 * GET /api/admin/channel-breaks/streams/[id] - support_admin+.
 * PUT /api/admin/channel-breaks/streams/[id] - support_admin+.
 *
 * One stream's own on-air cards (lower third and full-screen card). `override`
 * is null when the stream uses the channel settings. `effective` is what is in
 * force, from the same `resolveOnAir` the public API uses.
 *
 * PUT `{ override: null }` hands the stream back to the channel settings.
 */

const putSchema = z.object({ override: onAirCardsSchema.nullable() });

async function streamExists(id: string): Promise<boolean> {
  const row = (
    await db
      .select({ id: schema.streams.id })
      .from(schema.streams)
      .where(eq(schema.streams.id, id))
      .limit(1)
  )[0];
  return Boolean(row);
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireMinRole("support_admin");
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  if (!(await streamExists(id))) {
    return NextResponse.json({ error: "Stream not found" }, { status: 404 });
  }
  const [channel, override] = await Promise.all([
    readChannelBreaks(),
    readStreamOnAirOverride(id),
  ]);
  return NextResponse.json({ override, effective: resolveOnAir(channel, override) });
}

export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireMinRole("support_admin");
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = putSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }
  if (!(await streamExists(id))) {
    return NextResponse.json({ error: "Stream not found" }, { status: 404 });
  }

  const before = await readStreamOnAirOverride(id);
  const after = parsed.data.override;

  await db
    .update(schema.streams)
    .set({ onAirSettings: (after as unknown as Record<string, unknown> | null) ?? null })
    .where(eq(schema.streams.id, id));

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "broadcast",
    action: "channel.breaks.stream.update",
    targetType: "stream",
    targetId: id,
    // Null on a side means "uses the channel settings".
    before: before as unknown as Record<string, unknown> | null,
    after: after as unknown as Record<string, unknown> | null,
  });

  const channel = await readChannelBreaks();
  return NextResponse.json({ override: after, effective: resolveOnAir(channel, after) });
}
