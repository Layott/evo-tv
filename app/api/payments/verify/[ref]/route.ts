import { NextResponse } from "next/server";
import { getProvider } from "@/lib/payments/provider";
import { paidTier } from "@/lib/api/tiers";
import { upsertFromPayment } from "@/lib/api/subscriptions";
import { emit } from "@/lib/sse/bus";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ ref: string }> }
) {
  const { ref } = await params;
  const provider = getProvider();
  const result = await provider.verify(ref);

  // What was paid for, from the metadata set at init, at no less than its price.
  const tier = paidTier(result);
  if (result.status !== "success" || !result.userId || !tier) {
    const origin = new URL(req.url).origin;
    return NextResponse.redirect(
      `${origin}/settings/billing?payment=failed&ref=${encodeURIComponent(ref)}`
    );
  }

  const sub = await upsertFromPayment({
    userId: result.userId,
    provider: provider.id === "paystack" ? "paystack" : "mock",
    providerSubId: result.reference,
    priceNgn: result.amountNgn,
    periodDays: tier.periodDays,
    planName: tier.name,
  });
  emit(`user:${result.userId}:notification`, { type: "subscription", sub });

  const origin = new URL(req.url).origin;
  return NextResponse.redirect(`${origin}/settings/billing?payment=success`);
}
