import "server-only";

import { getSession } from "@/lib/auth/guards";
import { accessFor, mayStillPlay, screenRefusal, type AccessAnswer } from "@/lib/access/check";
import { mintMediaToken, readMediaToken } from "@/lib/access/token";
import { viewerFor } from "@/lib/api/playback";

/**
 * Who may play a recording: live rewind and the replay. The master and every rung playlist ask here; the decision is
 * the same one every other video gets (lib/access/check.ts).
 */

export type ReplayAccess = { ok: true; hd: boolean; token: string } | Extract<AccessAnswer, { ok: false }>;

/** Proof is a token bound to a session (the app's native player can send nothing else), or the session itself. */
export async function replayAccess(rec: { id: string }, rawToken: string | null): Promise<ReplayAccess> {
  const claims = await readMediaToken(rawToken);
  if (claims && claims.kind === "replay" && claims.id === rec.id) {
    const still = await mayStillPlay(claims);
    if (still) return { ok: true, hd: still.hd, token: rawToken! };
  }
  const session = await getSession();
  if (!session?.user) return { ok: false, status: 401, code: "AUTH_REQUIRED" };
  const user = session.user as { id: string; role?: string };
  const viewer = await viewerFor(user, session.session.id);
  const access = await accessFor({ kind: "replay", id: rec.id }, viewer);
  if (!access.ok) return access;
  const full = await screenRefusal({ userId: user.id, role: user.role, sessionId: session.session.id });
  if (full) return full;
  const token = mintMediaToken({
    kind: "replay",
    id: rec.id,
    userId: user.id,
    sessionId: session.session.id,
    hd: access.hd,
  });
  return { ok: true, hd: access.hd, token };
}
