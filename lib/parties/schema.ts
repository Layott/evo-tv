import { z } from "zod";
import { PARTY_MESSAGE_MAX, PARTY_NAME_MAX, TARGET_TYPES } from "./model";

export const createPartySchema = z.object({
  targetType: z.enum(TARGET_TYPES),
  targetId: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(PARTY_NAME_MAX).optional(),
});

export const syncSchema = z.object({
  playing: z.boolean(),
  positionSec: z.number().finite().min(0).max(172_800),
});

export const messageSchema = z.object({
  body: z.string().trim().min(1).max(PARTY_MESSAGE_MAX),
});

export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);
