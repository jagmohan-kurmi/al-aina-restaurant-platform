# Customer and restaurant workflows

The flows below define intended behavior. Timing, fees, outlet rules, payment instruments and approval limits are configurable only after client confirmation.

## Customer order journey

1. Browse the public menu as a guest; only published, available catalog entries are shown.
2. Open a dish and choose an available variant, add-ons, spice preference and special instructions. Unknown menu details must be resolved before sale.
3. Add items to a server-priced quote/cart. The client may cache the cart, but the server remains authoritative for price and availability.
4. Choose delivery, pickup, dine-in or scheduled service. For delivery, validate outlet, service zone, address pin, minimum, fee and slot. For QR dine-in, bind the session to a revocable table token.
5. Identify by optional account or one-time phone verification when required. Ask for only necessary contact/address details and consent for marketing separately.
6. Apply coupon and show item subtotal, discounts, taxes, packaging, delivery and payable total. Recalculate on server before order acceptance.
7. Choose configured payment: online payment is a separate attempt verified by provider webhook; COD/pay-at-restaurant is recorded as a tender due, not as paid.
8. Submit using an idempotency key. For native checkout, save that key and a cryptographically random private tracking token in secure device storage before sending; include the approved expected total. The server rejects token mismatches on retry and returns `QUOTE_CHANGED` before creating an order when the expected amount has gone stale. Show confirmation only after the server has persisted the order; show payment due until collected.
9. Send order event to order queue and appropriate kitchen stations. Notify customer through configured channel, with durable retry.
10. Show a privacy-scoped status timeline, estimated prep time and fulfillment progress; never reveal other customers' data.
11. Issue an invoice/receipt based on configured legal/tax rules. Record delivery, payment, refund and status events separately.
12. After completion, optionally request feedback and offer reorder/loyalty actions under consent and configured rules.

The current customer feedback flow requests one private 1–5 rating after a tracked order is both paid and completed. The tracking token authorizes submission; the restaurant's owner, administrator and manager can review it. No feedback is displayed publicly as a review or testimonial.

The Android customer app implements menu browsing, cart/quote, guest checkout, private tracking, eligible cancellation and feedback, and reservation requests. It does not add customer accounts, OTP, online payment, notifications or offline order submission. See `apps/mobile/android-customer/README.md` for build setup.

## Restaurant order and fulfillment workflow

```mermaid
flowchart TD
  Source[Website / POS / waiter / QR / phone / walk-in / approved aggregator]
  Validate[Validate outlet, menu, price, tax, availability and order type]
  Persist[Persist order snapshot and audit event]
  Route[Route item deltas to kitchen stations]
  Prepare[Prepare and update dish-level readiness]
  Pack[Pack and verify fulfillment]
  Fulfill[Serve / customer pickup / delivery]
  Tender[Reconcile tender, settlement or COD]
  Close[Complete order, ledger events and reporting]
  Source --> Validate --> Persist --> Route --> Prepare --> Pack --> Fulfill --> Tender --> Close
```

The central order service accepts only validated channel input and applies the same business rules. External orders retain source and external IDs, are deduplicated and preserve source settlement amounts. Order lifecycle, payment lifecycle, kitchen state, delivery state and refund state are separate state machines.

## POS dine-in and waiter flow

1. Cashier opens an authorized shift and selects outlet/service type.
2. Create a bill, select table/guest count where applicable, add menu variants/modifiers and customer details only when needed.
3. Waiter can add items to an assigned active table session with expected version; kitchen receives only the newly added/changed ticket lines.
4. Kitchen completes station-specific items; waiter sees served/ready state; table remains occupied until bill settlement and clearing/cleaning process.
5. Request split/merged bill by documented rule, take one or more tenders, calculate change/remaining due server-side, issue final invoice.
6. Close shift with tender totals, cash count, paid-in/out and variance reason. Reprints and voids remain in audit history.

## Kitchen and cancellation flow

Accepted item changes are ticketed per station. Staff acknowledge and update cooking/ready states. Packing verifies required items, modifiers and special instructions. Cancellation after preparation starts requires a reason and an explicit wastage/restock decision. KOT deltas reference the original ticket so staff can distinguish add-on, quantity change and cancellation.

## Reservation flow

Customer requests party size, date/time and contact. Server checks outlet schedule, duration, capacity and conflicts; it either confirms, waits for staff review or declines under configured policy. Reminder/cancellation events are queued. At arrival, staff assigns a table and associates a dining session without exposing reservation PII to unrelated tables.

## Inventory and supplier flow

1. Store manager creates purchase request/order against approved supplier and unit/price terms.
2. Authorized receiver records actual received quantity, batch/expiry and discrepancy against the PO.
3. Goods receipt posts stock movement; invoice and supplier payable are matched separately.
4. Recipe use consumes ingredients under configured production event and recipe version; manual adjustment requires reason.
5. Stock count compares ledger to physical count, records variance and approval, then posts a correction movement.
6. Waste and returns are separate movements. Reports tie each movement to source order, receipt, count or reason.

In the current local slice, table service starts when a waiter opens a configured table within its guest capacity. Waiter order rounds attach to that session and create kitchen tickets. A table cannot be opened twice or closed until its orders are completed or unpaid-cancelled. Per-variant recipe movements occur at New → Cooking; shortages leave the item New. A manager may submit a supplier purchase order, post one or more goods receipts against outstanding quantities, cancel a still-open order balance, or enter a direct receipt, physical count or raw-stock wastage entry. Receipt retries are idempotent, over-receipt is rejected, and stock movements and received quantities commit together. Supplier invoices can be linked to one or more receipts; manual partial/full vendor payments cannot exceed the invoice balance. Payment entries are audited and idempotent, but do not verify external settlement or create double-entry accounting. Batch/location tracking, invoice line-level/tax reconciliation and cooked-ticket cancellation remain future modules.

Cashiers must open a register shift before creating a POS order. Counter cash payments and reasoned paid-in/out movements update the shift's append-only movement history. A shift cannot close with linked unpaid POS orders; closing persists expected drawer cash, counted cash and variance. Managers can inspect recent shifts. Driver COD is recorded separately from the counter drawer.

## Refund and financial close flow

Staff requests cancellation/refund with reason. Permission rules validate order state, payment state and prior refund totals. Approver authorizes high-risk cases. Gateway refund is attempted idempotently and remains pending until provider confirms. Cash/UPI/card/manual refunds are recorded with reference and reconciliation. Daily close compares orders, bills, tenders, gateway settlements, aggregator settlements, refunds, cash drawer and ledger; exceptions remain visible until resolved.
