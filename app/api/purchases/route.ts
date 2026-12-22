import type { NextRequest } from "next/server";

import { getCurrentUser } from "@/lib/auth/guards";
import { fail, ok } from "@/lib/access/http";
import { decide } from "@/lib/access/rules";
import { buySchema, itemSchema } from "@/lib/access/schema";
import {
  AccessError,
  includedForOf,
  loadPaidBook,
  optionsOnSale,
  startPurchase,
  targetFor,
} from "@/lib/access/service";
import { PPV_PROMISES } from "@/lib/access/words";
import { hit } from "@/lib/playout/rate-limit";

export const dynamic = "force-dynamic";

/**
 * GET /api/purchases?itemType=&itemId=
 *
 * What an item costs and whether this caller may already play it. Public: a signed-out visitor sees the prices
 * (R25) and the screen asks them to sign in to buy.
 */
export async function GET(req: NextRequest) {
  const parsed = itemSchema.safeParse({
    itemType: req.nextUrl.searchParams.get("itemType"),
    itemId: req.nextUrl.searchParams.get("itemId"),
  });
  if (!parsed.success) return fail(422, "VALIDATION_FAILED", "Say which video.");
  const item = { type: parsed.data.itemType, id: parsed.data.itemId };
  const target = await targetFor(item);
  if (!target) return fail(404, "ITEM_NOT_FOUND", "That video is not available.");

  const user = await getCurrentUser();
  const [options, includedFor, book] = await Promise.all([
    optionsOnSale(item),
    includedForOf(item),
    loadPaidBook(user),
  ]);
  const decision = decide(book, target);
  return ok({
    // True also for a replay locked because its channel is sold, which has no options of its own.
    paid: decision.paid,
    signedIn: Boolean(user),
    includedFor: options.length > 0 ? includedFor : "none",
    options: options.map((o) => ({
      id: o.id,
      label: o.label,
      priceNgn: o.priceNgn,
      accessDays: o.accessDays,
      includesReplay: o.includesReplay,
    })),
    access:
      decision.paid && decision.allowed ? { grant: decision.grant, expiresAt: decision.expiresAt } : null,
    promises: PPV_PROMISES,
  });
}

/** POST /api/purchases { optionId }: open a one-off Paystack payment. The price is the option's, never the caller's. */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return fail(401, "AUTH_REQUIRED", "Sign in to buy.");
  if (!hit(`purchases:init:${user.id}`, 10, 10 * 60_000).ok) {
    return fail(429, "RATE_LIMITED", "Too many tries. Wait a few minutes and try again.");
  }
  const parsed = buySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(422, "VALIDATION_FAILED", "Choose an option.");
  try {
    return ok(await startPurchase({ user, optionId: parsed.data.optionId, origin: new URL(req.url).origin }));
  } catch (err) {
    if (!(err instanceof AccessError)) throw err;
    const status = err.code === "ALREADY_OWNED" ? 409 : err.code === "PAYMENT_UNAVAILABLE" ? 502 : 404;
    return fail(status, err.code, err.message);
  }
}
