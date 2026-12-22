import { ok } from "@/lib/parties/http";
import { memberRoute } from "@/lib/parties/route";
import { getRoom, joinParty } from "@/lib/parties/service";

/** POST : take a seat. Answers with the room, so one round trip is enough. */
export const POST = memberRoute(async ({ user, token }) => {
  await joinParty(token, user);
  return ok(await getRoom(token, user));
});
