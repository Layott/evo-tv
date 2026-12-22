import "server-only";

import { RUNGS } from "@/lib/video/rungs";
import { mayStillPlay } from "./check";
import { readMediaToken } from "./token";

const HD_SUFFIXES = RUNGS.filter((r) => r.premiumOnly).map((r) => r.suffix as string);
const FILE = /^([A-Za-z0-9_-]+?)(_low|_mid|_hi|_fhd)?(?:-\d+\.ts|\.m3u8)$/;

/** Whether the request for `/hls/t/<token>/<file>` may be served. */
export async function gatedFileAllowed(uri: string): Promise<boolean> {
  const m = /^\/hls\/t\/([A-Za-z0-9_.-]+)\/([^/?]+)(?:\?.*)?$/.exec(uri);
  if (!m) return false;
  const claims = await readMediaToken(m[1]);
  const file = FILE.exec(m[2]!);
  if (!claims || claims.kind !== "stream" || !file) return false;
  // One token, one stream: it opens that channel's files and no other's.
  if (file[1] !== claims.id) return false;
  const still = await mayStillPlay(claims);
  if (!still) return false;
  return !file[2] || !HD_SUFFIXES.includes(file[2]) || still.hd;
}
