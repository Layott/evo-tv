import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/guards";
import { createOrder, OrderValidationError, updateOrderStatus } from "@/lib/api/orders";
import { codeTryBlocked } from "@/lib/discounts/guess-limit";
import { rateLimitedResponse, refusedResponse } from "@/lib/discounts/http";
import { typedCode } from "@/lib/discounts/schema";
import { DiscountRefused } from "@/lib/discounts/service";
import { cartItems } from "@/lib/validators/cart";
import { getProvider } from "@/lib/payments/provider";
import { checkIdempotency, recordIdempotency } from "@/lib/http/idempotency";

/**
 * GET /api/orders - current user's orders, newest first.
 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });

  const rows = await db
    .select()
    .from(schema.orders)
    .where(eq(schema.orders.userId, user.id))
    .orderBy(desc(schema.orders.createdAt))
    .limit(100);

  return NextResponse.json({ orders: rows });
}

const field = z.string().min(1).max(200);

const bodySchema = z.object({
  items: cartItems,
  shipping: z.object({
    fullName: field,
    phone: z.string().min(1).max(40),
    address1: field,
    address2: z.string().max(200).optional(),
    city: field,
    state: field,
    country: field,
  }),
  discountCode: typedCode.optional(),
});

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });

  const replay = await checkIdempotency(req, user.id);
  if (replay) return replay;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }

  const { discountCode } = parsed.data;
  if (discountCode) {
    const wait = await codeTryBlocked(user.id, req.headers);
    if (wait !== null) return rateLimitedResponse(wait);
  }

  const provider = getProvider();

  let order;
  try {
    order = await createOrder({
      userId: user.id,
      items: parsed.data.items.map((i) => ({
        productId: i.productId,
        variantId: i.variantId ?? null,
        qty: i.qty,
      })),
      shipping: parsed.data.shipping,
      paymentProvider: provider.id,
      discountCode,
    });
  } catch (err) {
    if (err instanceof DiscountRefused) return refusedResponse(err);
    if (err instanceof OrderValidationError) {
      const status = err.code === "out_of_stock" ? 409 : 422;
      return NextResponse.json(
        {
          error: err.message,
          code: err.code,
          productId: err.productId,
          variantId: err.variantId,
        },
        { status }
      );
    }
    return NextResponse.json({ error: "Failed to create order" }, { status: 500 });
  }

  const origin = new URL(req.url).origin;
  let init;
  try {
    init = await provider.initCheckout({
      userId: user.id,
      amountNgn: order.totalNgn,
      email: user.email,
      reference: order.paymentRef,
      metadata: { orderId: order.id, userId: user.id, kind: "shop" },
      callbackUrl: `${origin}/api/orders/${encodeURIComponent(order.id)}/confirm-payment`,
    });
  } catch (err) {
    console.error("shop payment init failed", (err as Error).message);
    // No payment page was opened, so the order goes and its code use with it.
    await updateOrderStatus(order.id, "cancelled");
    return NextResponse.json(
      {
        status: "error",
        code: "PAYMENT_UNAVAILABLE",
        message: "We could not reach Paystack. Nothing was charged. Try again.",
        error: "We could not reach Paystack. Nothing was charged. Try again.",
      },
      { status: 502 },
    );
  }

  const responseBody = {
    order,
    redirectUrl: init.redirectUrl,
    reference: init.reference,
  };
  await recordIdempotency(req, user.id, 200, responseBody);
  return NextResponse.json(responseBody);
}
