import { z } from "zod";

import {
  CHANNEL_BREAKS_VERSION,
  LIMITS,
  LOWER_THIRD_MODES,
  OVERLAY_STYLES,
  UP_NEXT_STYLES,
} from "./channel-breaks-shape";

/**
 * What an admin may send for the on-air cards. The limits come from
 * `LIMITS` in the shape file, so the form, the parser and this check agree.
 */

const int = (r: { min: number; max: number }) => z.number().int().min(r.min).max(r.max);

export const lowerThirdSchema = z.object({
  enabled: z.boolean(),
  designs: z.array(z.enum(OVERLAY_STYLES)).max(LIMITS.designs.max),
  mode: z.enum(LOWER_THIRD_MODES),
  times: int(LIMITS.lowerThirdTimes),
  everyMin: int(LIMITS.lowerThirdEveryMin),
  durationSec: int(LIMITS.lowerThirdDurationSec),
  url: z.string().trim().max(500),
});

export const upNextSchema = z.object({
  enabled: z.boolean(),
  designs: z.array(z.enum(UP_NEXT_STYLES)).max(LIMITS.designs.max),
  times: int(LIMITS.upNextTimes),
  leadMin: int(LIMITS.upNextLeadMin),
  holdSec: int(LIMITS.upNextHoldSec),
  url: z.string().trim().max(500),
});

export const onAirCardsSchema = z.object({
  lowerThird: lowerThirdSchema,
  upNext: upNextSchema,
});

/** The channel-wide settings as the current admin form sends them. */
export const channelBreaksV2Schema = onAirCardsSchema.extend({
  version: z.literal(CHANNEL_BREAKS_VERSION),
  enabled: z.boolean(),
  adIntervalMin: int(LIMITS.adIntervalMin),
  adMaxSec: int(LIMITS.adMaxSec),
  fillerOnDrop: z.boolean(),
});

/**
 * The version 1 body, which the shipped app's admin screen still sends. Read
 * through `normalizeChannelBreaks`, which upgrades it.
 */
export const channelBreaksV1Schema = z.object({
  enabled: z.boolean(),
  adIntervalMin: int(LIMITS.adIntervalMin),
  adMaxSec: int(LIMITS.adMaxSec),
  overlayIntervalMin: z.number().int().min(0).max(240),
  overlayDurationSec: int(LIMITS.lowerThirdDurationSec),
  fillerOnDrop: z.boolean(),
  lowerThirdStyles: z.array(z.enum(OVERLAY_STYLES)).max(10).optional(),
  lowerThirdStyle: z.enum(OVERLAY_STYLES).optional(),
  lowerThirdUrl: z.string().trim().max(500).optional(),
  upNextStyles: z.array(z.enum(UP_NEXT_STYLES)).max(10).optional(),
  upNextStyle: z.enum(UP_NEXT_STYLES).optional(),
  upNextUrl: z.string().trim().max(500).optional(),
  upNextLeadMin: z.number().int().min(0).max(60).optional(),
  upNextSec: int(LIMITS.upNextHoldSec).optional(),
});
