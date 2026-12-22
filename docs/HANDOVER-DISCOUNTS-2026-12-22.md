# Discount codes, 22 December 2026

Owner decision in session, on the cart's EVO10 that showed 10% off and was never charged: "build real ones."

Model: `lib/discounts/` (rules, schema, service, guess limit). Tables `discount_codes`,
`discount_redemptions` (migration 0064). Admin screen `/admin/discounts` (commerce).

- Shop orders only. Plans are not discounted: Paystack plan amounts are fixed.
- The amount off applies to items; delivery is charged in full; items never drop below NGN 100.
- A use is worked out from orders: paid, or pending for under 30 minutes. A failed payment cancels
  the order. A payment that lands later for a cancelled or old pending order is still honoured (the buyer
  paid that price). If the use had gone to somebody else by then, the redemption is stored with
  `over_limit` and shown on `/admin/discounts`.
- Cart and checkout ask `POST /api/orders/quote`; no shipping or discount figure is written in a screen.
- `lib/api/order-settlement.ts` settles from the callback and the webhook and refuses a paid amount
  that is not the order total (order stays pending, logged `order.paid_amount_mismatch`).
- Fixed on the way: shop checkout answered 422 on web and app because neither sent the
  Idempotency-Key the route requires.

Deploy order: backend first (migration), then the app update.

DB tests: `DISCOUNTS_TEST_DATABASE_URL=<migrated db> pnpm test`.

Open: not walked in a browser or on a phone; admin has no refund or cancel for orders.
