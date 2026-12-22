import Link from "next/link";

import { listTiers, type Tier } from "@/lib/api/tiers";
import { UPGRADE_FAQ } from "@/lib/content/upgrade-faq";
import { BackButton } from "@/components/shell/back-button";
import { ReviewsSection } from "@/components/reviews/reviews-section";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { formatNgn } from "@/components/profile/ngn";
import { PaystackMark } from "@/components/shop/paystack-button";
import { ComparisonLine, Promises } from "@/components/upgrade/premium-ladder";

/**
 * Upgrade, as a ladder (R93): what Premium does, what it costs next to things a
 * Nigerian viewer already pays for, the worries answered beside the button, and
 * one main button repeated after each section. Every price and promise comes
 * from the server's tier list.
 *
 * A server component, so the whole ladder is in the HTML. Any other paid tier
 * the list has on sale is a quiet row underneath, not a column beside Premium.
 */
export default function UpgradePage() {
  const tiers = listTiers();
  const premium = tiers.find((t) => t.id === "premium")!;
  const others = tiers.filter(
    (t) => t.priceNgn > 0 && t.onSale && t.id !== "premium",
  );

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <div className="mb-6">
        <BackButton fallbackHref="/home" />
      </div>

      <header className="max-w-2xl">
        <h1 className="text-3xl font-bold text-foreground sm:text-4xl">
          Watch EVO TV in HD with no ad breaks
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
          Premium is {formatNgn(premium.priceNgn)} a month, renewing until you
          turn it off, or a single payment for {premium.periodDays} days.
          Watching stays free; this is what paying adds.
        </p>
        <div className="mt-4 space-y-1">
          {premium.features.map((f) => (
            <p key={f} className="text-sm leading-relaxed text-foreground">
              {f}
            </p>
          ))}
        </div>
        <Buy tier={premium} />
        {others.length > 0 ? (
          <p className="mt-1">
            <a
              href="#other-plans"
              className="inline-flex min-h-11 items-center text-sm font-semibold text-sky-300 hover:text-sky-200"
            >
              {others.map((t) => `${t.name} ${formatNgn(t.priceNgn)}`).join(" or ")}
            </a>
          </p>
        ) : null}
      </header>

      <section className="mt-14 rounded-2xl bg-card/40 p-5 sm:p-6">
        <h2 className="text-lg font-semibold text-foreground">
          {formatNgn(premium.priceNgn)} next to what you already pay
        </h2>
        <div className="mt-3 space-y-2">
          {premium.comparisons?.map((row) => (
            <ComparisonLine key={row.item} row={row} />
          ))}
        </div>
        <Buy tier={premium} />
      </section>

      <div className="mt-14">
        <ReviewsSection targetType="plan" targetId="premium" />
        <Buy tier={premium} />
      </div>

      <section className="mt-14">
        <h2 className="mb-3 text-lg font-semibold text-foreground">Before you pay</h2>
        {premium.promises ? <Promises promises={premium.promises} /> : null}
        <Buy tier={premium} />
        <p className="mt-3 text-xs text-muted-foreground">
          <PaystackMark className="align-middle" /> handles the payment.
        </p>
      </section>

      <section className="mt-16">
        <h2 className="mb-3 text-lg font-semibold text-foreground">
          Frequently asked
        </h2>
        <Accordion type="single" collapsible className="rounded-2xl bg-card/40 px-4">
          {UPGRADE_FAQ.map((f, i) => (
            <AccordionItem key={f.q} value={`q-${i}`} className="border-none">
              <AccordionTrigger className="text-left">{f.q}</AccordionTrigger>
              <AccordionContent className="text-sm text-muted-foreground">
                {f.a}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
        <Buy tier={premium} />
      </section>

      {others.length > 0 ? (
        <section id="other-plans" className="mt-16 scroll-mt-20">
          <h2 className="mb-3 text-lg font-semibold text-foreground">Other plans</h2>
          <div className="space-y-3">
            {others.map((t) => (
              <div key={t.id} className="rounded-2xl bg-card/40 p-5">
                <p className="text-sm font-semibold text-foreground">
                  {t.name}, {formatNgn(t.priceNgn)} for {t.periodDays} days
                </p>
                <div className="mt-2 space-y-1">
                  {t.features.map((f) => (
                    <p key={f} className="text-sm leading-relaxed text-muted-foreground">
                      {f}
                    </p>
                  ))}
                </div>
                <Link
                  href={`/checkout?plan=${t.id}`}
                  className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-sky-300 hover:text-sky-200"
                >
                  {t.cta}
                </Link>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** The one main button. Every copy goes to the same checkout. */
function Buy({ tier }: { tier: Tier }) {
  return (
    <Button
      asChild
      className="mt-5 h-12 w-full bg-sky-500 text-base font-semibold text-ink hover:bg-sky-400 sm:w-auto sm:px-8"
    >
      <Link href={`/checkout?plan=${tier.id}`}>
        Get {tier.name} for {formatNgn(tier.priceNgn)}
      </Link>
    </Button>
  );
}
