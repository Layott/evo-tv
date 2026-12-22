import "server-only";

import { decryptSecret, encryptSecret } from "@/lib/crypto/secret-box";
import { parsePlanName } from "@/lib/api/tiers";
import type { TierId } from "@/lib/plans/model";
import { mock } from "@/lib/payments/mock";
import { paystack } from "@/lib/payments/paystack";
import type { PaymentProvider, ProviderSubscription } from "@/lib/payments/provider";

/**
 * Talking to the provider about renewal. No database writes here: the
 * subscriptions model (`lib/api/subscriptions`) owns those.
 */

/** A row's own provider, not the one configured today. */
export const providerFor = (id: string): PaymentProvider => (id === "paystack" ? paystack : mock);

/**
 * The email token is stored encrypted or not at all (R63). Without a
 * SECRET_BOX_KEY it is asked from the provider again when it is needed.
 */
export function sealToken(token: string | undefined): string | null {
  if (!token) return null;
  try {
    return encryptSecret(token);
  } catch {
    console.warn("subscription email token not stored: SECRET_BOX_KEY is not set");
    return null;
  }
}

function openToken(stored: string | null): string | undefined {
  if (!stored) return undefined;
  try {
    return decryptSecret(stored);
  } catch {
    return undefined;
  }
}

export class RenewalError extends Error {
  constructor(
    public code: "RENEWAL_NOT_READY" | "RENEWAL_STOP_FAILED",
    message: string,
  ) {
    super(message);
  }
}

export interface RenewingRow {
  provider: string;
  providerSubscriptionCode: string | null;
  providerEmailTokenEnc: string | null;
  providerCustomerCode: string | null;
}

/** Charging states. `non-renewing`, `cancelled` and `completed` take no more money. */
const CHARGING = ["active", "attention"];
export const isChargingStatus = (status: string | undefined) => CHARGING.includes(status ?? "");

/**
 * Switch off every subscription of ours that can still charge this member. The
 * stored code first; the provider's own list as well, so a second subscription
 * (two tabs, two payments) does not keep charging. Throws if it cannot be sure.
 */
export async function stopAtProvider(
  row: RenewingRow,
  email: string,
  /** Only the subscriptions of this plan; all of ours when left out. */
  tier?: TierId,
): Promise<void> {
  const ofThisPlan = (name: string | undefined) => {
    const plan = parsePlanName(name);
    return Boolean(plan) && (!tier || plan!.tier.id === tier);
  };
  const provider = providerFor(row.provider);
  const targets = new Map<string, string | undefined>();
  if (row.providerSubscriptionCode) {
    targets.set(row.providerSubscriptionCode, openToken(row.providerEmailTokenEnc));
  }

  let listed: ProviderSubscription[] | null = null;
  try {
    listed = await provider.findSubscriptions(row.providerCustomerCode ?? email);
  } catch (err) {
    console.error("could not list subscriptions", (err as Error).message);
    if (targets.size === 0) {
      throw new RenewalError("RENEWAL_STOP_FAILED", "Paystack did not answer. Try again in a moment.");
    }
  }
  for (const s of listed ?? []) {
    if (!ofThisPlan(s.planName)) continue;
    if (CHARGING.includes(s.status ?? "")) targets.set(s.code, s.emailToken ?? targets.get(s.code));
    else targets.delete(s.code);
  }
  if (targets.size === 0) {
    // Listed and already off: done. Nothing listed at all: it is not there yet.
    if (listed?.some((s) => ofThisPlan(s.planName))) return;
    throw new RenewalError(
      "RENEWAL_NOT_READY",
      "Paystack is still setting up your renewal. Try again in a few minutes.",
    );
  }

  for (const [code, known] of targets) {
    try {
      const token = known ?? (await provider.getSubscription(code)).emailToken;
      if (!token) throw new Error("no email token");
      await provider.disableSubscription({ code, emailToken: token });
    } catch (err) {
      // Already off counts as off.
      const now = await provider.getSubscription(code).catch(() => null);
      if (now?.status && !CHARGING.includes(now.status)) continue;
      console.error("could not disable subscription", code, (err as Error).message);
      throw new RenewalError("RENEWAL_STOP_FAILED", "Paystack did not answer. Try again in a moment.");
    }
  }
}

/** True when the provider holds a charging plan of ours other than `code`. */
export async function anotherCharging(
  providerId: string,
  customer: string,
  code: string,
): Promise<boolean> {
  const listed = await providerFor(providerId).findSubscriptions(customer);
  return listed.some(
    (s) => s.code !== code && parsePlanName(s.planName) && CHARGING.includes(s.status ?? ""),
  );
}
