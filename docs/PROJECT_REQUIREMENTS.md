# Project requirements

## Business understanding

Al Aina Restaurant & Fastfood is described by the client as a single restaurant business serving Mughlai and Indian non-vegetarian food, biryani, tandoori dishes and fast food, with dine-in, takeaway and home delivery. The brief names current operations on Zomato, Swiggy and Petpooja. The platform should first run alongside the existing operations for validation, then support a controlled transition if client acceptance and integration access allow. It must support multiple outlets belonging to this same business without introducing independent SaaS tenants.

The target is an integrated customer ordering and restaurant operations platform: public site, direct orders, POS, centralized order handling, kitchen, tables, inventory, procurement, delivery, customer and loyalty management, staff, accounting, reporting, marketing, content administration and future mobile clients. Reliable busy-hour operation, traceable financial changes, correct menu/pricing data, and clear staff workflows are core requirements.

## Product outcomes

1. Give customers a fast, accessible, premium way to discover verified menu items and place trackable orders.
2. Give staff one source of truth for orders from supported channels, with order, payment, kitchen and fulfillment lifecycles recorded separately.
3. Give managers safe controls for menu, prices, availability, tables, staff, inventory, purchasing and business reporting.
4. Reconcile operational events and financial reports to immutable source transactions.
5. Enable staged validation alongside Petpooja and existing aggregators before any cutover.
6. Keep shared APIs and business rules suitable for later Android and iOS clients.

## Users and scope

Customer-facing users: guests, registered customers and reservation/catering leads.

Restaurant users: owner, administrator, manager, cashier, waiter, kitchen manager, chef, packing staff, store manager, accountant, delivery partner and marketing manager. Permissions must be granted per outlet and action, with sensitive approvals and changes audited.

Phase 1 is a responsive web platform and installable PWA. Native customer, delivery, waiter and owner apps are future clients of the same API. SaaS signup, independent tenant billing and unrelated restaurant features are out of scope.

## Functional requirements

### Public website and CMS

- Publish distinct home, story, menu, dish, offers, ordering, cart, checkout, confirmation, tracking, reservation, catering, gallery, contact, account, policy and FAQ pages.
- Allow authorized staff to edit approved homepage sections, menu, media, offers, hours, temporary closures, contact/location, delivery settings, SEO, FAQs and policy content.
- Provide semantic navigation, responsive layouts, reduced-motion behavior, accessible focus, SEO metadata, sitemap, robots rules, structured data and consent-aware analytics hooks.
- Publish customer-facing claims only from verified business content. Reviews, awards, certification, statistics, imagery, business hours, location and contact details must not be invented.

### Menu and catalog

- Support category and dish names in English and Hindi, descriptions, media, variants, piece counts, dietary flags, spice choices, allergens, add-ons, channel pricing, tax, prep time, packaging, station, recipe, availability schedule, display order and SEO data.
- Keep the source menu values and an approval history. Use separate price and availability records by outlet/channel where required.
- The 37 rows in data/menu-reference.json are preliminary transcription from the brief, not verified source-of-truth catalog records. Two prices are unlabeled. Do not call them Half/Full without client confirmation. The second Egg item is unidentified. Hindi names and all images are missing from the provided source.

### Orders, payments and customer accounts

- Support web, POS, waiter, QR, telephone, walk-in, takeaway, dine-in and, only after authorization, external aggregator orders.
- Support guest browse, phone OTP, customer profiles, address and landmark, pin/drop location, delivery validation, scheduled slots, coupon checks, order notes, contactless preference, estimated prep time, transparent charges, confirmation, tracking, invoice, feedback and reorder.
- Calculate prices, tax, discounts and fees on the server and preserve immutable order-line snapshots.
- Make creation, payment webhooks, refunds and external imports idempotent. Verify gateway signatures server-side. Never treat a client success screen as payment proof or store raw card data.
- Track order, payment, kitchen, delivery and refund lifecycles independently. Adapt transitions to dine-in, pickup and delivery order types.

### Restaurant operations

- POS: touch-friendly fast search, SKU/category browse, variants, modifiers, open bills, hold/resume, order/table operations, split/merge/transfer, controlled discounts/complimentary items/price overrides, mixed and partial tenders, invoice, reprint audit, tax settings, shift reconciliation and configured thermal printing.
- Floor and reservations: configurable floors/sections/tables, capacities, assignments, QR tokens that are revocable, reservations, occupancy time, table transfer/merge, running bills and cleaning status. Protect table-scoped data.
- Kitchen: configurable stations, station-routed KOT, display/print modes, timers, changed-item-only tickets, cancellation tickets, priorities, readiness, packing, staff assignment and delay reporting.
- Inventory and procurement: units/conversions, recipes, batch/expiry tracking as applicable, ledgered receipts/consumption/waste/transfers/counts, suppliers, purchase orders, goods receipts, invoices, returns, balances and approvals.
- Delivery: serviceability zones, fee/minimum rules, assignment, proof/status, COD reconciliation, cash collected and payout ledgers. Keep third-party marketplace delivery reconciliation distinct.
- Finance and people: expenses and attachments, accounting mappings, cash/bank/UPI entries, salary/attendance/leave records with restricted access, and period close controls.
- CRM and marketing: consent-aware customer data, segments, coupons, loyalty ledger, feedback and delivery-channel reporting. Never infer or publish unsupported customer reviews.

### Reporting and integrations

- Provide sales, item/category/variant/source/hour, close, cash, tax, discount, refund, void/cancel, cashier/waiter/kitchen/table/delivery, purchase/stock/cost/waste/supplier, retention/coupon, aggregator reconciliation and profitability reports.
- Define each calculation and reconcile reports to source transactions. Support authorized CSV/PDF/XLSX export with access logs.
- Queue notifications with retries and delivery logs so failures cannot corrupt orders.
- Add Zomato, Swiggy, Razorpay, maps, SMS/email/WhatsApp, analytics, printing and Petpooja data pathways only after access, approval, API capability, commercial terms and test environment are confirmed.

## Quality and operational requirements

- Responsive at 320–1920px; usable on low-end Android, tablets, POS touchscreens, desktop and kitchen displays.
- Performance targets from the brief: LCP <2.5s, CLS <0.1, INP <200ms, measured on representative routes and devices.
- WCAG-informed keyboard, focus, contrast, labels and status cues. Use visible text with color status.
- Secure authentication with password hashing for password-based staff accounts, OTP rate limits, optional owner/admin MFA, secure session lifecycle/revocation and account deactivation. Enforce role/outlet/record authorization on every protected server endpoint; route hiding is not access control. Add input validation, secure cookies, restricted CORS, CSRF protection for cookie-authenticated mutations, security headers, file type/size checks, environment-only secrets, audit logging, sensitive-field masking, database network/access limits, encrypted backups and restoration drills.
- Offline POS must mark capabilities honestly; queue only safe actions, never mark offline online-payment success, use idempotent reconciliation and define multi-terminal numbering before deployment.
- Test financial, operational, concurrency, access control, responsiveness, printing, restoration and integration paths before marking any module tested. Production verification requires actual target-environment evidence.

## Acceptance principles

- No fabricated menu facts or public business details.
- No public ordering or payment flow until server-side pricing, persistence, authorization, error handling and operational handoff work end to end.
- No dead controls, fake success, fake statistics or fake external integrations.
- An external channel is not described as integrated until contract/API access and duplicate-safe real transactions have been verified.
- Each module has a documented owner, dependencies, acceptance criteria, tests and tracker status.

## Source and assumptions

Source: the user-provided project brief. The brief itself includes a menu transcription and proposed stack. Original menu image files and logo art were not included in the attachment directory. Proposed technical choices remain subject to package/version validation during implementation. All restaurant-specific operational values remain unknown until client confirmation.
