import { z } from "zod";

/** Ids and quantities only: a price or an amount off sent by a client is dropped. */
export const cartItems = z
  .array(
    z.object({
      productId: z.string().min(1).max(100),
      variantId: z.string().min(1).max(100).nullable().optional(),
      qty: z.number().int().min(1).max(100),
    }),
  )
  .min(1)
  .max(50);
