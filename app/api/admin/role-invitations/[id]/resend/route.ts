import { NextResponse, type NextRequest } from "next/server";

import { invitationError } from "@/lib/api/role-invitation-errors";
import { requireMinRole } from "@/lib/auth/guards";
import { hitRoleMail, resendInvitation } from "@/lib/auth/role-grants";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const guard = await requireMinRole("admin");
  if (!guard.ok) return guard.response;
  if (!hitRoleMail(guard.user.id).ok) return invitationError("RATE_LIMITED");
  const { id } = await ctx.params;
  const result = await resendInvitation(id, {
    id: guard.user.id,
    role: guard.role,
    name: guard.user.name,
  });
  if (!result.ok) return invitationError(result.code);
  return NextResponse.json({ ok: true, invitation: result.invitation, emailed: result.emailed });
}
