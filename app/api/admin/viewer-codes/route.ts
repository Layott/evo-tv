import { NextResponse, type NextRequest } from "next/server";

import { requireMinRole } from "@/lib/auth/guards";
import { writeAudit } from "@/lib/api/audit-write";
import { findViewerCode, normaliseViewerCode } from "@/lib/playback/viewer-code";

/**
 * GET /api/admin/viewer-codes?code=XXXX-XXXX
 *
 * Which account was shown this code on the player. Moderator+, and every lookup is written to the audit log,
 * because it turns an anonymous code into a named person.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const guard = await requireMinRole("moderator");
  if (!guard.ok) return guard.response;

  const code = normaliseViewerCode(req.nextUrl.searchParams.get("code") ?? "");
  if (!code) {
    return NextResponse.json(
      { status: "error", code: "VALIDATION_FAILED", message: "A code is 8 letters and numbers." },
      { status: 422 },
    );
  }

  const match = await findViewerCode(code);
  await writeAudit({
    actorId: guard.user.id,
    capability: "broadcast",
    action: "viewer_code.lookup",
    targetType: match ? "user" : "viewer_code",
    targetId: match?.userId ?? code,
    // Nothing changes; what is recorded is which code was turned into which account.
    before: { lookedUpCode: null, found: null },
    after: { lookedUpCode: code, found: Boolean(match) },
  });
  return NextResponse.json({ status: "ok", data: { code, match } });
}
