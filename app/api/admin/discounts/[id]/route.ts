import { NextResponse, type NextRequest } from "next/server";
import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { termsProblem, updateDiscountBody } from "@/lib/discounts/schema";
import { getDiscount, redemptionsFor, updateDiscount } from "@/lib/discounts/service";

const refuse = (status: number, code: string, message: string) =>
  NextResponse.json({ status: "error", code, message, error: message }, { status });

const notFound = () => refuse(404, "CODE_NOT_FOUND", "That code was not found.");

/** One code and who used it. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;
  const { id } = await params;
  const discount = await getDiscount(id);
  if (!discount) return notFound();
  return NextResponse.json({ discount, redemptions: await redemptionsFor(id) });
}

/** Edit or pause. Codes are never deleted: past orders name them. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;
  const { id } = await params;

  const parsed = updateDiscountBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return refuse(422, "VALIDATION_FAILED", `${issue?.path.join(".") || "Form"}: ${issue?.message}`);
  }
  const before = await getDiscount(id);
  if (!before) return notFound();
  const problem = termsProblem({ ...before, ...parsed.data });
  if (problem) return refuse(422, "VALIDATION_FAILED", problem);
  if (Object.keys(parsed.data).length === 0) return NextResponse.json({ discount: before });

  const after = await updateDiscount(id, parsed.data);
  if (!after) return notFound();

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "commerce",
    action: "discount.update",
    targetType: "discount",
    targetId: id,
    before,
    after,
    meta: { code: before.code },
  });
  return NextResponse.json({ discount: after });
}
