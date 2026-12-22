import "server-only";
import { db, schema } from "@/lib/db";
import { recentFrames } from "./frames";
import { alertNewSuspects, recordSuspect } from "./suspects";
import { allowedChannels } from "./watcher";
import { OWN_NEEDLES } from "./own";
import { readState, writeState } from "./state";

/** What the Telegram worker (deploy/restream-watch/telegram) is told to look for, and what it brings back. */

export async function telegramPlan(now: number = Date.now()) {
  await writeState("telegram-seen", { at: now });
  const words = await db.select({ term: schema.restreamKeywords.term }).from(schema.restreamKeywords);
  const terms = words.map((w) => w.term);
  return {
    channels: (await readState<string[]>("telegram-channels")) ?? [],
    searches: terms,
    // A post is brought back when it carries one of these.
    needles: [...OWN_NEEDLES, ...terms],
  };
}

export interface TelegramHit {
  chat: string;
  messageId: number;
  text: string;
  needle: string;
  /** The preview picture of an attached video, base64 JPEG. */
  image?: string;
}

export async function reportTelegram(hits: TelegramHit[], now: number = Date.now()): Promise<number> {
  const frames = await recentFrames(now);
  const allowed = await allowedChannels();
  for (const hit of hits) {
    if (allowed.has(hit.chat.toLowerCase())) continue;
    await recordSuspect(
      {
        platform: "telegram",
        externalId: `${hit.chat}/${hit.messageId}`,
        url: `https://t.me/${encodeURIComponent(hit.chat)}/${hit.messageId}`,
        title: hit.text,
        channelName: hit.chat,
        foundBy: hit.needle,
      },
      hit.image ? Buffer.from(hit.image, "base64") : null,
      frames,
      now,
    );
  }
  return alertNewSuspects(now);
}
