import { NextResponse } from "next/server";

import { requireMinRole } from "@/lib/auth/guards";
import { listOpenInvitations } from "@/lib/auth/role-grants";

/** Invitations still waiting to be accepted. */
export async function GET() {
  const guard = await requireMinRole("admin");
  if (!guard.ok) return guard.response;
  return NextResponse.json({ invitations: await listOpenInvitations() });
}
