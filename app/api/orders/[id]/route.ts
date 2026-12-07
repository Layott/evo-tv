import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/guards";
import { getOrderById } from "@/lib/api/orders";
import { currentRole } from "@/lib/api/admin";
import { hasCapability } from "@/lib/auth/capabilities";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });

  const { id } = await params;
  const order = await getOrderById(id);
  if (!order) return new NextResponse("Not found", { status: 404 });

  // Somebody else's order is for whoever answers tickets about orders. This
  // was `role !== "admin"`, which refused the head admin and finance.
  if (order.userId !== user.id && !hasCapability(await currentRole(user.id), "support")) {
    return new NextResponse("Forbidden", { status: 403 });
  }

  return NextResponse.json(order);
}
