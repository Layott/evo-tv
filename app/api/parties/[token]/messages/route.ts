import { ok, PartyError } from "@/lib/parties/http";
import { memberRoute } from "@/lib/parties/route";
import { messageSchema } from "@/lib/parties/schema";
import { listMessages, postMessage } from "@/lib/parties/service";

export const GET = memberRoute(async ({ user, token }) => ok(await listMessages(token, user.id)));

export const POST = memberRoute(async ({ req, user, token }) => {
  const parsed = messageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) throw new PartyError("VALIDATION_FAILED");
  return ok(await postMessage(token, user.id, parsed.data.body), 201);
});
