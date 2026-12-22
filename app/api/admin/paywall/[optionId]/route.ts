import type { NextRequest } from "next/server";

import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { cannotGate } from "@/lib/access/sale";
import { protectItemMedia } from "@/lib/access/gate";
import { fail, ok } from "@/lib/access/http";
import { patchOptionSchema } from "@/lib/access/schema";
import { markOptionRemoved, optionById, patchOption } from "@/lib/access/service";

export const dynamic = "force-dynamic";

/** PATCH: edit, pause, resume or reorder a price option. Past purchases keep what they were sold. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ optionId: string }> }) {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;
  const { optionId } = await params;
  const before = await optionById(optionId);
  if (!before) return fail(404, "OPTION_NOT_FOUND", "That option was not found.");
  const parsed = patchOptionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail(422, "VALIDATION_FAILED", "Check the name, price and length.");

  const item = { type: before.itemType, id: before.itemId };
  const goingOnSale = parsed.data.active === true && !before.active;
  if (goingOnSale) {
    const problem = await cannotGate(item);
    if (problem) return fail(409, "NOT_GATEABLE", problem);
    await protectItemMedia(item);
  }
  const after = await patchOption(before, parsed.data);
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    action: "paywall.option.update",
    targetType: "price_option",
    targetId: after.id,
    before,
    after,
  });
  return ok(after);
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ optionId: string }> }) {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;
  const { optionId } = await params;
  const before = await optionById(optionId);
  if (!before) return fail(404, "OPTION_NOT_FOUND", "That option was not found.");
  await markOptionRemoved(before);
  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    action: "paywall.option.delete",
    targetType: "price_option",
    targetId: before.id,
    before,
    after: null,
    meta: { label: before.label },
  });
  return ok({ id: before.id });
}
