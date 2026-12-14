# Testing plan

The brief requires automated unit, integration and end-to-end coverage plus visual QA. The current local slice has an automated HTTP integration test; the complete platform still requires the wider coverage below.

## Checks executed for the current release

- `npm test`: passed one HTTP integration scenario using an in-memory PostgreSQL-compatible database. It covers owner setup, hidden draft menu and publishing guards, pricing/order lifecycle and tracking, feedback token/eligibility/retry/role checks, kitchen and cash payment, counter cash refund no-shift/insufficient-drawer/over-cap guards, partial/final refunds, duplicate and mismatched-key retries, cashier denial and gross/refund/net reporting; cashier POS shift reconciliation; waiter table/KOT; inventory recipes/receipts/count/waste; purchase receipts/invoices/vendor payments; reservation and delivery COD/driver flows; sales CSV; expense idempotency/date/report/formula-safe CSV checks; and staff deactivation/session revocation.
- Receipt print checks exercise the protected preview, saved order/outlet/payment/refund snapshot, 58/80 mm validation, sequential audited copy numbers, public noindex preview shell and waiter denial. They do not verify physical printer paper, cuts, margins, Hindi glyphs or ESC/POS operation.
- `npm run menu:validate`: passed for 37 items, 7 categories and 1 flagged clarification.
- `node --check` for the application `.js` and `.mjs` files: passed.
- The integration test also verifies the order lifecycle against the real HTTP router. It does not replace browser visual/accessibility testing, concurrent load testing, or testing against production PostgreSQL and restaurant hardware.

Test-only Hindi names, source-verification flags and tax values live only in the in-memory test database. They must not be copied into live menu or accountant configuration.

## Test layers

- Unit: pricing, tax, coupon eligibility, order transitions, inventory conversions/recipe costing, access policy and report calculations.
- Integration: DB transactions, idempotency, payment webhook signature verification, outbox retry, inventory ledger, permission filters and provider adapters using sandbox/test doubles.
- End-to-end: customer, POS, waiter, kitchen, delivery, stock, reporting, migration and mobile viewport flows.
- Operational: printer hardware, offline sync and conflict behavior, backup restoration, load and failover where architecture supports them.
- Visual/accessibility: page layouts, keyboard/focus, reduced motion, status text/contrast, touch targets, image crop, empty/loading/error states and print layouts.

## Mandatory end-to-end scenarios from the brief

1. Customer places a direct online order.
2. Customer places COD order.
3. Payment fails and order remains accurately unpaid.
4. Duplicate verified payment webhook has one effect.
5. Customer retry cannot create duplicate order/payment.
6. Item becomes unavailable during checkout and server quote rejects/recalculates.
7. Cashier creates dine-in order.
8. Waiter adds items to an existing table.
9. Kitchen receives correct station tickets.
10. Additional KOT includes only new items.
11. Kitchen cancellation is approved and creates cancellation record.
12. Inventory deducts under configured policy.
13. Recipe portion changes stock consumption correctly.
14. Cancelled cooked food posts to wastage.
15. Cashier splits a bill and tenders reconcile.
16. Manager approves a discount; unapproved cashier cannot bypass.
17. Customer gets partial refund within refundable captured amount.
18. Delivery partner completes assigned order and records COD accurately.
19. Cashier closes shift; cash variance is visible and auditable.
20. Owner verifies daily sales against source transactions.
21. Supplier receipt updates stock once.
22. Purchase order accepts partial receipts, rejects over-receipt, duplicate retry changes neither stock nor received balance, and cancellation closes only the unreceived balance.
23. Supplier invoice matches goods receipts, records idempotent partial payments, rejects overpayment and settles at the exact balance.
24. Offline POS syncs safely after reconnection.
25. Two terminals edit same order; stale version/conflict is handled.
26. Unauthorized role/outlet cannot read or mutate protected data.
27. Backup restoration recovers DB and media to a documented RPO/RTO.
28. Site renders and works across supported mobile breakpoints.
29. Every navigation link reaches a real route/action.
30. Forms validate, announce errors and preserve safe input.
31. Every report reconciles to underlying transactions.
32. External order import deduplicates provider retries.

## Viewport matrix

Check 320, 360, 390, 430, 768, 1024, 1366, 1440 and 1920px. Verify mobile low-bandwidth behavior, POS tablet touch, wide KDS, keyboard operation, no horizontal overflow, reduced-motion and loading/error/empty states.

## Release gates

- No feature marked TESTED without automated or documented reproducible evidence.
- No financial or authorization module released without negative tests and audit review.
- No POS/printer/offline module marked operationally verified without target hardware/network trials.
- No integration marked complete without sandbox and reconciliation evidence.
- Do not call a route production-ready because it renders. Require production deployment, monitoring, backup, restore, security and UAT evidence.

## Automated scenarios currently exercised

`npm test` runs the live HTTP router against an isolated in-memory PostgreSQL-compatible database. In addition to website/POS flows, it checks tracking-token-protected customer feedback eligibility, duplicate handling and staff scope, and cashier shift opening, paid-in/out, unpaid-order close protection, expected cash and variance. It creates a dining floor, rejects guests over table capacity and duplicate active sessions, opens a waiter session, creates an idempotent KOT, verifies waiter data scope and settles/closes the session. It creates stock, supplier and purchase-order records; tests direct and PO-linked receipt idempotency, partial/final receipt, over-receipt rejection, cancellation of the unreceived balance, rejection of a later receipt against a cancelled PO, stock consistency, receipt-matched supplier invoice idempotency, partial/final vendor payments, duplicate payment retry and overpayment rejection, recipe consumption, stock shortage, wastage and counts; and completes a reservation request through a linked session. It also rejects overlapping delivery zones, checks minimum basket and fee quote, requires delivery tax confirmation, creates a delivery job on acceptance, enforces driver scope/kitchen readiness and exact COD, verifies delivery cancellation gates, records an expense once under an idempotency key, validates sales/expense totals, CSV output, formula neutralization and role scope. It does not verify concurrent production traffic, stock locations/batches, physical counts at the restaurant, route/map accuracy, delivery COD shift reconciliation, cancellation-to-waste workflow or production database behavior.
