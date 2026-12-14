# API documentation plan

This document describes both the implemented local API slice and the planned contract for future modules. The service currently uses Node's built-in HTTP server and JSON; OpenAPI generation and pagination are not implemented.

## Contract rules

- Base prefix: /api/v1.
- HTTPS JSON endpoints, OpenAPI-generated reference, versioned shared TypeScript client types.
- Authentication: customer and staff contexts are distinct. Staff calls require active outlet membership and permission. Resolve the outlet server-side from authorized context.
- IDs are opaque. Money is an integer in currency minor units with explicit ISO currency. Timestamps are UTC ISO-8601. Paginated collections use cursor + limit and stable sorting.
- Mutations that create financial/operational effects accept Idempotency-Key. Responses expose request/correlation ID and stable error code. Validation errors identify fields without returning internal details.
- Concurrency-sensitive mutations accept expectedVersion / If-Match and return 409 on stale edits.
- WebSocket events are outlet/permission scoped and are hints; clients re-fetch canonical state.

## Implemented local API

All paths below use the `/api/v1` prefix. Money is in integer paise. Staff mutations require JSON, `X-AlAina-Request: 1`, matching `Origin` and host, the `alaina.sid` session cookie, and a matching `alaina.csrf` cookie plus `X-CSRF-Token` header. Sessions last eight hours. Initial owner creation is rate-limited and accepted only from a loopback connection.

| Method and path | Access | Behavior |
|---|---|---|
| `GET /health` | Public | Process and selected database mode. |
| `GET /setup/status` | Public | Reports whether first-owner setup is required. |
| `POST /setup/owner` | Loopback only before setup | Creates the first owner and starts a staff session. |
| `POST /auth/login`, `GET /auth/me`, `POST /auth/logout` | Staff session | Sign in, inspect session user and sign out. |
| `GET /public/config`, `GET /public/menu` | Public | Outlet service state (including `demoMode`) and published, source-verified available catalog only. |
| `GET /public/pages/{slug}` | Public | Returns owner-reviewed published copy and approved gallery references for the curated `/story`, `/offers`, `/gallery`, `/catering`, `/contact`, `/privacy`, `/terms`, `/refund-policy`, `/delivery-policy`, and `/faq` routes. Draft pages return 404. Content is plain text, not HTML. |
| `GET /staff/content/pages` | Owner/Admin/Manager | Lists the ten curated page records, including drafts for staff review. |
| `PUT /staff/content/pages/{slug}` | Owner/Admin/Manager | Saves a page with an expected integer `version`; stale writes return 409. Managers can save drafts only and cannot alter live pages. Owner/Admin review is required to publish. Copy is plain text; image references require alt text and rights confirmation. |
| `POST /public/quote` | Public, rate-limited | Reprices available menu variants and computes confirmed tax/fees; delivery also checks the postal zone and minimum basket. Returns `503 DEMO_MODE_ACTIVE` when demo content mode is enabled. |
| `POST /public/orders` | Public, rate-limited + `Idempotency-Key` | Creates an unpaid pickup/dine-in/delivery web order and returns a one-time private tracking token. Returns `503 DEMO_MODE_ACTIVE` while demo content mode is on. Native clients may supply a cryptographically random `X-Order-Token-Create` value (43–100 base64url characters) and retain it securely before sending, so an idempotent retry can recover access without asking the server to store the token in plaintext. Reusing the idempotency key with a different supplied token is rejected. Native clients can include `expectedTotalPaise`; a changed total returns `409 QUOTE_CHANGED` before an order is created. Delivery is COD and requires a configured zone, address and postal code. |
| `POST /public/reservations` | Public, rate-limited + `Idempotency-Key` | Submits a future table request; returns a reference in REQUESTED state. It does not promise availability or confirm a booking. Returns `503 DEMO_MODE_ACTIVE` while demo content mode is on. |
| `GET /public/orders/{id}` | Public + `X-Order-Token` | Privacy-limited status, item snapshot and timeline. No customer phone/name is returned. |
| `GET /public/orders/lookup/{AA-XXXXXXXX}` | Public + `X-Order-Token` | Resolves a saved order code to its private order ID. |
| `POST /public/orders/{id}/cancel` | Public + `X-Order-Token` | Cancels an unpaid, pending order only. |
| `POST /public/orders/{id}/feedback` | Public + `X-Order-Token` | Accept one private rating/comment after payment and order completion; a repeated request returns the saved feedback. It is never published automatically. |
| `GET /staff/dashboard`, `/staff/orders`, `/staff/kitchen/tickets` | Role-gated staff | Current counts, order queue and kitchen tickets. |
| `GET /staff/menu` | Owner/Admin | Full draft review catalog. |
| `GET /staff/pos-menu` | Order staff | Only currently sellable public menu options for POS. |
| `PATCH /staff/menu/categories/{id}`, `PATCH /staff/menu/items/{sku}`, `PUT /staff/menu/items/{sku}/variants` | Owner/Admin | Save and gate bilingual source verification, publication, availability and variants. |
| `GET/PUT /staff/settings` | Owner/Admin | Outlet contact/service, order type, tax, minimum and packaging settings. |
| `POST/GET /staff/users`, `POST /staff/users/{id}/deactivate` | Owner | Create accounts, list accounts and revoke sessions on deactivation. |
| `POST /staff/orders` | Owner/Admin/Manager/Cashier + `Idempotency-Key` | Creates a cash POS order and kitchen ticket. |
| `POST /staff/orders/{id}/accept`, `/reject`, `/cash-payment`, `/complete` | Role-gated staff | Order transition, rejection reason, full cash recording or paid/ready completion. |
| `POST /staff/orders/{id}/refunds` + `Idempotency-Key` | Owner/Admin/Manager | Record a partial or full cash payout only against a completed/cancelled, captured counter-cash order. Requires the actor's open shift and enough recorded drawer cash; amount cannot exceed remaining captured cash. Delivery COD refunds remain blocked until driver cash handoff is reconciled. Request amount, reason and reference are fingerprinted for safe retries; refund, negative drawer movement, payment status and audit event commit atomically. |
| `GET /staff/orders/{id}/receipt-preview` | Owner/Admin/Manager/Cashier | Return a private operational receipt snapshot using stored order lines, outlet details, payment records and refund records. The preview is not a tax invoice. |
| `POST /staff/orders/{id}/receipt-prints` | Owner/Admin/Manager/Cashier | Record each requested 58 mm or 80 mm browser print/reprint with sequential copy number and audit identity. It does not confirm physical printer output or provide silent printing. |
| `PATCH /staff/kitchen/items/{id}` | Owner/Admin/Manager/Kitchen | Move one ticket item from new → cooking → ready. |
| `GET /staff/tables` | Owner/Admin/Manager/Waiter | Dining floor, table status and active session information; waiter data is assignment-scoped. |
| `POST /staff/tables/areas`, `POST /staff/tables`, `PATCH /staff/tables/{id}` | Owner/Admin/Manager | Configure active dining areas and tables. |
| `POST /staff/tables/{id}/open`, `GET /staff/table-sessions/{id}`, `POST /staff/table-sessions/{id}/close` | Owner/Admin/Manager/Waiter | Capacity-checked session lifecycle; close requires all linked orders to be completed or unpaid-cancelled. |
| `POST /staff/table-sessions/{id}/orders` | Owner/Admin/Manager/Waiter + `Idempotency-Key` | Creates a dine-in waiter order attached to the open session and creates a kitchen ticket. |
| `GET /staff/reservations?status=ACTIVE|ALL|{status}`, `PATCH /staff/reservations/{id}` | Owner/Admin/Manager | Review requests, assign a capacity-fitting table/duration, confirm/decline/cancel, seat guests into a linked dining session and complete after session close. Confirmation rejects overlapping reservations. |
| `GET/POST /staff/delivery/zones`, `PATCH /staff/delivery/zones/{id}` | Owner/Admin/Manager | Configure service postal codes, fee, minimum basket, estimate and active state. Active zones cannot overlap. Delivery fee tax treatment must be confirmed before enabling delivery. |
| `GET /staff/delivery/jobs` | Owner/Admin/Manager/Driver | Dispatch queue; drivers see only jobs assigned to their account. Includes only the recipient details required to fulfill assigned deliveries. |
| `PATCH /staff/delivery/jobs/{id}` | Owner/Admin/Manager/assigned Driver | Manager assigns/reassigns or cancels an accepted delivery only while its KOT is untouched. Assigned driver (or manager) records pickup after kitchen readiness, failure with reason or delivery completion. COD completion requires the exact due amount and records a cash payment. |
| `GET /staff/reports/sales?from=YYYY-MM-DD&to=YYYY-MM-DD` | Owner/Admin/Manager | Payment collections by business date, order type and source; daily order/cancellation activity and paid menu item totals. Maximum range is one year. No PII or accounting profit is included. |
| Sales report refund fields | Owner/Admin/Manager | Reports gross recorded payment captures and cash refunds by their respective Asia/Kolkata business dates, returns net collections after refunds, and includes a refund register of up to 200 dated records with reason, reference and recorder. Item sales remain gross and are not allocated against partial refunds. |
| `GET /staff/reports/refunds.csv?from=YYYY-MM-DD&to=YYYY-MM-DD` | Owner/Admin/Manager | Download up to 10,000 dated refund entries with order code, amount, reason, reference, recorder and cash shift. Spreadsheet formula-like text is neutralized; larger ranges must be narrowed. |
| `GET /staff/feedback` | Owner/Admin/Manager | List up to 500 private customer ratings/comments tied to completed orders. Other roles cannot read feedback. |
| `GET /staff/reports/sales.csv?from=YYYY-MM-DD&to=YYYY-MM-DD` | Owner/Admin/Manager | Download the same date-filtered sales summary, order/channel breakdowns and top paid items as UTF-8 CSV. Values are neutralized for spreadsheet formula injection. |
| `GET /staff/expenses?from=YYYY-MM-DD&to=YYYY-MM-DD`, `POST /staff/expenses` + `Idempotency-Key` | Owner/Admin/Manager | Append-only dated expense entries with category, amount, payment method and optional reference; list includes full-period totals and recent rows. Expense entries are audited and cannot be edited/deleted in this release. |
| `GET /staff/expenses.csv?from=YYYY-MM-DD&to=YYYY-MM-DD` | Owner/Admin/Manager | Download up to 10,000 date-filtered immutable expense entries with audit identity as UTF-8 CSV; larger exports require a shorter range. Text values are neutralized for spreadsheet formula injection. |
| `GET /staff/inventory` | Owner/Admin/Manager | Stock items, suppliers, recipes and recent append-only movement history. |
| `POST /staff/inventory/items`, `PATCH /staff/inventory/items/{id}` | Owner/Admin/Manager | Create ingredient stock items and configure reorder level/active state. Units are grams, millilitres or whole each-counts. |
| `POST /staff/inventory/suppliers` | Owner/Admin/Manager | Create supplier contact records. |
| `POST /staff/inventory/receipts` + `Idempotency-Key` | Owner/Admin/Manager | Record received quantities and optional invoice amounts; stock and movement ledger update in one transaction. |
| `GET /staff/purchase-orders` | Owner/Admin/Manager | Latest 100 purchase orders with supplier, line quantities, amounts and outstanding balance. |
| `POST /staff/purchase-orders` + `Idempotency-Key` | Owner/Admin/Manager | Submit a purchase order for an active supplier and 1–100 active stock items. Repeated keys return the existing order. |
| `POST /staff/purchase-orders/{id}/receipts` + `Idempotency-Key` | Owner/Admin/Manager | Receive any outstanding quantities, including partial deliveries; atomically updates receipt, stock ledger, received totals and order status. Over-receipt is rejected. |
| `POST /staff/purchase-orders/{id}/cancel` | Owner/Admin/Manager | Cancel a submitted or partially received order's outstanding balance; already received quantities and stock history remain intact. |
| `GET /staff/supplier-invoices` | Owner/Admin/Manager | Receipt-matched supplier invoices, payment history and up to 200 unmatched goods receipts. |
| `POST /staff/supplier-invoices` + `Idempotency-Key` | Owner/Admin/Manager | Record an invoice against one or more goods receipts from that supplier and optionally the linked PO. Invoice number is unique per supplier. |
| `POST /staff/supplier-invoices/{id}/payments` + `Idempotency-Key` | Owner/Admin/Manager | Record a manual full or partial cash/UPI/card/bank/cheque payment; overpayment is rejected and retries are deduplicated. This does not verify external settlement. |
| `GET /staff/cash-shifts/current` | Owner/Admin/Manager/Cashier | Current user's open shift and calculated expected drawer cash. |
| `GET /staff/cash-shifts` | Owner/Admin/Manager | Recent shift history with expected/count/variance; cashier history is not exposed. |
| `POST /staff/cash-shifts/open` | Owner/Admin/Manager/Cashier | Open one shift for the signed-in user with an opening cash float. A user cannot have two open shifts. Cashiers must open a shift before POS billing. |
| `POST /staff/cash-shifts/{id}/movements` + `Idempotency-Key` | Owner/Admin/Manager/own Cashier | Record a reasoned cash paid-in or paid-out movement. Retries do not double-post. |
| `POST /staff/cash-shifts/{id}/close` | Owner/Admin/Manager/own Cashier | Close with counted drawer cash; unpaid POS orders block closure and the expected/counted variance is saved to the audit log. |
| `PUT/DELETE /staff/inventory/recipes/{variantId}` | Owner/Admin/Manager | Set or remove ingredient quantities per active menu variant. |
| `POST /staff/inventory/items/{id}/adjust` | Owner/Admin/Manager | Set a physical count and record the signed difference with a required reason. |
| `POST /staff/inventory/items/{id}/waste` + `Idempotency-Key` | Owner/Admin/Manager/Kitchen | Record wastage against available stock with a required reason. |
| `GET /staff/audit` | Owner/Admin | Latest audited actions. |

The server ignores client-submitted prices and snapshots the current item/variant names, price, tax and kitchen station into each order. Recipe consumption is deducted at the transactional New → Cooking transition; a configured recipe with insufficient stock leaves the kitchen item New and returns a conflict. Items without recipes can still be prepared and are not deducted automatically. Reservation requests are reviewed by staff because business hours and automated availability rules are not configured; the public form does not claim a booking is confirmed. Delivery is limited to manually entered postal-code coverage and manual dispatch; online payment, map serviceability, route planning, delivery time slots and delivery-driver COD reconciliation are not included. Counter POS cash is reconciled through cashier drawer shifts. See `docs/ROLES_PERMISSIONS.md` and `docs/PROGRESS.md` for access rules and tested boundaries.

## Proposed route groups

| Group | Example endpoints | Authorization |
|---|---|---|
| Session | POST /auth/otp/request, POST /auth/otp/verify, POST /auth/session/refresh, DELETE /auth/session | OTP rate limits; customer/staff policies differ. |
| Public catalog | GET /catalog/categories, GET /catalog/items, GET /catalog/items/{slug} | Published, currently available public fields only. |
| Customer | GET/POST /customers/me/addresses, GET /customers/me/orders, GET /customers/me/loyalty | Own profile only. |
| Cart/quote | POST /quotes, POST /delivery/serviceability, GET /delivery/slots | Server prices and eligibility; quote expires. |
| Order | POST /orders, GET /orders/{id}, POST /orders/{id}/cancel, GET /orders/{id}/timeline | Customer owns order or staff has scoped permission. |
| Payment | POST /orders/{id}/payment-attempts, POST /payments/webhooks/{provider}, POST /payments/{id}/refunds | Gateway signature; role approval; idempotent. |
| Reservations | GET /availability, POST /reservations, PATCH /reservations/{id} | Customer owns booking; staff manage outlet bookings. |
| POS | POST /pos/bills, POST /pos/bills/{id}/items, POST /pos/bills/{id}/tenders, POST /pos/bills/{id}/close | POS permission; discount/override approval separate. |
| Kitchen | GET /kitchen/tickets, POST /kitchen/tickets/{id}/items/{itemId}/status | Station membership and kitchen permissions. |
| Inventory/purchase | GET /inventory/stock, POST /inventory/counts, POST /purchases, POST /goods-receipts | Store/manager permissions and approval thresholds. |
| Content/settings | GET /admin/content, PATCH /admin/content/{id}, PATCH /admin/settings | Content/settings grants; audit all edits. |
| Reports | GET /reports/{reportId}, POST /reports/exports | Role-scoped outlet/date access; export audit. |
| Integrations | POST /integrations/{provider}/webhooks, POST /integrations/{provider}/sync | Verified callbacks or authorized admin; feature gated. |

## Example error envelope

```json
{
  "error": {
    "code": "MENU_ITEM_UNAVAILABLE",
    "message": "One or more selected items are unavailable.",
    "fields": [],
    "requestId": "server-generated-correlation-id"
  }
}
```

The example ID is illustrative only and is not a live request identifier.

## Order creation contract sketch

Client submits outlet, order type, catalog item/variant IDs, modifiers, quantity, customer/address reference, requested slot and notes. Client-provided amounts are ignored. Server validates current outlet schedule, item availability, channel price, tax, coupon, delivery serviceability/minimum, order-type rules and payment choice; returns a short-lived quote with a version/hash. Order creation revalidates the quote and writes immutable snapshots in one transaction. Gateway payment is a separate attempt; webhook signature and provider event idempotency establish payment state.

## Documentation gate

Generate and review the OpenAPI contract with each API module. Include auth scope, request/response examples, idempotency, errors, pagination, rate limits, audit behavior and deprecation policy. Do not claim API readiness until contract tests and authorization tests pass.
