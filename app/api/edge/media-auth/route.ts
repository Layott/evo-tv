import { NextResponse, type NextRequest } from "next/server";

import { gatedFileAllowed } from "@/lib/access/edge";

export const dynamic = "force-dynamic";

/**
 * Asked by the edge (Caddy `forward_auth`) before it serves anything under /hls/t/<token>/. 200 lets nginx serve
 * the file, 403 refuses it. It answers nothing a caller could not learn by requesting the file itself.
 */
export async function GET(req: NextRequest) {
  const uri = req.headers.get("x-forwarded-uri") ?? "";
  const allowed = await gatedFileAllowed(uri);
  return new NextResponse(null, {
    status: allowed ? 200 : 403,
    headers: { "cache-control": "no-store", "access-control-allow-origin": "*" },
  });
}
