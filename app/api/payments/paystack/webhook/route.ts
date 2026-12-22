import { NextResponse, type NextRequest } from "next/server";
import { paystack } from "@/lib/payments/provider";
import { applyProviderEvent } from "@/lib/api/subscriptions";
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
    // Shop orders arrive here too and buy no plan: their own callback settles them.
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
