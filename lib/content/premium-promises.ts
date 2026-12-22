/**
 * The fears answered beside the buy button (R93). Each sentence has to be true
 * in the code or the terms today:
 *
 * - cancel: payments are one-off Paystack charges, and `lib/api/subscriptions`
 *   keeps access until the end of the paid period.
 * - refund: the wording of the Terms of Service.
 * - reminder: `lib/subscriptions/premium-ending.ts`, run by the reminders cron.
 */
export const PREMIUM_PROMISES = {
  cancel:
    "Cancel any time: nothing renews on its own, and you keep Premium for the whole 30 days you paid for.",
  refund:
    "Refunds follow Nigerian consumer law. If the service was not delivered as described, tell us and we will put it right.",
  reminder: "Unless you cancel, we email you 3 days before Premium ends.",
} as const;

export type PremiumPromises = typeof PREMIUM_PROMISES;
