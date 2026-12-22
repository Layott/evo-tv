import { NextResponse, type NextRequest } from "next/server";

import { invitationError } from "@/lib/api/role-invitation-errors";
import { requireMinRole } from "@/lib/auth/guards";
import { revokeInvitation } from "@/lib/auth/role-grants";

/** Revoke: the emailed link stops working. */
export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireMinRole("admin");
  if (!guard.ok) return guard.response;
  const { id } = await ctx.params;
  const result = await revokeInvitation(id, { id: guard.user.id, role: guard.role });
  return result.ok ? NextResponse.json({ ok: true }) : invitationError(result.code);
}
