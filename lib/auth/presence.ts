import "server-only";
import { sql } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { PRESENCE_TOUCH_MS, shouldTouch } from "./presence-rules";

/**
 * Presence has one owner: this file writes `user.last_seen_at`, nothing else
 * does. It is called from `getSession()` in `guards.ts`, the one place every
 * authenticated request (browser cookie or app bearer token) resolves its user.
 *
 * Why user level and not session level: the Users page asks "when was this
 * person last here", and a person can hold several sessions (laptop and phone).
 * One column on the user answers that without a join or a max over sessions.
 *
 * Cost: an in-process map short-circuits most requests, and the UPDATE itself
 * is guarded in SQL, so a second container or a restart still cannot write more
 * than once per window per user. The write is fire and forget and never throws
 * into the request.
 */
const seen = new Map<string, number>();
const MAX_TRACKED = 5000;

export function touchLastSeen(userId: string): void {
  try {
    const now = Date.now();
    const last = seen.get(userId);
    if (!shouldTouch(last === undefined ? null : new Date(last), new Date(now))) {
      return;
    }
    // Claim the window before the write so concurrent requests do not pile up.
    seen.set(userId, now);
    if (seen.size > MAX_TRACKED) {
      const cutoff = now - PRESENCE_TOUCH_MS;
      for (const [id, at] of seen) if (at < cutoff) seen.delete(id);
    }

    const cutoffDate = new Date(now - PRESENCE_TOUCH_MS);
    void db
      .update(schema.user)
      .set({ lastSeenAt: new Date(now) })
      .where(
        sql`${schema.user.id} = ${userId} and (${schema.user.lastSeenAt} is null or ${schema.user.lastSeenAt} < ${cutoffDate})`,
      )
      .catch(() => {
        // Presence is best effort. Let the next request try again.
        seen.delete(userId);
      });
  } catch {
    // Never throw into the request.
  }
}
