import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/guards";
import { handle, ok, PartyError } from "@/lib/parties/http";
import { createPartySchema } from "@/lib/parties/schema";
import { createParty, myParties, requireHostPlan } from "@/lib/parties/service";

/** GET /api/parties : the open parties the caller hosts or has joined. */
export async function GET() {
  return handle(async () => {
    const user = await getCurrentUser();
    if (!user) throw new PartyError("AUTH_REQUIRED");
    return ok(await myParties(user));
  });
}

/** POST /api/parties { targetType, targetId, name? } : Premium Plus starts a party. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const user = await getCurrentUser();
    if (!user) throw new PartyError("AUTH_REQUIRED");
    await requireHostPlan(user);
    const parsed = createPartySchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new PartyError("VALIDATION_FAILED");
    return ok(await createParty(user, parsed.data), 201);
  });
}
