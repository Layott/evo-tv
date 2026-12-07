import "server-only";
import { eq } from "drizzle-orm";

import { db, schema } from "@/lib/db";
import {
  CHANNEL_BREAKS_FLAG_KEY,
  normalizeChannelBreaks,
  normalizeOnAirOverride,
  resolveOnAir,
  type ChannelBreaks,
  type OnAirCards,
  type ResolvedChannelBreaks,
} from "./channel-breaks-shape";

/**
 * Reading the channel's rhythm.
 *
 * The shape, the defaults, the upgrade of old rows, the rule for which settings
 * a stream gets and the timing functions live in `channel-breaks-shape.ts` so a
 * client component can import them without pulling `server-only` into the
 * browser bundle.
 */

export {
  CHANNEL_BREAKS_FLAG_KEY,
  CHANNEL_BREAKS_DEFAULT,
  OVERLAY_STYLES,
  UP_NEXT_STYLES,
  normalizeChannelBreaks,
  normalizeOnAirOverride,
  resolveOnAir,
} from "./channel-breaks-shape";
export type {
  ChannelBreaks,
  OnAirCards,
  OverlayStyle,
  UpNextStyle,
  ResolvedChannelBreaks,
} from "./channel-breaks-shape";

/** The channel-wide settings, upgraded if the stored row is an old one. */
export async function readChannelBreaks(): Promise<ChannelBreaks> {
  const row = (
    await db
      .select({ payload: schema.featureFlags.payload })
      .from(schema.featureFlags)
      .where(eq(schema.featureFlags.key, CHANNEL_BREAKS_FLAG_KEY))
      .limit(1)
  )[0];
  return normalizeChannelBreaks(row?.payload);
}

/** One stream's own on-air cards, or null when it uses the channel settings. */
export async function readStreamOnAirOverride(streamId: string): Promise<OnAirCards | null> {
  const row = (
    await db
      .select({ onAir: schema.streams.onAirSettings })
      .from(schema.streams)
      .where(eq(schema.streams.id, streamId))
      .limit(1)
  )[0];
  return normalizeOnAirOverride(row?.onAir);
}

/**
 * What is in force for a stream: the public API and the admin preview both come
 * through here, so they cannot disagree. No stream id means the channel.
 */
export async function readResolvedChannelBreaks(
  streamId?: string | null,
): Promise<ResolvedChannelBreaks> {
  const [channel, override] = await Promise.all([
    readChannelBreaks(),
    streamId ? readStreamOnAirOverride(streamId) : Promise.resolve(null),
  ]);
  return resolveOnAir(channel, override);
}
