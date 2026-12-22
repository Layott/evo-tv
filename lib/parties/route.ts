import "server-only";
import type { NextRequest } from "next/server";
import type { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/guards";
import { handle, PartyError } from "./http";
import { tokenSchema } from "./schema";

type User = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;

/** The shared opening of every signed-in party route: who is asking, and which party. */
export function memberRoute<P extends { token: string }>(
  run: (ctx: { req: NextRequest; user: User; token: string; params: P }) => Promise<NextResponse>,
) {
  return (req: NextRequest, { params }: { params: Promise<P> }) =>
    handle(async () => {
      const user = await getCurrentUser();
      if (!user) throw new PartyError("AUTH_REQUIRED");
      const p = await params;
      const token = tokenSchema.safeParse(p.token);
      if (!token.success) throw new PartyError("PARTY_NOT_FOUND");
      return run({ req, user, token: token.data, params: p });
    });
}
