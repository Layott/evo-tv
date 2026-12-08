import "server-only";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import { emit } from "@/lib/sse/bus";
import { writeAudit } from "@/lib/api/audit";

/**
 * "What is on air right now" for a channel, written in one place.
 *
 * Two doors lead here: the older `PLAYOUT_SECRET` hook that ffplayout calls
 * (`/api/internal/now-airing`) and the keyed playout API
 * (`/api/playout/v1/now-airing`). They differ in who may call and in the shape
 * of the answer, never in what a program change does to the channel, so that
 * lives here and neither door keeps a copy.
 */
export interface NowAiringState {
  id: string;
  startedAt: string | null;
  nowAiringTitle: string | null;
  nowAiringTargetId: string | null;
}

/** The channel row a program change needs, or undefined for an unknown channel. */
export async function loadChannelState(streamId: string): Promise<NowAiringState | undefined> {
  return (
    await db
      .select({
        id: schema.streams.id,
        startedAt: schema.streams.startedAt,
        nowAiringTitle: schema.streams.nowAiringTitle,
        nowAiringTargetId: schema.streams.nowAiringTargetId,
      })
      .from(schema.streams)
      .where(eq(schema.streams.id, streamId))
      .limit(1)
  )[0];
}

/** `meta` is merged into the audit row, so the keyed door can say which key it was. */
type Meta = Record<string, unknown>;

export async function setOffAir(streamId: string, meta: Meta = {}): Promise<void> {
  const nowIso = new Date().toISOString();
  await db
    .update(schema.streams)
    .set({
      isLive: false,
      endedAt: nowIso,
      nowAiringTitle: null,
      nowAiringSubtitle: null,
      nowAiringTargetId: null,
      nowAiringThumbnailUrl: null,
      nowAiringStartedAt: null,
    })
    .where(eq(schema.streams.id, streamId));

  emit(`stream:${streamId}:status`, { isLive: false, endedAt: nowIso });
  emit(`stream:${streamId}:now-airing`, { live: false });

  void writeAudit({
    actorId: null,
    action: "playout.now_airing.offline",
    before: { isLive: true },
    after: { isLive: false },
    targetType: "stream",
    targetId: streamId,
    meta,
  });
}

export interface NowAiringInput {
  title: string | null;
  subtitle: string | null;
  targetId: string | null;
  thumbnailUrl: string | null;
  /** ISO. Defaults to now. */
  startedAt: string | null;
}

export async function setNowAiring(
  streamId: string,
  existing: NowAiringState,
  input: NowAiringInput,
  meta: Meta = {},
): Promise<{ startedAt: string }> {
  const nowIso = new Date().toISOString();
  const programStartedAt = input.startedAt ?? nowIso;
  // First time the channel goes live, stamp startedAt; keep it across programs.
  const channelStartedAt = existing.startedAt ?? programStartedAt;
  const { title, subtitle, targetId, thumbnailUrl } = input;

  await db
    .update(schema.streams)
    .set({
      isLive: true,
      startedAt: channelStartedAt,
      endedAt: null,
      nowAiringTitle: title,
      nowAiringSubtitle: subtitle,
      nowAiringTargetId: targetId,
      nowAiringThumbnailUrl: thumbnailUrl,
      nowAiringStartedAt: programStartedAt,
    })
    .where(eq(schema.streams.id, streamId));

  emit(`stream:${streamId}:status`, { isLive: true, startedAt: channelStartedAt });
  emit(`stream:${streamId}:now-airing`, {
    live: true,
    title,
    subtitle,
    targetId,
    thumbnailUrl,
    startedAt: programStartedAt,
  });
  emit("stream:live-now", { streamId, channelId: null });

  void writeAudit({
    actorId: null,
    action: "playout.now_airing.update",
    before: {
      nowAiringTitle: existing.nowAiringTitle,
      nowAiringTargetId: existing.nowAiringTargetId,
    },
    after: { nowAiringTitle: title, nowAiringTargetId: targetId, startedAt: programStartedAt },
    targetType: "stream",
    targetId: streamId,
    meta: { title, targetId, startedAt: programStartedAt, ...meta },
  });

  return { startedAt: programStartedAt };
}
