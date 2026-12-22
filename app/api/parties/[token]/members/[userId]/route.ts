import { ok } from "@/lib/parties/http";
import { memberRoute } from "@/lib/parties/route";
import { removeMember } from "@/lib/parties/service";

/** DELETE : the host removes a guest, who cannot come back to this party. */
export const DELETE = memberRoute<{ token: string; userId: string }>(async ({ user, token, params }) => {
  await removeMember(token, user.id, params.userId);
  return ok({ removed: true });
});
