import "server-only";
import type { NextRequest, NextResponse } from "next/server";

import { requestOrigin } from "@/lib/api/audit-diff";
import { fail, rateLimited } from "./envelope";
import { bearerFrom, type PlayoutScope } from "./key-format";
import { resolveKey, touchKey, type AuthedKey } from "./keys";
import { hit, LIMITS } from "./rate-limit";

export type PlayoutAuth =
  | { ok: true; key: AuthedKey; ip: string | null }
  | { ok: false; response: NextResponse };

/**
 * The one door of the playout API: bearer key in, channel out, or a ready
 * envelope response. Order matters: the address limit runs before any database
 * work so a flood of bad keys costs memory only, failed attempts are counted
 * per address so guessing is slowed, and the per key limit runs after the key is
 * known.
 */
export async function authenticate(req: NextRequest, scope: PlayoutScope | null): Promise<PlayoutAuth> {
  const { ip } = requestOrigin(req.headers);
  const ipName = ip ?? "unknown";

  const byIp = hit(`ip:${ipName}`, LIMITS.perIpPerMin, LIMITS.windowMs);
  if (!byIp.ok) return { ok: false, response: rateLimited(byIp.retryAfterSec) };

  const refuse = (): PlayoutAuth => {
    const bad = hit(`bad:${ipName}`, LIMITS.failedAuthPerIpPerMin, LIMITS.windowMs);
    if (!bad.ok) return { ok: false, response: rateLimited(bad.retryAfterSec) };
    return { ok: false, response: fail("UNAUTHORIZED", "Missing, unknown or revoked playout key.") };
  };

  const presented = bearerFrom(req.headers.get("authorization"));
  if (!presented) return refuse();
  const key = await resolveKey(presented);
  if (!key) return refuse();

  const byKey = hit(`key:${key.keyId}`, LIMITS.perKeyPerMin, LIMITS.windowMs);
  if (!byKey.ok) return { ok: false, response: rateLimited(byKey.retryAfterSec) };

  if (scope && !key.scopes.includes(scope)) {
    return {
      ok: false,
      response: fail("FORBIDDEN_CHANNEL", `This key is not allowed to use "${scope}". Ask an admin for a key with that scope.`),
    };
  }
  await touchKey(key.keyId, ip).catch(() => undefined);
  return { ok: true, key, ip };
}

/** A body `channel` is informational, but when present it must name this key's channel (id or name). */
export function channelMatches(claimed: string | undefined, key: AuthedKey): boolean {
  if (claimed == null || claimed === "") return true;
  const c = claimed.trim().toLowerCase();
  return c === key.stream.id.toLowerCase() || c === key.stream.name.trim().toLowerCase();
}
