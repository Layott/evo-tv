"use client";

import { accountIncludes } from "@/lib/plans/model";
import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ArrowLeft, ShieldCheck } from "@/components/icons";
import { toast } from "sonner";

import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/components/providers";
import {
  createOrder,
  getPlanState,
  getProductById,
  listTiers,
  startSubscription,
} from "@/lib/client";
import type { Product } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PaystackButton, PaystackMark } from "@/components/shop/paystack-button";
import { ComparisonLine, Promises } from "@/components/upgrade/premium-ladder";
import { CartLine, clearCart, getCart } from "@/components/shop/cart-store";
import { DiscountField } from "@/components/shop/discount-field";
import { useCartQuote } from "@/components/shop/use-cart-quote";
import { formatNgn } from "@/components/profile/ngn";
import { MediaImage } from "@/components/ui/media-image";

const NG_STATES = [
  "Abia","Adamawa","Akwa Ibom","Anambra","Bauchi","Bayelsa","Benue","Borno","Cross River","Delta","Ebonyi","Edo","Ekiti","Enugu","Gombe","Imo","Jigawa","Kaduna","Kano","Katsina","Kebbi","Kogi","Kwara","Lagos","Nasarawa","Niger","Ogun","Ondo","Osun","Oyo","Plateau","Rivers","Sokoto","Taraba","Yobe","Zamfara","FCT Abuja"
];

const shippingSchema = z.object({
  fullName: z.string().min(2, "Full name required"),
  phone: z
    .string()
    .regex(/^\+234[0-9\s-]{7,}$/, "Format: +234 8XX XXX XXXX"),
  address1: z.string().min(3, "Address required"),
  address2: z.string().optional(),
  city: z.string().min(2, "City required"),
  state: z.string().min(2, "State required"),
  country: z.string().min(2),
});
type ShippingValues = z.infer<typeof shippingSchema>;

interface ResolvedLine extends CartLine {
  product: Product;
  unit: number;
  subtotal: number;
  variantLabel: string | null;
}

export default function CheckoutPage() {
  const search = useSearchParams();
  const plan = search.get("plan");

  /**
   * Which plan is being bought, resolved against the real ladder.
   *
   * This used to be `plan === "premium"` with the price written into the page
   * as `4_500`. Two things were wrong with that. Any other tier id fell through
   * to the shop checkout and asked for a shipping address for a subscription.
   * And the price was a copy: changing Premium in the database would have left
   * this page charging the old number, silently, with no error anywhere.
   */
  const { data: tiers = [], isSuccess: tiersLoaded } = useQuery({
    queryKey: ["tiers"],
    queryFn: () => listTiers(),
  });
  const planTier = React.useMemo(
    () => tiers.find((t) => t.id === plan && t.priceNgn > 0 && t.onSale) ?? null,
    [tiers, plan],
  );
  // What this payment changes about a plan they already hold, in the server's words.
  const { data: planState } = useQuery({
    queryKey: ["plan-change", plan],
    queryFn: () => getPlanState(plan!),
    enabled: Boolean(plan),
  });
  const change = planState?.change;
  // `plan` present means the intent is a subscription, even before the ladder
  // has loaded. Deciding on `planTier` alone would flash the shop checkout,
  // shipping form and all, on every subscription visit.
  const isSubscription = Boolean(plan);
  const { user, includedTier } = useAuth();

  const [lines, setLines] = React.useState<CartLine[]>([]);
  const [products, setProducts] = React.useState<Record<string, Product>>({});
  const [loading, setLoading] = React.useState(true);
  const [processing, setProcessing] = React.useState(false);
  // Ticked to start with (owner, 22 December 2026).
  const [autoRenew, setAutoRenew] = React.useState(true);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<ShippingValues>({
    resolver: zodResolver(shippingSchema),
    defaultValues: {
      fullName: user?.displayName ?? "",
      phone: "+234 ",
      address1: "",
      address2: "",
      city: "",
      state: "Lagos",
      country: "Nigeria",
    },
  });
  const watchedState = watch("state");

  React.useEffect(() => {
    const l = getCart();
    setLines(l);
    (async () => {
      const entries = await Promise.all(
        l.map(async (x) => {
          const p = await getProductById(x.productId);
          return p ? ([x.productId, p] as const) : null;
        })
      );
      const map: Record<string, Product> = {};
      for (const e of entries) if (e) map[e[0]] = e[1];
      setProducts(map);
      setLoading(false);
    })();
  }, []);

  const resolved: ResolvedLine[] = lines
    .map((l) => {
      const p = products[l.productId];
      if (!p) return null;
      const variant = l.variantId ? p.variants.find((v) => v.id === l.variantId) : null;
      const unit = variant?.priceNgn ?? p.priceNgn;
      return {
        ...l,
        product: p,
        unit,
        subtotal: unit * l.qty,
        variantLabel: variant?.label ?? null,
      };
    })
    .filter((r): r is ResolvedLine => r !== null);

  const cart = useCartQuote(isSubscription ? [] : resolved);
  const { quote } = cart;
  const subtotal = isSubscription ? planTier?.priceNgn ?? 0 : quote?.subtotalNgn ?? null;
  const shipping = isSubscription ? 0 : quote?.shippingNgn ?? null;
  const total = isSubscription ? subtotal : quote?.totalNgn ?? null;
  const money = (value: number | null) => (value === null ? "..." : formatNgn(value));
  // Reused while the same order is being retried, new as soon as it changes.
  const attempt = React.useRef({ body: "", key: "" });

  /**
   * Hand off to the payment provider.
   *
   * This function used to be the whole checkout: it waited 1.2 seconds, built
   * an `Order` object in the browser with a `paymentRef` of `PS_` plus eight
   * random characters, wrote it to localStorage, and said "Payment successful".
   * No money moved, no row was written, and the order existed only in that one
   * browser. The server has had `/api/orders` and `/api/payments/init` the
   * whole time.
   *
   * The client now sends ids and quantities and lets the server price it. That
   * matters beyond tidiness: the old page computed the total itself, so the
   * amount charged was whatever the page decided.
   */
  async function finishOrder(shippingValues: ShippingValues | null) {
    setProcessing(true);
    try {
      if (isSubscription) {
        if (!planTier) {
          toast.error("That plan is not available");
          return;
        }
        const { redirectUrl } = await startSubscription(
          planTier.id,
          Boolean(planTier.renewal) && autoRenew,
        );
        // Leave the SPA entirely: this is the provider's hosted page.
        window.location.href = redirectUrl;
        return;
      }

      if (!shippingValues) {
        toast.error("Fill shipping details first");
        return;
      }

      const order = {
        discountCode: quote?.discountCode ?? undefined,
        items: resolved.map((r) => ({
          productId: r.productId,
          variantId: r.variantId,
          qty: r.qty,
        })),
        shipping: {
          fullName: shippingValues.fullName,
          phone: shippingValues.phone,
          address1: shippingValues.address1,
          address2: shippingValues.address2,
          city: shippingValues.city,
          state: shippingValues.state,
          country: shippingValues.country,
        },
      };
      const body = JSON.stringify(order);
      if (attempt.current.body !== body) attempt.current = { body, key: crypto.randomUUID() };
      const { redirectUrl } = await createOrder({ ...order, idempotencyKey: attempt.current.key });

      // The cart is only cleared once the server has the order. Clearing it
      // first would lose the basket if the request failed.
      clearCart();
      window.location.href = redirectUrl;
    } catch (err) {
      // A refused payment provider, an out-of-stock line, an expired session.
      // All of them used to be impossible, because nothing was contacted.
      const message =
        err instanceof Error ? err.message : "Checkout could not be started";
      toast.error(message);
      // The code may have run out or ended since the total was quoted: ask again.
      if (cart.code) cart.apply(cart.code);
      setProcessing(false);
    }
  }

  function onShippingSubmit(values: ShippingValues) {
    void finishOrder(values);
  }

  // An old link to a plan that is not sold must not offer a pay button.
  if (isSubscription && tiersLoaded && !planTier) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-foreground">
          That plan is not available right now
        </h1>
        <Button asChild className="mt-5 h-11 bg-sky-500 text-ink hover:bg-sky-500/90">
          <Link href="/upgrade">See Premium</Link>
        </Button>
      </div>
    );
  }

  // Staff and comped accounts are never asked to pay for what they have.
  if (isSubscription && planTier && accountIncludes(includedTier, planTier.id)) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-foreground">
          Your account already includes {planTier.name}
        </h1>
        <Button asChild className="mt-5 h-11 bg-sky-500 text-ink hover:bg-sky-400">
          <Link href="/home">Back to home</Link>
        </Button>
      </div>
    );
  }

  if (!isSubscription && !loading && resolved.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <h1 className="text-xl font-bold text-foreground">Your cart is empty</h1>
        <p className="mt-1 text-sm text-muted-foreground">Add items before checking out.</p>
        <Button asChild className="mt-5 h-11 bg-sky-500 text-ink hover:bg-sky-400">
          <Link href="/shop">Go to shop</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:py-8">
      <Link
        href={isSubscription ? "/upgrade" : "/cart"}
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {isSubscription ? "Back to upgrade" : "Back to cart"}
      </Link>
      <h1 className="text-xl font-bold text-foreground">
        {isSubscription ? `Confirm ${planTier?.name ?? "plan"}` : "Checkout"}
      </h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">
        {isSubscription
          ? planTier?.tagline
          : "Pay once and your order ships to the address below."}
      </p>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          {!isSubscription ? (
            <section className="rounded-2xl border border-border bg-card/40 p-5">
              <h2 className="mb-4 text-base font-semibold text-foreground">
                Shipping address
              </h2>
              <form
                onSubmit={handleSubmit(onShippingSubmit)}
                className="grid gap-3 sm:grid-cols-2"
                noValidate
              >
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="fullName">Full name</Label>
                  <Input id="fullName" {...register("fullName")} />
                  {errors.fullName ? (
                    <p className="text-xs text-red-400">{errors.fullName.message}</p>
                  ) : null}
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="phone">Phone</Label>
                  <Input id="phone" placeholder="+234 8XX XXX XXXX" {...register("phone")} />
                  {errors.phone ? (
                    <p className="text-xs text-red-400">{errors.phone.message}</p>
                  ) : null}
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="address1">Address line 1</Label>
                  <Input id="address1" {...register("address1")} />
                  {errors.address1 ? (
                    <p className="text-xs text-red-400">{errors.address1.message}</p>
                  ) : null}
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="address2">Address line 2 (optional)</Label>
                  <Input id="address2" {...register("address2")} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="city">City</Label>
                  <Input id="city" {...register("city")} />
                  {errors.city ? (
                    <p className="text-xs text-red-400">{errors.city.message}</p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="state">State</Label>
                  <Select
                    value={watchedState}
                    onValueChange={(v) => setValue("state", v, { shouldValidate: true })}
                  >
                    <SelectTrigger id="state">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {NG_STATES.map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {errors.state ? (
                    <p className="text-xs text-red-400">{errors.state.message}</p>
                  ) : null}
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="country">Country</Label>
                  <Input id="country" readOnly {...register("country")} />
                </div>
              </form>
            </section>
          ) : null}

          <section className="rounded-2xl border border-border bg-card/40 p-5">
            <h2 className="mb-4 text-base font-semibold text-foreground">Payment</h2>
            <div className="rounded-xl border border-border bg-background p-4">
              <div className="flex items-center gap-3">
                <PaystackMark />
                <div>
                  <p className="text-sm font-semibold">Pay with Paystack</p>
                  <p className="text-xs text-muted-foreground">
                    {isSubscription && autoRenew
                      ? "Card only."
                      : "Cards, bank transfer, USSD, Opay."}
                  </p>
                </div>
              </div>
            </div>
            {isSubscription && planTier?.renewal ? (
              <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 rounded-xl bg-background p-4">
                <input
                  type="checkbox"
                  checked={autoRenew}
                  onChange={(e) => setAutoRenew(e.target.checked)}
                  className="mt-0.5 size-5 shrink-0 accent-sky-500"
                />
                <span>
                  <span className="block text-sm font-semibold text-foreground">
                    {planTier.renewal.label}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {autoRenew ? planTier.renewal.onNote : planTier.renewal.offNote}
                  </span>
                </span>
              </label>
            ) : null}
            {isSubscription && change?.sentence ? (
              <p className="mt-3 text-sm leading-relaxed text-foreground">
                {change.sentence}
                {change.allowed ? null : (
                  <>
                    {" "}
                    <Link href="/settings/billing" className="font-semibold text-sky-300">
                      Open Billing
                    </Link>
                  </>
                )}
              </p>
            ) : null}
            <div className="mt-4 space-y-2">
              <PaystackButton
                disabled={isSubscription ? change?.allowed === false : !quote || cart.checking}
                className="min-h-12 text-base"
                loading={processing}
                onClick={
                  isSubscription
                    ? () => finishOrder(null)
                    : handleSubmit(onShippingSubmit, () => toast.error("Fix shipping details"))
                }
              >
                {processing
                  ? "Processing…"
                  : `Pay ${money(total)} with Paystack`}
              </PaystackButton>
            </div>
            <div className="mt-4 space-y-2">
              {isSubscription ? (
                <>
                  {planTier?.comparisons?.[0] ? (
                    <ComparisonLine row={planTier.comparisons[0]} />
                  ) : null}
                  {planTier?.promises ? <Promises promises={planTier.promises} /> : null}
                </>
              ) : (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  If an item arrives damaged, faulty or not as described, we will
                  replace or refund it, as Nigerian consumer law gives you the right to.
                </p>
              )}
            </div>
            <p className="mt-3 flex items-center justify-center gap-1 text-[11px] text-muted-foreground">
              <ShieldCheck className="size-3 text-sky-400" />
              256-bit secure. No card data leaves Paystack.
            </p>
          </section>
        </div>

        <aside className="rounded-2xl border border-border bg-card/40 p-5">
          <h2 className="text-base font-semibold text-foreground">Order summary</h2>
          <div className="mt-3 divide-y divide-border">
            {isSubscription ? (
              <div className="flex items-center gap-3 py-3">
                <div className="relative size-14 overflow-hidden rounded-lg bg-muted">
                  <Image src="/premium-sub.jpg" alt="" fill className="object-cover" />
                </div>
                <div className="flex-1">
                  <p className="text-sm font-semibold">EVO TV {planTier?.name ?? "Premium"}</p>
                  <p className="text-xs text-muted-foreground">
                    {autoRenew
                      ? "Renews every month"
                      : `One payment for ${planTier?.periodDays ?? 30} days`}
                  </p>
                </div>
                <div className="text-sm font-semibold">{money(subtotal)}</div>
              </div>
            ) : (
              resolved.map((r) => (
                <div
                  key={`${r.productId}-${r.variantId ?? ""}`}
                  className="flex items-center gap-3 py-3"
                >
                  <div className="size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                    {/* MediaImage rather than next/image with a placeholder
                        fallback: the stock placeholder is a near-white
                        rectangle, and a product with no photo should get the
                        branded tile like it does everywhere else. */}
                    <MediaImage
                      src={r.product.images[0]}
                      alt={r.product.name}
                      seed={r.product.id}
                      className="size-full object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-1 text-sm font-semibold">{r.product.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {r.variantLabel ? `${r.variantLabel} · ` : ""}Qty {r.qty}
                    </p>
                  </div>
                  <div className="text-sm font-semibold">{formatNgn(r.subtotal)}</div>
                </div>
              ))
            )}
          </div>
          <dl className="mt-3 space-y-2 pt-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd>{money(subtotal)}</dd>
            </div>
            {!isSubscription && quote?.discountNgn ? (
              <div className="flex justify-between text-sky-400">
                <dt>Discount</dt>
                <dd>-{formatNgn(quote.discountNgn)}</dd>
              </div>
            ) : null}
            {!isSubscription ? (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Shipping</dt>
                <dd>{shipping === 0 ? <span className="text-sky-400">Free</span> : money(shipping)}</dd>
              </div>
            ) : null}
            <div className="flex justify-between pt-3 text-base font-bold">
              <dt>Total</dt>
              <dd>{money(total)}</dd>
            </div>
          </dl>
          {!isSubscription ? (
            <>
              {cart.error ? (
                <div role="alert" className="mt-2 flex items-center justify-between gap-3 text-sm text-red-400">
                  <p>{cart.error}</p>
                  <Button variant="ghost" className="min-h-11" onClick={() => cart.apply(cart.code)}>
                    Retry
                  </Button>
                </div>
              ) : null}
              <DiscountField cart={cart} />
            </>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
