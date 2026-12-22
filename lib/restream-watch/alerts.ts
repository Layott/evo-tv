import "server-only";
import { inArray } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { createNotification } from "@/lib/api/notifications";
import { sendEmail } from "@/lib/email";
import { renderEmailHtml, renderEmailText } from "@/lib/email/layout";
import { apiOrigin } from "@/lib/video/playback-url";
import { log } from "@/lib/log";
import { readState, writeState } from "./state";

/** Tells the admins something needs looking at: in the app and by email, not more than once per half hour a kind. */

export const ALERT_EVERY_MS = 30 * 60_000;
export const ALERT_LINK = "/admin/restream-watch";

/** The body can carry a stranger's title, so it is never markup. */
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function alertAdmins(
  kind: "source" | "suspect",
  title: string,
  body: string,
  now: number = Date.now(),
): Promise<boolean> {
  const key = `alert:${kind}`;
  const last = (await readState<{ at: number }>(key))?.at ?? 0;
  if (now - last < ALERT_EVERY_MS) return false;
  await writeState(key, { at: now });

  const admins = await db
    .select({ id: schema.user.id, email: schema.user.email })
    .from(schema.user)
    .where(inArray(schema.user.role, ["admin", "head_admin"]));
  const site = process.env.NEXT_PUBLIC_APP_URL ?? apiOrigin();
  const content = {
    preheader: escape(title),
    heading: escape(title),
    blocks: [{ text: escape(body) }, { cta: { label: "Open restream watch", url: `${site}${ALERT_LINK}` } }],
  };
  for (const admin of admins) {
    await createNotification({ userId: admin.id, type: "system", title, body, linkUrl: ALERT_LINK });
    try {
      await sendEmail({ to: admin.email, subject: title, html: renderEmailHtml(content), text: renderEmailText(content) });
    } catch (err) {
      log.error("restream_watch.alert_email_failed", { userId: admin.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return true;
}
