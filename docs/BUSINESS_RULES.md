# Business rules and invariants

Rules below are required design constraints. Values that depend on the restaurant remain configurable and unconfirmed.

## Catalog and prices

- An item is sellable only if published, outlet/channel enabled, within its schedule, and available under the applicable stock/86 policy.
- Menu transcription is not publication approval. Maintain original source text and client approval/version.
- A row with two listed prices has two amount options but unknown size labels. Show labels only after confirmation; don't infer Half/Full.
- The second Egg entry, Hindi names, descriptions, allergens, dietary category, taxes, packaging, add-ons, station, recipes and prep time need confirmation/configuration.
- Store currency explicitly as INR for the initial proposed market. Prices are minor-unit integers. Channel-specific price and effective period must be explicit.
- Every order line snapshots SKU, names, selected variant, modifiers, unit price, discount, tax, charge, quantity and currency at acceptance.

## Order lifecycle

- Keep order, payment, kitchen, fulfillment and refund states independent.
- Suggested order state: PENDING, CONFIRMED, PREPARING, READY, OUT_FOR_DELIVERY, COMPLETED, CANCELLED, with type-specific valid transitions. Dine-in/pickup do not enter delivery states.
- Every transition records actor/system, outlet, prior/new state, reason, timestamp and source.
- Reject/cancel after kitchen start requires reason and configured waste/restock decision. Never silently erase cooked food.
- Edits to an accepted order produce deltas; send only changed/new/cancelled items to kitchen tickets.
- The server recalculates price/tax/discount/fee at quote and order acceptance. Quotes expire and are revalidated.
- Duplicate client retries, gateway webhooks and external imports use idempotency keys and provider/source identifiers.

## Payments and finance

- Gateway payment is pending until server verifies provider signature/event and reconciles amount/currency/order.
- Cashier POS orders require an open cashier shift. Counter cash payments and paid-in/out movements post to the shift ledger in the same transaction; cash shift close is blocked by unpaid linked POS orders and records expected, counted and variance values.
- Driver cash-on-delivery is an order payment but remains outside the cashier drawer shift; a separate driver handoff/cash reconciliation is still needed.
- The implemented refund path records a manual cash payout only for completed/cancelled counter orders with a captured cash payment. Each refund is capped by captured cash less prior refunds, requires the issuing manager's open drawer and sufficient recorded cash, and posts the refund, negative drawer movement, payment status and audit event in one transaction. Request amount/reason/reference are fingerprinted with the idempotency key so a changed retry is rejected.
- Delivery COD refunds are blocked until driver cash handoff is reconciled; refunds to UPI/card/online payments need an approved provider integration and are not implemented. Reports show payment captures and refunds on their own business dates and calculate net collections; partial refunds are not allocated to individual menu items.
- Payment gateway refund attempt/result lifecycle is separately recorded when an approved gateway is integrated.
- Cash/UPI/card/mixed POS tenders reconcile to final bill; change, partial dues, cashier and shift are traceable.
- No invoice number is reused after issue. Reprints create audit events and indicate copy/reprint.
- Manager-authorized discounts, complimentary items and price override record requester, approver, reason, amount and timestamp.
- Financial reports reconcile to ledger/source transactions; closed accounting periods use approved adjustment entries, not edits.

## Inventory and purchasing

- Stock is an append-only movement ledger by outlet, location, item and batch where used. On-hand is a derived balance.
- Recipe consumption uses approved recipe version and unit conversions. Recipe change does not rewrite historical consumption.
- Receiving, transfers, waste, counts, sales consumption and reversals each have distinct reference and reason.
- Purchase order, goods receipt, supplier invoice and supplier payment are separate states/records. Receipt posts stock; invoice/payments drive payable balances.
- Low-stock thresholds are per outlet and verified ingredient data; don't estimate production consumption before recipes exist.

The current local slice uses base units of grams, millilitres or whole each-counts, stores thousandths as integer milli-units, and updates the balance cache with the movement in one transaction. A saved recipe is per active menu variant. The recipe is deducted once when its kitchen item moves from New to Cooking; insufficient quantity blocks that transition. An item without a recipe does not auto-deduct. Stock counts and waste need a reason; stock-count approval thresholds, location/batch tracking, transfers, receipt-to-PO matching and cooked-item cancellation/waste handling remain unimplemented.

## Reservations, QR and delivery

- Reservation availability uses table capacity, service windows, duration/turnaround, status and conflict-safe transactions. These policies await client values.
- Table QR tokens are random, scoped and revocable. Guest access is restricted to that table's active menu/order context.
- Delivery eligibility, min amount, distance/zone, fee and slot are server-calculated from approved outlet configuration; do not expose unsupported locations.
- Delivery assignment status and cash collection are independently reconciled.

## Customer, marketing and staff

- Use customer data only for stated purpose and consent; limit staff access by task.
- Loyalty earns/redeems via append-only transactions with explicit cancellation/reversal behavior.
- Coupon rules are server evaluated for dates, outlet, channel, customer, order amount, limits and stackability.
- Payroll, personal details and attendance have least-privilege access and audit. No payroll or HR figures are displayed to general staff.

## Offline POS

- Offline capability must be visible at terminal and on receipts.
- Do not accept/verify online payment offline.
- Every queued operation gets a durable unique transaction ID and deterministic replay behavior.
- Multiple terminal invoice allocation and conflict strategy require explicit decision based on actual network topology; do not claim multi-terminal offline safety until verified.
