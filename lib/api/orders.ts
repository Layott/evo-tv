import "server-only";
import { desc, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { claimDiscount, recordRedemption, type AppliedDiscount } from "@/lib/discounts/service";
import type { Order, OrderItem, OrderStatus } from "@/lib/types";

const SHIPPING_FLAT_NGN = 2_500;
const FREE_SHIPPING_THRESHOLD_NGN = 50_000;

export function computeShipping(subtotalNgn: number): number {
  return subtotalNgn >= FREE_SHIPPING_THRESHOLD_NGN ? 0 : SHIPPING_FLAT_NGN;
}

function toOrder(r: typeof schema.orders.$inferSelect): Order {
  const shipping = r.shipping ?? {
    fullName: "",
    phone: "",
    address1: "",
    address2: "",
    city: "",
    state: "",
    country: "",
  };
  return {
    id: r.id,
    userId: r.userId,
    status: r.status as OrderStatus,
    items: r.items,
    subtotalNgn: r.subtotalNgn,
    shippingNgn: r.shippingNgn,
    discountNgn: Math.max(0, r.subtotalNgn + r.shippingNgn - r.totalNgn),
    totalNgn: r.totalNgn,
    shipping: {
      fullName: shipping.fullName,
      phone: shipping.phone,
      address1: shipping.address1,
      address2: shipping.address2 ?? "",
      city: shipping.city,
      state: shipping.state,
      country: shipping.country,
    },
    // Type `Order.paymentProvider` only supports paystack|stripe in public
    // DTOs; collapse `mock` to `paystack` so shop orders paid in dev mode
    // still surface a valid enum to clients.
    paymentProvider:
      r.paymentProvider === "stripe" ? "stripe" : "paystack",
    paymentRef: r.paymentRef,
    createdAt: r.createdAt,
    trackingNumber: r.trackingNumber,
  };
}

function genOrderId(): string {
  return (
    "ord_" +
    Array.from(crypto.getRandomValues(new Uint8Array(8)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
  );
}

export interface CreateOrderItemInput {
  productId: string;
  variantId?: string | null;
  qty: number;
}

export interface CreateOrderInput {
  userId: string;
  items: CreateOrderItemInput[];
  shipping: {
    fullName: string;
    phone: string;
    address1: string;
    address2?: string;
    city: string;
    state: string;
    country: string;
  };
  paymentProvider: "paystack" | "mock" | "stripe";
  /** The code the buyer typed. What it is worth is decided here, never sent. */
  discountCode?: string;
}

export class OrderValidationError extends Error {
  code: "empty_cart" | "product_missing" | "variant_missing" | "out_of_stock";
  productId?: string;
  variantId?: string | null;
  constructor(
    code: OrderValidationError["code"],
    message: string,
    productId?: string,
    variantId?: string | null
  ) {
    super(message);
    this.code = code;
    this.productId = productId;
    this.variantId = variantId;
  }
}

export interface PricedCart {
  items: OrderItem[];
  subtotalNgn: number;
  shippingNgn: number;
}

/**
 * What the lines cost, from the products table alone (R73). The quote and the
 * order both price through here. A quote skips the stock check: running out is
 * said when the order is placed.
 */
export async function priceCart(
  lines: CreateOrderItemInput[],
  { checkStock = true }: { checkStock?: boolean } = {},
): Promise<PricedCart> {
  if (!lines.length) {
    throw new OrderValidationError("empty_cart", "Cart is empty");
  }

  const items: OrderItem[] = [];
  let subtotalNgn = 0;

  for (const line of lines) {
    const product = (
      await db
        .select()
        .from(schema.products)
        .where(eq(schema.products.id, line.productId))
        .limit(1)
    )[0];
    if (!product || !product.active) {
      throw new OrderValidationError(
        "product_missing",
        `Product ${line.productId} unavailable`,
        line.productId
      );
    }

    let unitPriceNgn = product.priceNgn;
    let variantLabel: string | null = null;
    let variantInventory = product.inventory;
    let variantId: string | null = null;

    if (line.variantId) {
      const variant = product.variants.find((v) => v.id === line.variantId);
      if (!variant) {
        throw new OrderValidationError(
          "variant_missing",
          `Variant ${line.variantId} not found on product ${product.id}`,
          product.id,
          line.variantId
        );
      }
      unitPriceNgn = variant.priceNgn;
      variantLabel = variant.label;
      variantInventory = variant.inventory;
      variantId = variant.id;
    }

    if (checkStock && variantInventory < line.qty) {
      throw new OrderValidationError(
        "out_of_stock",
        `Insufficient stock for ${product.name}`,
        product.id,
        variantId
      );
    }

    items.push({
      productId: product.id,
      productName: product.name,
      variantId,
      variantLabel,
      qty: line.qty,
      unitPriceNgn,
      thumbnailUrl: product.images[0] ?? "",
    });
    subtotalNgn += unitPriceNgn * line.qty;
  }

  return { items, subtotalNgn, shippingNgn: computeShipping(subtotalNgn) };
}

/**
 * Insert an `orders` row in `pending` state at the server's price, with the
 * code's use recorded in the same transaction. Payment init is the caller's.
 */
export async function createOrder(input: CreateOrderInput): Promise<Order> {
  const cart = await priceCart(input.items);
  const id = genOrderId();

  await db.transaction(async (tx) => {
    let discount: AppliedDiscount | null = null;
    if (input.discountCode) {
      discount = await claimDiscount(tx, {
        code: input.discountCode,
        userId: input.userId,
        subtotalNgn: cart.subtotalNgn,
      });
    }

    await tx.insert(schema.orders).values({
      id,
      userId: input.userId,
      status: "pending",
      items: cart.items,
      subtotalNgn: cart.subtotalNgn,
      shippingNgn: cart.shippingNgn,
      totalNgn: cart.subtotalNgn - (discount?.amountOffNgn ?? 0) + cart.shippingNgn,
      shipping: {
        fullName: input.shipping.fullName,
        phone: input.shipping.phone,
        address1: input.shipping.address1,
        address2: input.shipping.address2 ?? "",
        city: input.shipping.city,
        state: input.shipping.state,
        country: input.shipping.country,
      },
      paymentProvider: input.paymentProvider,
      paymentRef: id,
      createdAt: new Date().toISOString(),
      trackingNumber: null,
    });

    if (discount) {
      await recordRedemption(tx, {
        codeId: discount.codeId,
        userId: input.userId,
        orderId: id,
        amountOffNgn: discount.amountOffNgn,
      });
    }
  });

  return (await getOrderById(id))!;
}

export async function getOrderById(id: string): Promise<Order | null> {
  const r = (
    await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.id, id))
      .limit(1)
  )[0];
  return r ? toOrder(r) : null;
}

export async function getOrderByPaymentRef(ref: string): Promise<Order | null> {
  const r = (
    await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.paymentRef, ref))
      .limit(1)
  )[0];
  return r ? toOrder(r) : null;
}

export async function listOrdersForUser(userId: string): Promise<Order[]> {
  return (
    await db
      .select()
      .from(schema.orders)
      .where(eq(schema.orders.userId, userId))
      .orderBy(desc(schema.orders.createdAt))
  ).map(toOrder);
}

export async function updateOrderStatus(
  id: string,
  status: OrderStatus,
  trackingNumber?: string | null
): Promise<Order | null> {
  const patch: Partial<typeof schema.orders.$inferInsert> = { status };
  if (trackingNumber !== undefined) patch.trackingNumber = trackingNumber;
  await db.update(schema.orders).set(patch).where(eq(schema.orders.id, id));
  return getOrderById(id);
}
