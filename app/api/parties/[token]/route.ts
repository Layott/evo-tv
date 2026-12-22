import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/guards";
import { handle, ok, PartyError } from "@/lib/parties/http";
import { memberRoute } from "@/lib/parties/route";
import { tokenSchema } from "@/lib/parties/schema";
import { endParty, getRoom } from "@/lib/parties/service";

/** GET /api/parties/[token] : the invite link. Public; signed out gets no playback and no member list. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  return handle(async () => {
    const token = tokenSchema.safeParse((await params).token);
    if (!token.success) throw new PartyError("PARTY_NOT_FOUND");
    return ok(await getRoom(token.data, await getCurrentUser()));
  });
}

/** DELETE /api/parties/[token] : the host ends it. */
export const DELETE = memberRoute(async ({ user, token }) => {
  await endParty(token, user.id);
  return ok({ ended: true });
});
