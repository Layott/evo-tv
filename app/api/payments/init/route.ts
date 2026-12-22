import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getProvider } from "@/lib/payments/provider";
import { getCurrentUser } from "@/lib/auth/guards";
import { planNameFor, TIERS } from "@/lib/api/tiers";
import { renewingTiers, stopRenewal } from "@/lib/api/subscriptions";
import { claimCheckout, releaseCheckout } from "@/lib/payments/pending";
import { RenewalError } from "@/lib/subscriptions/renewal";

/**
 * Start a subscription payment.
 *
 * This used to accept `plan: z.literal("premium")` and charge a
 * `PREMIUM_PRICE_NGN = 4_500` constant declared at the top of the file. Two
 * problems, and the second is the dangerous one.
 *
 * The other paid plans 422'd whatever the UI did: the ladder has four tiers and
 * this route accepted one. Which of them can be bought is now the ladder's
 * `onSale`.
 *
 * And the price was a second copy of a number that lives in `lib/api/tiers.ts`.
 * Editing the ladder would have left this route charging the old amount with
 * nothing to catch it - no type error, no test, and a customer's card charged
 * the wrong figure. The amount now comes from the same list the pricing page
 * reads, so there is one number.
 *
 * `plan` also goes into the provider metadata, because the verify callback and
 * the webhook need to know what was bought to grant the right period. Before
 * this they both assumed Premium and 30 days.
 */
const bodySchema = z.object({
  plan: z.string().min(1),
  // The box starts ticked on every screen that shows it, and those send it. A
  // request without the field is from a screen with no box, so it is one-off:
  // nobody is charged monthly without having seen that they would be.
  autoRenew: z.boolean().optional(),
});

export async function POST(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Auth required", { status: 401 });

  const parsed = bodySchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 422 });
  }

  // Validate against the ladder rather than a hardcoded union, so adding a tier
  // is a data change. `priceNgn > 0` is what makes it purchasable, which also
  // rejects an attempt to "buy" the free tier.
  const tier = TIERS.find((t) => t.id === parsed.data.plan && t.priceNgn > 0);
  if (!tier) {
    return NextResponse.json(
      { error: "Unknown or non-purchasable plan", plan: parsed.data.plan },
      { status: 422 },
    );
  }

  if (!tier.onSale) {
    return NextResponse.json(
      {
        status: "error",
        code: "TIER_NOT_ON_SALE",
        message: "That plan is not available right now.",
      },
      { status: 409 },
    );
  }

  const provider = getProvider();
  const reference =
    "ref_" +
    Array.from(crypto.getRandomValues(new Uint8Array(12)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

  const autoRenew = parsed.data.autoRenew ?? false;
  const renewing = await renewingTiers(user.id);
  // Somebody already renewing this plan would be charged for the month twice,
  // by a second subscription or a one-off on top. Another plan is a change of
  // plan, from a screen that says so: an older screen sends no box at all.
  const changingPlan =
    renewing.length > 0 && !renewing.includes(tier.id) && parsed.data.autoRenew !== undefined;
  if (renewing.length > 0 && !changingPlan) {
    return NextResponse.json(
      {
        status: "error",
        code: "ALREADY_RENEWING",
        message: "You already renew every month. Turn it off in Billing first.",
      },
      { status: 409 },
    );
  }
  if (autoRenew && !(await claimCheckout(user.id))) {
    return NextResponse.json(
      {
        status: "error",
        code: "CHECKOUT_PENDING",
        message:
          "A payment page for automatic renewal is already open. Finish it, or try again in 10 minutes.",
      },
      { status: 409 },
    );
  }

  const origin = new URL(req.url).origin;
  let result;
  try {
    let planCode: string | undefined;
    // A declined or lapsed subscription may still be live at the provider and
    // would charge again next month, whatever this payment is. It goes first,
    // and if it cannot be stopped nothing new is started.
    // A change of plan keeps the old one charging until the new payment lands.
    if (!changingPlan) {
      await stopRenewal(user.id, user.id).catch((err) => {
        if (!(err instanceof RenewalError && err.code === "RENEWAL_NOT_READY")) throw err;
      });
    }
    if (autoRenew) {
      planCode = await provider.ensurePlan({ name: planNameFor(tier), amountNgn: tier.priceNgn });
    }
    result = await provider.initCheckout({
      userId: user.id,
      amountNgn: tier.priceNgn,
      email: user.email,
      reference,
      metadata: { userId: user.id, plan: tier.id, checkout: reference },
      callbackUrl: `${origin}/api/payments/verify/${encodeURIComponent(reference)}`,
      planCode,
    });
  } catch (err) {
    console.error("payment init failed", (err as Error).message);
    if (autoRenew) await releaseCheckout(user.id);
    return NextResponse.json(
      {
        status: "error",
        code: "PAYMENT_UNAVAILABLE",
        message: "We could not reach Paystack. Nothing was charged. Try again.",
      },
      { status: 502 },
    );
  }

  return NextResponse.json({
    provider: provider.id,
    redirectUrl: result.redirectUrl,
    reference: result.reference,
    accessCode: result.accessCode,
    amountNgn: tier.priceNgn,
    plan: tier.id,
    planName: tier.name,
  });
}
