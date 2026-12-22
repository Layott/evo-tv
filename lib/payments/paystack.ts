import "server-only";
import crypto from "node:crypto";
import type {
  PaymentProvider,
  CheckoutResult,
  VerificationResult,
  CheckoutInit,
  ProviderSubscription,
  WebhookEvent,
} from "./provider";
import { cachedPlanCode, rememberPlanCode } from "./plan-cache";

const BASE = "https://api.paystack.co";

function secretKey(): string {
  const k = process.env.PAYSTACK_SECRET_KEY;
  if (!k) throw new Error("PAYSTACK_SECRET_KEY not set");
  return k;
}

async function psFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${secretKey()}`,
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`Paystack ${res.status}: ${await res.text()}`);
  return (await res.json()) as T;
}

/** Paystack sends `plan` as a code, an object, `{}` or null, depending on the endpoint. */
interface RawPlan {
  plan_code?: string;
  name?: string;
}

interface RawCustomer {
  customer_code?: string;
  email?: string;
}

interface RawCharge {
  reference: string;
  status: string;
  amount: number;
  paid_at: string | null;
  metadata?: { userId?: string; plan?: string } | null;
  plan?: RawPlan | string | null;
  plan_object?: RawPlan | null;
  customer?: RawCustomer | null;
}

interface RawSubscription {
  subscription_code?: string;
  email_token?: string;
  status?: string;
  next_payment_date?: string | null;
  plan?: RawPlan | null;
  customer?: RawCustomer | number | null;
}

interface RawPlanRow {
  plan_code: string;
  name: string;
  amount: number;
  interval: string;
  currency: string;
  is_deleted?: boolean;
  is_archived?: boolean;
}

function toPayment(d: RawCharge): VerificationResult {
  const plan: RawPlan =
    typeof d.plan === "string" ? { plan_code: d.plan } : (d.plan ?? {});
  return {
    reference: d.reference,
    status: d.status === "success" ? "success" : d.status === "failed" ? "failed" : "pending",
    amountNgn: Math.round(d.amount / 100),
    userId: d.metadata?.userId,
    plan: d.metadata?.plan,
    paidAt: d.paid_at ?? undefined,
    planCode: plan.plan_code ?? d.plan_object?.plan_code,
    planName: plan.name ?? d.plan_object?.name,
    customerCode: d.customer?.customer_code,
    customerEmail: d.customer?.email,
  };
}

function toSubscription(d: RawSubscription): ProviderSubscription {
  const customer = typeof d.customer === "object" ? d.customer : null;
  return {
    code: d.subscription_code ?? "",
    emailToken: d.email_token,
    status: d.status,
    nextChargeAt: d.next_payment_date ?? undefined,
    planName: d.plan?.name,
    planCode: d.plan?.plan_code,
    customerCode: customer?.customer_code,
    customerEmail: customer?.email,
  };
}

/** Test and live keys have separate plans, so they cache separately. */
const planKey = (name: string) =>
  `paystack:plan:${secretKey().startsWith("sk_live") ? "live" : "test"}:${name}`;

const creating = new Map<string, Promise<string>>();

async function findOrCreatePlan(name: string, amountNgn: number): Promise<string> {
  const kobo = amountNgn * 100;
  for (let page = 1; page <= 50; page++) {
    const res = await psFetch<{ data: RawPlanRow[] }>(`/plan?perPage=100&page=${page}`);
    const match = res.data.find(
      (p) =>
        p.name === name &&
        p.amount === kobo &&
        p.interval === "monthly" &&
        p.currency === "NGN" &&
        !p.is_deleted &&
        !p.is_archived,
    );
    if (match) return match.plan_code;
    if (res.data.length < 100) break;
  }
  const made = await psFetch<{ data: { plan_code: string } }>("/plan", {
    method: "POST",
    body: JSON.stringify({ name, interval: "monthly", amount: kobo, currency: "NGN" }),
  });
  return made.data.plan_code;
}

export const paystack: PaymentProvider = {
  id: "paystack",
  async initCheckout(input: CheckoutInit): Promise<CheckoutResult> {
    const body = {
      email: input.email,
      amount: input.amountNgn * 100,
      reference: input.reference,
      metadata: input.metadata ?? {},
      callback_url: input.callbackUrl,
      currency: "NGN",
      ...(input.planCode ? { plan: input.planCode, channels: ["card"] } : {}),
    };
    const res = await psFetch<{
      data: { authorization_url: string; access_code: string; reference: string };
    }>("/transaction/initialize", {
      method: "POST",
      body: JSON.stringify(body),
    });
    return {
      redirectUrl: res.data.authorization_url,
      reference: res.data.reference,
      accessCode: res.data.access_code,
    };
  },
  async verify(reference: string): Promise<VerificationResult> {
    const res = await psFetch<{ data: RawCharge }>(
      `/transaction/verify/${encodeURIComponent(reference)}`,
    );
    return toPayment(res.data);
  },
  async handleWebhook(rawBody: string, signature: string | null): Promise<WebhookEvent> {
    if (!signature) throw new Error("Missing x-paystack-signature header");
    const expected = crypto
      .createHmac("sha512", secretKey())
      .update(rawBody)
      .digest("hex");
    if (expected.length !== signature.length) throw new Error("Bad signature");
    if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) {
      throw new Error("Bad signature");
    }
    const parsed = JSON.parse(rawBody) as {
      event: string;
      data: RawCharge &
        RawSubscription & {
          invoice_code?: string;
          period_start?: string;
          subscription?: RawSubscription;
        };
    };
    const d = parsed.data;
    const event: WebhookEvent = {
      ...toPayment({ ...d, amount: d.amount ?? 0 }),
      event: parsed.event,
    };
    // Invoice events nest the subscription; subscription events are one.
    const sub = d.subscription ?? (d.subscription_code ? d : undefined);
    if (sub?.subscription_code) {
      event.subscription = {
        ...toSubscription(sub),
        planName: sub.plan?.name ?? d.plan_object?.name ?? event.planName,
        customerCode: d.customer?.customer_code,
        customerEmail: d.customer?.email,
      };
      event.invoiceKey = d.invoice_code ?? d.period_start ?? sub.next_payment_date ?? undefined;
    }
    return event;
  },
  async ensurePlan({ name, amountNgn }) {
    const key = planKey(name);
    const hit = await cachedPlanCode(key);
    if (hit) return hit;
    let pending = creating.get(key);
    if (!pending) {
      pending = findOrCreatePlan(name, amountNgn)
        .then(async (code) => {
          await rememberPlanCode(key, code);
          return code;
        })
        .finally(() => creating.delete(key));
      creating.set(key, pending);
    }
    return pending;
  },
  async getSubscription(code) {
    const res = await psFetch<{ data: RawSubscription }>(
      `/subscription/${encodeURIComponent(code)}`,
    );
    return toSubscription(res.data);
  },
  async findSubscriptions(customer) {
    const who = await psFetch<{ data: { id: number; customer_code: string; email: string } }>(
      `/customer/${encodeURIComponent(customer)}`,
    );
    const res = await psFetch<{ data: RawSubscription[] }>(
      `/subscription?perPage=100&customer=${who.data.id}`,
    );
    return res.data.map((s) => ({
      ...toSubscription(s),
      customerCode: who.data.customer_code,
      customerEmail: who.data.email,
    }));
  },
  async disableSubscription({ code, emailToken }) {
    await psFetch("/subscription/disable", {
      method: "POST",
      body: JSON.stringify({ code, token: emailToken }),
    });
  },
  async manageLink(code) {
    const res = await psFetch<{ data: { link?: string } }>(
      `/subscription/${encodeURIComponent(code)}/manage/link`,
    );
    return res.data.link ?? null;
  },
};
