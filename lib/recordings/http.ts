import "server-only";

import { NextResponse } from "next/server";

/**
 * Response for a replay playlist. A finished recording never changes, so the viewer's own player may cache it; one
 * that is still recording grows every two seconds and must not be. Never a shared cache: who may read it depends on
 * who asks.
 */
export function playlistResponse(body: string, cacheable: boolean): NextResponse {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "application/vnd.apple.mpegurl",
      "cache-control": cacheable ? "private, max-age=3600" : "no-cache, no-store, must-revalidate",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, HEAD, OPTIONS",
      "x-content-type-options": "nosniff",
    },
  });
}

export function refused(access: { status: number; code: string; message?: string }): NextResponse {
  return NextResponse.json(
    { status: "error", code: access.code, message: access.message ?? "You cannot play this video" },
    { status: access.status, headers: { "access-control-allow-origin": "*", "cache-control": "no-store" } },
  );
}

export function notFound(): NextResponse {
  return new NextResponse("Not found", { status: 404, headers: { "access-control-allow-origin": "*" } });
}
