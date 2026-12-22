/**
 * The fears answered beside the buy button (R93). Each sentence has to be true
 * in the code or the terms today:
 *
 * - cancel: `lib/api/subscriptions` switches renewal off at Paystack and keeps
 *   access until the end of the paid period.
 * - refund: the wording of the Terms of Service.
 * - reminder: `lib/subscriptions/premium-ending.ts`, run by the reminders cron.
 */
/** Said wherever renewal is explained. The rule itself is `lib/subscriptions/period`. */
export const FAILED_CHARGE_SENTENCE =
  "If a monthly charge fails, you keep your plan for 3 days, then it ends.";

export const PREMIUM_PROMISES = {
  cancel: `Your plan renews automatically each month when you leave Renew automatically on; turn it off any time in Billing and it runs to the end of the period you paid for. ${FAILED_CHARGE_SENTENCE}`,
  refund:
    "Refunds follow Nigerian consumer law. If the service was not delivered as described, tell us and we will put it right.",
  reminder:
    "We email you 3 days before your card is charged, or 3 days before your plan ends if it does not renew. No reminder once you turn renewal off.",
} as const;

export type PremiumPromises = typeof PREMIUM_PROMISES;
