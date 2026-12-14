# Page-wise implementation plan and technical risks

## Public route plan

| Route/page | Purpose and primary acceptance |
|---|---|
| / | Approved identity, announcement, story, signature/menu entry points, service options, real location/hours only when supplied; keyboard and mobile checked. |
| /about | Approved story/heritage copy and real restaurant imagery; no invented history. |
| /menu | Search/filter verified categories/items, localized names, explicit variants and current channel pricing. |
| /menu/[slug] | Verified item details, images, allergens, variants, availability and structured metadata. |
| /signature | Owner-selected published items; no unsupported bestseller claims. |
| /offers | Active server-backed promotion terms and eligibility. |
| /order | Outlet/service selection and live catalog for valid service. |
| /cart | Persisted selections; server quote, quantity/modifier edits, fees and tax breakdown. |
| /checkout | Address/slot/payment validation, consent, server repricing, accessible errors. |
| /confirmation | Persisted order status; distinguish payment pending/failed/verified. |
| /track | Authenticated/unguessable order access and privacy-safe timeline. |
| /reservations | Serviceable dates/party sizes and honest confirmation policy. |
| /catering | Validated lead form connected to persistence, spam controls and owner workflow before publication. |
| /gallery | Approved media with consent/copyright and consistent crops. |
| /contact | Confirmed phone/address/maps/hours, click-to-call and directions. |
| /account | Phone OTP/session, logout/revocation and customer profile controls. |
| /account/orders | Own order history, invoices and reorder only for currently valid menu. |
| /account/favourites | Customer-owned preference data with availability feedback. |
| /account/addresses | Validated address/pin/landmark CRUD and privacy controls. |
| /account/rewards | Ledgered points/eligibility and expiry explained from real rules. |
| /privacy | Reviewed lawful and accurate privacy notice. |
| /terms | Reviewed business terms and actual service limits. |
| /refund-policy | Actual approved cancellation/refund policy and timelines. |
| /delivery-policy | Actual zone, fees, hours, ETA and failed delivery rules. |
| /faq | Owner-managed, current answers with no unsupported promises. |

## Operations routes and modules

| Route/module | Delivery sequence and release gate |
|---|---|
| /admin and /settings | Business/outlet, role, session, audit and configuration foundation. Access tests before sensitive modules. |
| /orders | Central queue, source filters, state timeline, idempotent actions, order update deltas and real-time refresh. |
| /pos | Catalog, bill lifecycle, multiple tenders, invoice sequence, shifts and approvals; actual printer test before rollout. |
| /tables, /waiter, /reservations/manage | Outlet/floor/table setup, assignment, QR access, conflict-safe booking and table session tests. |
| /kitchen | Station tickets, timers, delta/cancel KOT, sound/accessibility and kitchen display tests. |
| /delivery | Assignment, state events, access limitation, COD and route/zone configuration. |
| /inventory | Item/unit/location, movement ledger, count, recipe version and waste reconciliation. |
| /purchases, /suppliers | PO, receipt, invoice and payment matching; receipt updates stock exactly once. |
| /accounts | Expense, ledger, tax and close workflows; accountant review and source reconciliation. |
| /employees | Access, schedules/attendance/leave; payroll remains restricted and legally reviewed. |
| /customers, /marketing | Consent, profiles, coupon, loyalty and communication audit. |
| /reports | Defined calculation, source reconciliation, scoped exports, date/outlet filters. |
| /integrations | Provider configuration, webhook verification, retries, reconciliation and kill switch. |
| /owner | Summaries derived from source data with drill-down; no fabricated KPI tiles. |

## Recommended sequence and gates

0. Discovery: verify logo/menu/operations, capture policy and configuration, agree data migration scope.
1. Foundation: repository, supported dependency selection, database/migrations, identity, outlet, permission enforcement, audit and CI/build foundation.
2. Verified catalog + public content/CMS: import approved data and media, accessible SSR pages, SEO and CMS publish workflow.
3. Order/payment: server quote, order state machine, payment sandbox/webhooks, notification outbox, customer tracking and refund controls.
4. POS/table/waiter/KDS: busy-hour workflows, printing bridge, shift controls, KOT deltas and hardware acceptance.
5. Inventory/procurement: verified recipes, stock ledger, goods receipt, wastage and reconciliation.
6. Finance/CRM/staff/reporting: controlled ledgers, consent, loyalty, restricted HR and reconciled exports.
7. Delivery/third-party integrations and Petpooja parallel-run: only when authorized API/data access is available.
8. Production readiness: security, load/performance, offline architecture, printer/network, backup restore, staff training, UAT and controlled deployment.
9. Android customer app source is implemented against the current customer API and a debug APK was built and signature-verified. Device trials and a signed store release remain follow-up work; native staff/driver apps remain future work.

## Technical risk register

| Risk | Impact | Proposed control / decision gate |
|---|---|---|
| Missing original menu photos/logo and incomplete bilingual data | Wrong public menu, prices or brand representation | Keep draft unpublished; verify against source scans and client sign-off; do not infer Hindi or portion labels. |
| Payment/tax/refund rules unknown | Incorrect bills, compliance exposure or loss | Accountant/provider review, configurable tax, immutable snapshots, sandbox reconciliation and approval thresholds. |
| Aggregator/Petpooja API access unavailable or limited | Cannot replace current system or ingest orders | Obtain partner/export access first; build adapter only to documented authorized capability; parallel-run and maintain fallback. |
| Offline POS invoice and multi-terminal conflicts | Duplicate numbers/orders, loss of operational records | Decide topology after site survey; durable IDs, local server/bridge as required, tested replay, no false online-payment success. |
| Thermal printer/browser/OS incompatibility | Service delays and missing KOT/receipts | Collect actual models and network; authorized local bridge, physical 58/80mm trials and fallback procedure. |
| Incomplete recipes, units and opening stock | Incorrect stock/cost/waste reports | Validate recipes/yields and units; stage counts; ledger movements and variance approval; report unconfigured cost honestly. |
| Incorrect role scoping or customer data exposure | Unauthorized financial or personal data access | Deny by default, outlet/ownership policy on every API, negative security tests, audits, revocation. |
| Large multi-domain scope and operational change | Delayed delivery or staff adoption issues | Release a single coherent module at a time; parallel-run, train roles, collect UAT feedback, use cutover gates. |
| Incomplete public legal/business content | Misleading offers, policies, contact or hours | Content approval workflow; block publishing required fields until verified. |
| Busy-hour concurrency and network instability | Lost/duplicate updates and slow order handling | Transactional writes, optimistic versions, idempotency, load tests, queue monitoring and measured low-end device trials. |
| Sensitive data in backups/logs/exports | Privacy/security impact | Minimize and mask, encrypted backups, access logs, retention policy, restore drills and restricted exports. |
| Unpinned or unsupported dependencies | Vulnerability or build instability | Verify current stable release/support at implementation start, pin lockfile, automated advisory/build checks. |

## Definition of done for a module

Requirements and data owner approved; server-side logic and persistence exist; permission matrix is enforced; errors/loading/empty states are usable; audit and idempotency are present where required; automated/documented tests cover positive and negative paths; metrics/logging and recovery path exist; documentation and tracker updated. Production verification additionally requires deployment, target hardware/environment evidence, backup/restore, security review and user acceptance.
