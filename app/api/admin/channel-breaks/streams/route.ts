import { NextResponse } from "next/server";
import { asc, desc, isNull } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { requireMinRole } from "@/lib/auth/guards";

/**
 * GET /api/admin/channel-breaks/streams - support_admin+.
 *
 * The streams an operator can give their own on-air cards to, with whether each
 * one already has some. Lean on purpose: the picker needs a name and a flag.
 */
export async function GET() {
  const guard = await requireMinRole("support_admin");
  if (!guard.ok) return guard.response;

  const rows = await db
    .select({
      id: schema.streams.id,
      title: schema.streams.title,
      isMainChannel: schema.streams.isMainChannel,
      isLive: schema.streams.isLive,
      onAir: schema.streams.onAirSettings,
    })
    .from(schema.streams)
    .where(isNull(schema.streams.deletedAt))
    .orderBy(desc(schema.streams.isMainChannel), asc(schema.streams.title))
    .limit(200);

  return NextResponse.json({
    streams: rows.map(({ onAir, ...s }) => ({ ...s, hasOwnSettings: Boolean(onAir) })),
  });
}
