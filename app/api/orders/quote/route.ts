import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth/guards";
import { OrderValidationError, priceCart } from "@/lib/api/orders";
import { codeTryBlocked } from "@/lib/discounts/guess-limit";
import { rateLimitedResponse, refusedResponse } from "@/lib/discounts/http";
import { typedCode } from "@/lib/discounts/schema";
import { DiscountRefused, previewDiscount } from "@/lib/discounts/service";
import { cartItems } from "@/lib/validators/cart";

const bodySchema = z.object({ items: cartItems, discountCode: typedCode.optional() });

/**
 * POST /api/orders/quote - what this cart costs, with or without a code. The
 * cart and checkout screens show these numbers and work none of them out.
 */
export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json(
      { status: "error", code: "AUTH_REQUIRED", message: "Sign in to check out." },
      { status: 401 },
    );
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { status: "error", code: "VALIDATION_FAILED", message: "Check your cart and try again." },
      { status: 422 },
    );
  }
  const { items, discountCode } = parsed.data;

  if (discountCode) {
    const wait = await codeTryBlocked(user.id, req.headers);
    if (wait !== null) return rateLimitedResponse(wait);
  }

  try {
    const cart = await priceCart(
      items.map((i) => ({ ...i, variantId: i.variantId ?? null })),
      { checkStock: false },
    );
    const discount = discountCode
      ? await previewDiscount({ code: discountCode, userId: user.id, subtotalNgn: cart.subtotalNgn })
      : null;
    const discountNgn = discount?.amountOffNgn ?? 0;
    return NextResponse.json(
      {
        status: "ok",
        data: {
          subtotalNgn: cart.subtotalNgn,
          shippingNgn: cart.shippingNgn,
          discountNgn,
          totalNgn: cart.subtotalNgn - discountNgn + cart.shippingNgn,
          discountCode: discount?.code ?? null,
        },
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    if (err instanceof DiscountRefused) return refusedResponse(err);
    if (err instanceof OrderValidationError) {
      return NextResponse.json(
        { status: "error", code: err.code, message: "An item in your cart is no longer available." },
        { status: 422 },
      );
    }
    throw err;
  }
}
