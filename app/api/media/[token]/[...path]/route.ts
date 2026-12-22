import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { mayStillPlay } from "@/lib/access/check";
import { gateableKey } from "@/lib/access/gate";
import { readMediaToken } from "@/lib/access/token";
import { storage, usingSpaces } from "@/lib/storage";
import { RUNGS } from "@/lib/video/rungs";
import { presignGet } from "@/lib/storage/spaces";

/**
 * GET /api/media/<token>/video.mp4            an uploaded video
 * GET /api/media/<token>/s/<storage key>      one segment of a recording stored closed
 *
 * The object itself is private. After the token and the viewer are checked this answers with a link signed for a
 * few minutes (a recording's segment) or for the length of a film (one file a player keeps reading from).
 */
export const dynamic = "force-dynamic";

const CORS = { "access-control-allow-origin": "*", "cache-control": "private, no-store" };
const refused = () => new NextResponse("Forbidden", { status: 403, headers: CORS });
const HD_FOLDERS = RUNGS.filter((r) => r.premiumOnly).map((r) => `/${r.suffix}/`);
const SEGMENT_LINK_SECONDS = 5 * 60;
const FILE_LINK_SECONDS = 3 * 3600;

async function keyFor(claims: { kind: string; id: string }, path: string[]): Promise<string | null> {
  if (claims.kind === "replay") {
    if (path[0] !== "s") return null;
    const [rec] = await db
      .select({ prefix: schema.streamRecordings.storagePrefix })
      .from(schema.streamRecordings)
      .where(eq(schema.streamRecordings.id, claims.id))
      .limit(1);
    const key = path.slice(1).join("/");
    // A token opens its own recording's folder and nothing else in storage.
    return rec && key.startsWith(`${rec.prefix}/`) && !key.includes("..") && key.endsWith(".ts") ? key : null;
  }
  if (claims.kind === "vod") {
    const [v] = await db.select().from(schema.vods).where(eq(schema.vods.id, claims.id)).limit(1);
    if (!v || v.deletedAt) return null;
    return gateableKey(v.hlsPath) ?? gateableKey(v.mp4Path);
  }
  if (claims.kind === "episode") {
    const [e] = await db.select().from(schema.episodes).where(eq(schema.episodes.id, claims.id)).limit(1);
    if (!e || e.deletedAt) return null;
    return gateableKey(e.hlsUrl);
  }
  if (claims.kind === "clip") {
    const [c] = await db.select().from(schema.clips).where(eq(schema.clips.id, claims.id)).limit(1);
    return c ? gateableKey(c.mp4Path) : null;
  }
  return null;
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string; path: string[] }> },
) {
  const { token, path } = await params;
  const claims = await readMediaToken(token);
  if (!claims || claims.sessionId === "internal") return refused();
  const still = await mayStillPlay(claims);
  if (!still) return refused();
  const key = await keyFor(claims, path);
  if (!key) return refused();
  // A recording's segments sit in one folder per rung: naming the 720p folder needs HD.
  if (claims.kind === "replay" && !still.hd && HD_FOLDERS.some((f) => key.includes(f))) return refused();

  if (usingSpaces) {
    const ttl = claims.kind === "replay" ? SEGMENT_LINK_SECONDS : FILE_LINK_SECONDS;
    return NextResponse.redirect(await presignGet(key, ttl), { status: 302, headers: CORS });
  }
  // Local development: no object store to sign for, so the bytes are sent from here.
  if (!(await storage.exists(key))) return new NextResponse("Not found", { status: 404, headers: CORS });
  return new NextResponse(new Uint8Array(await storage.read(key)), {
    headers: { ...CORS, "content-type": key.endsWith(".ts") ? "video/mp2t" : "video/mp4" },
  });
}
