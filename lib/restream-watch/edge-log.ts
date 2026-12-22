import "server-only";
import { open, stat } from "node:fs/promises";

import { decodeMediaToken } from "@/lib/access/token";

import { recordSighting } from "./activity";
import { parseEdgeLog } from "./edge-parse";
import { readState, writeState } from "./state";

/**
 * Segments never pass through the app: nginx serves them and Caddy, in front, writes each request to a log
 * (deploy/Caddyfile). This reads what was added since last time.
 */

export const EDGE_LOG_PATH = () => process.env.EDGE_LOG_PATH ?? "/srv/evotv/edge-log/hls.log";
const MAX_READ = 20 * 1024 * 1024;

const PRIVATE = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$|f[cd])/;

/** Reads the new part of the log into the activity table. Returns how many sources it saw. */
export async function ingestEdgeLog(path: string = EDGE_LOG_PATH()): Promise<{ read: boolean; sources: number }> {
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    return { read: false, sources: 0 };
  }
  let offset = (await readState<{ offset: number }>("edge-log"))?.offset ?? 0;
  if (offset > size) offset = 0; // rotated
  if (size - offset > MAX_READ) offset = size - MAX_READ;
  if (size === offset) return { read: true, sources: 0 };

  const file = await open(path, "r");
  let text: string;
  try {
    const buffer = Buffer.alloc(size - offset);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, offset);
    const whole = buffer.subarray(0, bytesRead).lastIndexOf(10) + 1;
    text = buffer.subarray(0, whole).toString("utf8");
    offset += whole;
  } finally {
    await file.close();
  }
  await writeState("edge-log", { offset });

  // The server's own reads carry a token with no account, which reads as no one.
  const hits = parseEdgeLog(text, (token) => decodeMediaToken(token)?.userId || null).filter((h) => !PRIVATE.test(h.ip));
  for (const h of hits) {
    await recordSighting({
      userId: h.userId,
      ip: h.ip,
      userAgent: h.userAgent,
      segmentRequests: h.segments,
      masterRequests: h.playlists,
      from: h.from,
      at: h.at,
    });
  }
  return { read: true, sources: hits.length };
}
