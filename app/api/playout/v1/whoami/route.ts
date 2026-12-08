import type { NextRequest } from "next/server";

import { authenticate } from "@/lib/playout/auth";
import { fail, ok } from "@/lib/playout/envelope";

/**
 * GET /api/playout/v1/whoami
 *
 * Lets a program test a key before saving it and say "Connected to <channel>
 * as <label>". Needs no particular scope: any live key may ask who it is.
 * Contract: docs/PLAYOUT-API.md.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticate(req, null);
    if (!auth.ok) return auth.response;
    const { key } = auth;
    return ok({
      channel: { id: key.stream.id, name: key.stream.name },
      keyLabel: key.label,
      scopes: key.scopes,
    });
  } catch {
    return fail("SERVER_ERROR", "Something went wrong on our side. Try again shortly.");
  }
}
