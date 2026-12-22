import { NextResponse, type NextRequest } from "next/server";
import { isAgentRequest } from "@/lib/restream/agent-auth";
import { recorderPlan } from "@/lib/recordings/service";

/**
 * GET /api/internal/recordings/plan
 *
 * What the recorder (deploy/restream/recorder.mjs) should record now. Same bearer secret as the restream relay,
 * which runs in the same image on the same network. Machine state, not an operator's edit, so no audit row.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isAgentRequest(req.headers.get("authorization"))) {
    return NextResponse.json({ error: "Forbidden", code: "agent_forbidden" }, { status: 403 });
  }
  return NextResponse.json(await recorderPlan());
}
