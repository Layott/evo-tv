import { NextResponse, type NextRequest } from "next/server";
import { paystack } from "@/lib/payments/provider";
import { applyProviderEvent } from "@/lib/api/subscriptions";
import { getOrderByPaymentRef } from "@/lib/api/orders";
import { settleOrder } from "@/lib/api/order-settlement";
import { isPurchaseReference, settlePurchase } from "@/lib/access/service";
import type { WebhookEvent } from "@/lib/payments/provider";

export async function POST(req: NextRequest) {
  const signature = req.headers.get("x-paystack-signature");
  const rawBody = await req.text();

  // The signature first: nothing is read or written for an unsigned request.
  let event: WebhookEvent;
  try {
    event = await paystack.handleWebhook(rawBody, signature);
  } catch (err) {
    console.error("paystack webhook refused", (err as Error).message);
    return new NextResponse("Webhook verify failed", { status: 400 });
  }

  try {
    // A one-time purchase of a video is told apart by its reference and buys no plan.
    if (event.event === "charge.success" && isPurchaseReference(event.reference)) {
      await settlePurchase(event);
      return NextResponse.json({ ok: true });
    }
    // A shop order buys no plan. It is settled here as well as by its callback,
    // so a buyer who closes the payment page is still recorded as paid.
    const order = event.event === "charge.success" ? await getOrderByPaymentRef(event.reference) : null;
    if (order) {
      await settleOrder(order, event);
      return NextResponse.json({ ok: true });
    }
    const outcome = await applyProviderEvent(event, "paystack");
    if (outcome === "not_ready") {
      // Paystack sends it again; by then the payment has landed.
      return new NextResponse("Not ready", { status: 503 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("paystack webhook failed", event.event, (err as Error).message);
    return new NextResponse("Webhook failed", { status: 500 });
  }
}
