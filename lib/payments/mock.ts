import "server-only";
import type {
  PaymentProvider,
  CheckoutResult,
  VerificationResult,
  CheckoutInit,
  ProviderSubscription,
} from "./provider";

declare global {
  // eslint-disable-next-line no-var
  var __evo_mock_payment_state: Map<string, VerificationResult> | undefined;
}

const state: Map<string, VerificationResult> =
  globalThis.__evo_mock_payment_state ?? new Map<string, VerificationResult>();
if (!globalThis.__evo_mock_payment_state) {
  globalThis.__evo_mock_payment_state = state;
}

/** Offline plans and subscriptions: plan code to name, subscription code to its state. */
const plans = new Map<string, string>();
const subscriptions = new Map<string, ProviderSubscription>();

export const mock: PaymentProvider = {
  id: "mock",
  async initCheckout(input: CheckoutInit): Promise<CheckoutResult> {
    const planName = input.planCode ? plans.get(input.planCode) : undefined;
    const customerCode = `CUS_mock_${input.userId}`;
    if (input.planCode) {
      const code = `SUB_mock_${input.userId}`;
      subscriptions.set(code, {
        code,
        emailToken: "mock-email-token",
        status: "active",
        planName,
        planCode: input.planCode,
        customerCode,
        customerEmail: input.email,
      });
    }
    state.set(input.reference, {
      planCode: input.planCode,
      planName,
      customerCode,
      customerEmail: input.email,
      reference: input.reference,
      status: "success",
      amountNgn: input.amountNgn,
      userId: input.userId,
      // Mirror what Paystack gives back, so a flow that works against the mock
      // is actually exercising the same shape in production.
      plan:
        typeof input.metadata?.plan === "string" ? input.metadata.plan : undefined,
      checkoutRef:
        typeof input.metadata?.checkout === "string" ? input.metadata.checkout : undefined,
      paidAt: new Date().toISOString(),
    });
    return {
      redirectUrl: `${input.callbackUrl}?reference=${encodeURIComponent(input.reference)}&mock=1`,
      reference: input.reference,
    };
  },
  async verify(reference: string): Promise<VerificationResult> {
    return (
      state.get(reference) ?? {
        reference,
        status: "failed",
        amountNgn: 0,
      }
    );
  },
  async handleWebhook(rawBody: string) {
    const parsed = JSON.parse(rawBody) as { reference: string };
    return { ...(await this.verify(parsed.reference)), event: "charge.success" };
  },
  async ensurePlan({ name, amountNgn }) {
    const code = `PLN_mock_${amountNgn}`;
    plans.set(code, name);
    return code;
  },
  async getSubscription(code) {
    return subscriptions.get(code) ?? { code, status: "cancelled" };
  },
  async findSubscriptions(customer) {
    return [...subscriptions.values()].filter(
      (s) => s.customerCode === customer || s.customerEmail === customer,
    );
  },
  async disableSubscription({ code }) {
    const sub = subscriptions.get(code);
    if (sub) sub.status = "cancelled";
  },
};
