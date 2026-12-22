import { NextResponse } from "next/server";
import { requireMinRole } from "@/lib/auth/guards";
import { ROLE_CATALOG } from "@/lib/auth/role-catalog";

/**
 * GET /api/admin/roles : the role catalog, so a client that cannot import it
 * (the app) asks for it and keeps no copy of its own. Staff only.
 */
export async function GET() {
  const guard = await requireMinRole("support_admin");
  if (!guard.ok) return guard.response;
  return NextResponse.json({ status: "ok", data: ROLE_CATALOG });
}
