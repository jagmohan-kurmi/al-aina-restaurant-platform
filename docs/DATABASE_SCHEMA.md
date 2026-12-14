# Database architecture

## Principles

PostgreSQL is the transactional source of truth. Use normalized relational data for mutable masters and append-only records for financial, inventory, status and audit histories. Use UUID/ULID identifiers, explicit foreign keys, unique constraints, check constraints for nonnegative quantities/money where appropriate, indexes for outlet/date/status and external idempotency keys, and migrations reviewed before deployment. Monetary values are integer minor units with currency code. Persist timestamps in UTC; use Asia/Kolkata for current business-time reporting and store timezone per outlet.

The platform is for one business, optionally with multiple outlets. Business ownership is a configuration boundary, not a SaaS tenant model. Most operational rows carry outlet_id; shared catalog and global configuration can be explicitly marked global.

## Current local schema implementation

The runnable local slice has additive migrations `0001_core.sql` through `0012_receipt_print_requests.sql`: core ordering/access, dining tables, inventory/recipes, reservations, postal-zone delivery, an append-only expense ledger, procurement, supplier invoices/payments, cashier cash shifts, customer order feedback and manual counter-cash refunds. `order_feedback` stores one private 1–5 rating and optional comment for a completed, paid order, tied to its tracking-token-protected order; it is not automatically published as a testimonial. `order_refunds` stores the order/payment/shift links, cash amount, reason, reference, actor, idempotency key and request fingerprint; a refund and negative shift movement commit with the order's REFUNDED state and audit event. Inventory uses `inventory_items`, `inventory_suppliers`, `inventory_recipes`, `inventory_recipe_lines`, `inventory_receipts`, `inventory_receipt_lines` and `inventory_movements`. Purchase ordering uses `purchase_orders` and `purchase_order_lines`; goods receipts can reference order lines and update received quantities, inventory balances and append-only stock movements in one transaction. Supplier payable records use `supplier_invoices`, `supplier_invoice_receipts` and `supplier_payments`; receipt matches and manual partial payments are audited and idempotent, but are not a double-entry ledger or external settlement verification. Cash accountability uses `cash_shifts` and append-only `cash_shift_movements`; counter cash payments link to a shift, and cashiers cannot create POS orders without an open shift. `orders.cash_shift_id` identifies the owning POS shift and `payments.cash_shift_id` associates tender. Quantities are integer milli-units of a base unit (g, ml or each) to avoid floating-point stock arithmetic. `on_hand_milli` is a transactionally maintained balance cache; every change is paired with an append-only signed movement. A kitchen-item reference and uniqueness constraint prevent a second recipe deduction for the same item. Recipes are attached to a menu variant so different portions can use different quantities. This local model does not yet include stock locations, batches/expiry, accounting valuation, payment settlement integrations or invoice line-level/three-way reconciliation.

Migration `0012_receipt_print_requests.sql` logs each authorized browser print request with order, outlet, actor, selected 58/80 mm paper width and sequential copy number. It records a print request, not proof that a physical printer produced paper.

Dining uses `dining_areas`, `dining_tables` and `dining_sessions`; a partial unique index prevents two open sessions on one table. Orders may reference a table session. Reservations use `reservations` and link to a dining session when seated. Delivery uses `delivery_zones`, `delivery_jobs` and append-only `delivery_job_events`; orders store the configured zone, customer delivery address and postal code. COD receipt is recorded in `payments` when the assigned driver marks the order delivered and remains outside cashier drawer shifts. Expenses are immutable rows in `expenses`, uniquely keyed by outlet and idempotency key; correction and accounting-adjustment workflows are not implemented. Public QR ordering is not part of these migrations. Delivery does not yet model route distance, slots, delivery cash reconciliation or external delivery providers.

## Core entities by domain

| Domain | Tables / records | Key relationships and constraints |
|---|---|---|
| Business | business, outlet, outlet_setting, business_setting | Business has 1..N outlets; outlet code unique within business; timezone/currency explicit. |
| Identity | user, customer, employee, role, permission, role_permission, user_role, outlet_membership, session, otp_challenge | Staff and customers are separated; grants scoped to outlet; revoke sessions; OTP challenge expires and is rate-limited. |
| Catalog | menu_category, menu_item, menu_variant, item_channel_price, addon_group, addon, menu_item_addon_group, menu_schedule, menu_media, allergen, item_allergen, kitchen_station, item_station | SKU unique within business; translations per locale; no silent public default for unknown Hindi names; prices effective-dated. |
| Dining | dining_floor, dining_section, dining_table, table_qr_token, reservation, table_session, table_assignment | Table token random/revocable; reservation conflict prevention with transaction/constraint strategy; QR scope never grants cross-table reads. |
| Ordering | order, order_item, order_item_modifier, order_status_event, order_source_event, order_address_snapshot, order_tax_line, order_charge_line | External source + external ID unique; order lines preserve name/SKU/variant/price/tax snapshots; sequence/version guards concurrent edits. |
| Payments | payment, payment_attempt, payment_webhook_event, refund, settlement, idempotency_record | Gateway event and transaction IDs unique; store verified raw-event hash/limited payload as policy allows; never store card data. |
| POS | bill, bill_order_link, bill_line, bill_tender, invoice_sequence, cash_register, cash_shift, cash_movement, discount_approval, price_override_approval, print_job | Invoice sequence safe per outlet/terminal/financial period; reprint audited; split-tender sum reconciles to bill. |
| Kitchen | kitchen_ticket, kitchen_ticket_item, kitchen_status_event, kitchen_station_assignment, packing_check | Ticket captures changed item deltas; cancellation ticket references original; station and prep event timestamps retained. |
| Inventory | inventory_item, unit, unit_conversion, stock_location, inventory_batch, stock_movement, stock_count, stock_count_line, recipe, recipe_version, recipe_ingredient, wastage_record | Ledger movement append-only; signed quantities, source reference, outlet/location; recipe version snapshot on consumption. |
| Procurement | supplier, purchase_order, purchase_order_line, goods_receipt, goods_receipt_line, supplier_invoice, supplier_payment, supplier_return | Receipt drives stock ledger; invoice and payment remain distinct; external document refs searchable. |
| Delivery | delivery_zone, delivery_rule, delivery_assignment, delivery_event, delivery_cash_reconciliation | Assignment history; COD due/collected/reconciled amounts auditable. |
| Finance | account, financial_entry, financial_entry_line, expense, expense_attachment, tax_configuration, accounting_period, cash_bank_reconciliation | Balanced entries where double-entry is adopted; closed periods require controlled adjustment, never overwrite. |
| CRM | customer_address, customer_consent, loyalty_account, loyalty_transaction, coupon, coupon_rule, coupon_redemption, feedback | Loyalty is ledgered; redemption unique per eligible order/customer; consent purpose and timestamp stored. |
| Staff | attendance, shift, leave_request, payroll_record, payroll_line | Restricted payroll access; corrections recorded as new events/adjustments. |
| Content | content_page, homepage_slide, announcement, gallery_asset, media_asset, seo_record, policy_document | Publication status, locale, revision and author tracked; media access controlled. |
| Platform | notification, notification_attempt, integration_connection, integration_event, external_order, outbox_event, audit_log, system_setting, migration_batch | External event IDs deduped; outbox leases/retries; logs mask sensitive data. |

## Relationship sketch

```mermaid
erDiagram
  BUSINESS ||--|{ OUTLET : owns
  OUTLET ||--o{ EMPLOYEE : employs
  USER ||--o{ OUTLET_MEMBERSHIP : assigned
  ROLE ||--o{ USER_ROLE : grants
  MENU_CATEGORY ||--o{ MENU_ITEM : groups
  MENU_ITEM ||--|{ MENU_VARIANT : offers
  OUTLET ||--o{ ORDER : receives
  ORDER ||--|{ ORDER_ITEM : contains
  ORDER_ITEM ||--o{ ORDER_ITEM_MODIFIER : includes
  ORDER ||--o{ PAYMENT : collects
  PAYMENT ||--o{ REFUND : reverses
  ORDER ||--o{ KITCHEN_TICKET : routes
  KITCHEN_TICKET ||--|{ KITCHEN_TICKET_ITEM : contains
  INVENTORY_ITEM ||--o{ STOCK_MOVEMENT : tracks
  RECIPE ||--|{ RECIPE_INGREDIENT : consumes
  MENU_ITEM ||--o{ RECIPE : uses
  SUPPLIER ||--o{ PURCHASE_ORDER : receives
  OUTLET ||--o{ DINING_TABLE : configures
  DINING_TABLE ||--o{ RESERVATION : reserves
```

## Important constraints

- Catalog SKU and active outlet/channel price uniqueness must be explicit.
- Order source/idempotency key and payment-provider event ID must be unique.
- An accepted order stores immutable unit price, modifiers, tax, discounts, fees, item label and recipe version snapshots.
- A refund cannot exceed captured/settled refundable amount after prior refunds; serialize concurrent refund decisions.
- Stock balances must reconcile to append-only signed movements. The local implementation maintains the balance and movement in the same transaction; count adjustments require a reason, while approval thresholds and stock locations remain future work.
- Table/reservation conflict checks must be transactional and account for duration/turnover policy.
- Invoice issuance is atomic and never reuses finalized numbers. Multi-terminal offline numbering is unresolved pending operational topology.
- Audit records include actor, outlet, action, resource, timestamp, correlation, before/after fields subject to masking and retention policy.

## Migration and retention

Use additive, reversible migrations where safe. For large table changes use expand-migrate-contract. Do not run destructive migration or data cutover without an approved backup, reconciliation and rollback plan. Document retention/deletion behavior for customer PII, payment references, invoices, payroll and audit records after local legal/accounting review.

## Initial menu staging

The JSON file is an import staging artifact only. Imported rows require client verification of spelling, Hindi names, price portions, tax, allergens, add-ons, preparation time, channel prices and availability before publication. Do not treat missing values as zero or silently infer a variant label.
