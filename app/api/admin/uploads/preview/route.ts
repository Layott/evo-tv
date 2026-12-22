import { NextResponse, type NextRequest } from "next/server";

import { gateableKey } from "@/lib/access/gate";
import { requireAdminFromRequest } from "@/lib/api/admin";
import { usingSpaces } from "@/lib/storage";
import { presignGet } from "@/lib/storage/spaces";

/** GET /api/admin/uploads/preview?url=: catalogue videos are closed to the public, so the dashboard asks for a link. */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const guard = await requireAdminFromRequest();
  if (!guard.ok) return guard.response;
  const key = gateableKey(req.nextUrl.searchParams.get("url") ?? "");
  if (!key || !usingSpaces) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(await presignGet(key, 3600), { status: 302, headers: { "cache-control": "no-store" } });
}
