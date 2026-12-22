import { ok, PartyError } from "@/lib/parties/http";
import { memberRoute } from "@/lib/parties/route";
import { syncSchema } from "@/lib/parties/schema";
import { hostSync } from "@/lib/parties/service";

/** POST { playing, positionSec } : the host's player, sent on play, pause, seek and every few seconds. */
export const POST = memberRoute(async ({ req, user, token }) => {
  const parsed = syncSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw new PartyError("VALIDATION_FAILED");
  return ok(await hostSync(token, user.id, parsed.data));
});
