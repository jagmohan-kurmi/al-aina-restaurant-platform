# Local release QA report

Date: 2026-12-13

## Passed

- `npm test`: one automated HTTP integration scenario passed against an in-memory PostgreSQL-compatible database. It exercised owner/menu/order/POS/kitchen/payment flows, dining table/waiter sessions, supplier stock receipts, purchase order partial/final receipt and cancellation, matched supplier invoices, partial/final vendor payment records, overpayment rejection, idempotent retries, stock count/waste and per-variant recipe deduction.
- Customer feedback checks passed: incorrect tracking tokens and incomplete/unpaid orders are rejected; one feedback record is accepted after paid completion; a retry returns the original rating; manager access is allowed and waiter access is denied.
- Cash-shift checks passed: cashier shift required for POS, duplicate-open behavior, idempotent paid-in/out, unpaid-order close protection, expected drawer balance, counted variance, manager history and cashier history restrictions.
- Cash refund checks passed: only authorized roles can refund; the issuing manager needs an open, sufficiently funded drawer; refund totals cannot exceed captured cash; partial/full status updates and drawer movement reconcile; identical retries create one payout while changed-body retries fail; report totals separate gross captures, refunds and net collections; dated refund register displays reason and recorder.
- Receipt checks passed at the API/static-page level: authorized staff receive stored order/outlet/payment/refund details; 58/80 mm widths are validated; sequential print/reprint copy numbers are audited; waiter access is denied. Physical print quality, printer cuts, Hindi glyphs and ESC/POS output were not tested.
- Report exports passed HTTP integration checks: date-filtered sales, cash-refund register and expense CSV download with expected headers/filenames; leading spreadsheet formulas in refund reasons and expense text are neutralized, and roles without access receive 403.
- `npm run menu:validate`: passed for the 37-row, 7-category draft catalog.
- Node syntax checks: passed for application `.js` and `.mjs` files.
- `npm start`: launched successfully, opened the persistent local PGlite database and seeded 37 unpublished menu entries.
- The public home route, operations route, and health route are covered by the integration test. Customer prices are computed server-side; client price input is ignored.
- Kitchen cooking refuses a configured recipe when stock is short and leaves its ticket item unadvanced. A later receipt allows cooking; the tested recipe reduces stock exactly once.
- Waiter table capacity, duplicate-open conflict, waiter order idempotency, KOT creation, settlement-gated session close and role-denial checks passed.
- Reservation request idempotency, capacity-aware table confirmation, overlapping-time conflict, seating into an assigned table session and completion on session close passed.
- Delivery integration passed: overlapping zones rejected, unconfirmed delivery-fee tax blocked, quote/serviceability/minimum checks passed, delivery acceptance created a kitchen ticket and job, driver-only job scope enforced, pickup blocked until Kitchen Ready, wrong COD amount rejected, and exact cash receipt completed the order and private tracking state.
- Sales reports passed HTTP checks: daily range filtering returned transaction-backed gross captures, refunds and net totals, delivery collection reconciled to its recorded cash payment, and waiter/driver access was denied.
- Expense ledger checks passed: a dated, audited record saved once under an idempotency key, duplicate retry added no second amount, future dates were rejected, report totals reflected the expense, and waiter/driver access was denied.
- Procurement checks passed: a supplier purchase order saved once under an idempotency key; a partial receipt increased stock and the received balance; over-receiving was rejected; the final receipt closed the order; retrying that receipt did not add stock again. A second partially received order was cancelled; received stock stayed recorded and another receipt was rejected.
- Supplier payable checks passed: an invoice linked to two receipts and its purchase order was recorded once; a partial payment retry did not double-post; overpayment was rejected; the final payment set the invoice to PAID with zero outstanding balance.

## Not verified

- The isolated browser and a separate shell could not connect to the service's loopback port in this environment. Visual browser review, responsive viewport screenshots, PWA installation and offline-shell runtime behavior were therefore not completed.
- No public internet/deployment test, production PostgreSQL test, load/concurrency test, restaurant device/printer test, payment-provider sandbox, database backup restore, migration from Petpooja, or staff UAT was performed.
- The integration test uses temporary Hindi labels and tax settings in an in-memory database. Those values are not approved for the real business.

## Release decision

The local ordering and operations core, cashier drawer shifts, table/waiter service, staff-confirmed reservation requests, inventory/recipe, purchase order/receipt and receipt-matched supplier invoice/manual payment flows, postal-zone COD delivery flow, transaction-based sales/collection reports and basic append-only expense ledger are runnable and tested for development/UAT. The imported menu remains unpublished. Delivery remains closed until owner-entered coverage/fees and accountant-approved delivery-tax treatment are set; no map serviceability, delivery time slots, driver app or delivery-driver COD reconciliation is included. Reports show collections and expenses separately, but they are not accounting statements or profit calculations; date-filtered sales summaries and expense entries can be downloaded as CSV. Reservations have no business-hours calendar or customer notification. Inventory and payables remain incomplete for production: there is no batch/expiry tracking, stock locations, invoice line/tax reconciliation, external payment settlement, stock valuation or cancellation-to-waste workflow. This release is not production verified and must not replace Petpooja or accept live orders until the missing source menu, real business/tax/service data, security review, backups, device/UAT checks and owner cutover approval are complete.

Counter-cash refunds are supported and tested only for captured dine-in/pickup orders. Online gateway refunds and delivery COD refunds remain unavailable until payment settlement and driver cash handoff are reconciled. The report's “net collections less recorded expenses” is an operational comparison, not profit or a statutory accounting statement.
