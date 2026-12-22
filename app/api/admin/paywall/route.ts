import type { NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { cannotGate, markStreamGated, protectItemMedia } from "@/lib/access/gate";
import { fail, ok } from "@/lib/access/http";
import { createOptionSchema, itemSchema, membersSchema } from "@/lib/access/schema";
import {
  adminOptions,
  buyersOf,
  includedForOf,
  insertOption,
  itemsOnSale,
  patchOption,
  setIncludedFor,
  targetFor,
} from "@/lib/access/service";
import { itemKey } from "@/lib/access/rules";

export const dynamic = "force-dynamic";

/** GET /api/admin/paywall?itemType=&itemId=: an item's price options, its member choice and who bought it. */
export async function GET(req: NextRequest) {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;
  const parsed = itemSchema.safeParse({
    itemType: req.nextUrl.searchParams.get("itemType"),
    itemId: req.nextUrl.searchParams.get("itemId"),
  });
  if (!parsed.success) return fail(422, "VALIDATION_FAILED", "Say which video.");
  const item = { type: parsed.data.itemType, id: parsed.data.itemId };
  const [options, includedFor, buyers, problem] = await Promise.all([
    adminOptions(item),
    includedForOf(item),
    buyersOf(item),
    cannotGate(item),
  ]);
  return ok({ options, includedFor, buyers, problem });
}

/** POST: add a price option. An item is closed before it is sold, never after. */
export async function POST(req: NextRequest) {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;
  const parsed = createOptionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail(422, "VALIDATION_FAILED", "Give a name, a price of at least 100 naira and how long it lasts.");
  }
  const { itemType, itemId, ...input } = parsed.data;
  const item = { type: itemType, id: itemId };
  if (!(await targetFor(item))) return fail(404, "ITEM_NOT_FOUND", "That video was not found.");
  if (input.active) {
    const problem = await cannotGate(item);
    if (problem) return fail(409, "NOT_GATEABLE", problem);
    if (itemType === "stream") await markStreamGated(itemId);
  }
  let option = await insertOption(item, input);
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    action: "paywall.option.create",
    targetType: "price_option",
    targetId: option.id,
    before: null,
    after: option,
  });
  if (option.active) {
    try {
      await protectItemMedia(item);
    } catch (err) {
      console.error("could not close paid media", itemKey(itemType, itemId), (err as Error).message);
      const paused = await patchOption(option, { active: false });
      await writeAudit({
        actorId: guard.user.id,
        actorRole: guard.role,
        action: "paywall.option.update",
        targetType: "price_option",
        targetId: option.id,
        before: option,
        after: paused,
      });
      option = paused;
      return fail(502, "NOT_CLOSED", "Saved but paused: the video file could not be closed. Try turning it on again.");
    }
  }
  return ok(option, 201);
}

/** PUT: whether Premium members watch this item without buying it. */
export async function PUT(req: NextRequest) {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;
  const parsed = membersSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(422, "VALIDATION_FAILED", "Choose who watches without buying.");
  const item = { type: parsed.data.itemType, id: parsed.data.itemId };
  if (!(await targetFor(item))) return fail(404, "ITEM_NOT_FOUND", "That video was not found.");
  const before = { includedFor: await includedForOf(item) };
  await setIncludedFor(item, parsed.data.includedFor);
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    action: "paywall.members.update",
    targetType: "paid_item",
    targetId: itemKey(item.type, item.id),
    before,
    after: { includedFor: parsed.data.includedFor },
    meta: { onSale: (await itemsOnSale()).has(itemKey(item.type, item.id)) },
  });
  return ok({ includedFor: parsed.data.includedFor });
}

