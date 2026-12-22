import { ok } from "@/lib/parties/http";
import { memberRoute } from "@/lib/parties/route";
import { leaveParty } from "@/lib/parties/service";

/** POST : leave. The host leaving ends the party. */
export const POST = memberRoute(async ({ user, token }) => {
  await leaveParty(token, user.id);
  return ok({ left: true });
});
