import { FAILED_CHARGE_SENTENCE } from "@/lib/content/premium-promises";

/**
 * The questions and answers printed on /upgrade.
 *
 * Shared rather than duplicated because the page renders these and the layout
 * marks them up as an `FAQPage`. Google requires the answer text in the
 * structured data to be the text a reader can actually see, so the two must
 * come from one place: a copy edit on the page that left the markup behind
 * would turn a rich result into a manual action.
 */
export const UPGRADE_FAQ = [
  {
    q: "Can I cancel anytime?",
    a: `Yes. Premium renews automatically each month when you leave Renew automatically on; turn it off any time in Billing and it runs to the end of the period you paid for. ${FAILED_CHARGE_SENTENCE} With it off, one payment covers 30 days and nothing else is charged.`,
  },
  {
    q: "Which payment methods work?",
    a: "Automatic renewal is card only. A single payment can also be a bank transfer or USSD. Paystack takes every payment, and card details never touch EVO TV's servers.",
  },
  {
    q: "What happens to my account if I stop paying?",
    a: "Nothing is deleted. You drop back to Free, keep your follows, watch history and profile, and the ads come back.",
  },
  {
    q: "Do I need to pay to chat?",
    a: "No. Chat is free on every stream. Premium also lifts slow mode.",
  },
] as const;
