import "server-only";

import { NextResponse } from "next/server";

/**
 * Response for a replay playlist. A finished recording never changes, so its playlists may be cached; one that is
 * still recording grows every two seconds and must not be.
 */
export function playlistResponse(body: string, cacheable: boolean): NextResponse {
  return new NextResponse(body, {
    status: 200,
    headers: {
      "content-type": "application/vnd.apple.mpegurl",
      "cache-control": cacheable ? "public, max-age=3600" : "no-cache, no-store, must-revalidate",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, HEAD, OPTIONS",
      "x-content-type-options": "nosniff",
    },
  });
}

export function notFound(): NextResponse {
  return new NextResponse("Not found", { status: 404, headers: { "access-control-allow-origin": "*" } });
}
