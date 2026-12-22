import { NextResponse, type NextRequest } from "next/server";
import { paystack } from "@/lib/payments/provider";
import { paidTier } from "@/lib/api/tiers";
import { upsertFromPayment } from "@/lib/api/subscriptions";
import { emit } from "@/lib/sse/bus";

export async function POST(req: NextRequest) {
  const signature = req.headers.get("x-paystack-signature");
  const rawBody = await req.text();

  try {
    const result = await paystack.handleWebhook(rawBody, signature);

    // Shop orders arrive here too and buy no plan: their own callback settles them.
    const tier = paidTier(result);
    if (result.status === "success" && result.userId && tier) {
      const sub = await upsertFromPayment({
        userId: result.userId,
        provider: "paystack",
        providerSubId: result.reference,
        priceNgn: result.amountNgn,
        periodDays: tier.periodDays,
        planName: tier.name,
      });
      emit(`user:${result.userId}:notification`, { type: "subscription", sub });
    } else if (result.status === "success" && result.plan && !tier) {
      // Money arrived for a plan we will not grant: it has to be refunded by hand.
      console.error("paid plan not granted", result.reference, result.plan);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("paystack webhook failed", err);
    return new NextResponse("Webhook verify failed", { status: 400 });
  }
}
