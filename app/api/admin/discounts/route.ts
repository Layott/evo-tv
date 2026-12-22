import { NextResponse, type NextRequest } from "next/server";
import { requireCapability } from "@/lib/api/admin";
import { writeAudit } from "@/lib/api/audit";
import { createDiscountBody, termsProblem } from "@/lib/discounts/schema";
import { createDiscount, listDiscounts } from "@/lib/discounts/service";

const refuse = (status: number, code: string, message: string) =>
  NextResponse.json({ status: "error", code, message, error: message }, { status });

export async function GET() {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;
  return NextResponse.json({ discounts: await listDiscounts() });
}

export async function POST(req: NextRequest) {
  const guard = await requireCapability("commerce");
  if (!guard.ok) return guard.response;

  const parsed = createDiscountBody.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return refuse(422, "VALIDATION_FAILED", `${issue?.path.join(".") || "Form"}: ${issue?.message}`);
  }
  const problem = termsProblem(parsed.data);
  if (problem) return refuse(422, "VALIDATION_FAILED", problem);

  const row = await createDiscount(parsed.data, guard.user.id);
  if (!row) return refuse(409, "CODE_TAKEN", "A code with that name already exists.");

  await writeAudit({
    actorId: guard.user.id,
    actorRole: guard.role,
    capability: "commerce",
    action: "discount.create",
    targetType: "discount",
    targetId: row.id,
    before: null,
    after: row,
    meta: { code: row.code },
  });
  return NextResponse.json({ discount: row }, { status: 201 });
}
