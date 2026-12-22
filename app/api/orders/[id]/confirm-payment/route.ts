import { NextResponse } from "next/server";
import { getProvider } from "@/lib/payments/provider";
import { getOrderById } from "@/lib/api/orders";
import { settleOrder } from "@/lib/api/order-settlement";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const origin = new URL(req.url).origin;

  const existing = await getOrderById(id);
  if (!existing) return new NextResponse("Not found", { status: 404 });

  const result = await getProvider().verify(existing.paymentRef);
  const outcome = await settleOrder(existing, result);

  if (outcome !== "paid" && outcome !== "already") {
    return NextResponse.redirect(`${origin}/cart?payment=failed&order=${id}`);
  }
  return NextResponse.redirect(`${origin}/order/${existing.id}?payment=success`);
}
