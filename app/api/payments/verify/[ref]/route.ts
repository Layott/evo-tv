import { NextResponse } from "next/server";
import { getProvider } from "@/lib/payments/provider";
import { settlePayment } from "@/lib/api/subscriptions";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ ref: string }> }
) {
  const { ref } = await params;
  const provider = getProvider();
  const result = await provider.verify(ref);

  // The same decision the webhook makes, so the two cannot differ.
  const sub = await settlePayment(result, provider.id === "paystack" ? "paystack" : "mock");
  const origin = new URL(req.url).origin;
  if (!sub) {
    return NextResponse.redirect(
      `${origin}/settings/billing?payment=failed&ref=${encodeURIComponent(ref)}`
    );
  }
  return NextResponse.redirect(`${origin}/settings/billing?payment=success`);
}
