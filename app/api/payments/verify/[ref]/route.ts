import { NextResponse } from "next/server";
import { getProvider } from "@/lib/payments/provider";
import { settlePayment } from "@/lib/api/subscriptions";
import { isPurchaseReference, itemPath, purchaseByReference, settlePurchase } from "@/lib/access/service";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ ref: string }> }
) {
  const { ref } = await params;
  const provider = getProvider();
  const result = await provider.verify(ref);

  // A one-time purchase of a video goes back to the video, with the answer.
  if (isPurchaseReference(ref)) {
    const purchase = await purchaseByReference(ref);
    const settled = await settlePurchase(result);
    const page = purchase ? await itemPath({ type: purchase.itemType, id: purchase.itemId }) : "/";
    return NextResponse.redirect(`${new URL(req.url).origin}${page}?purchase=${settled ? "done" : "failed"}`);
  }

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
