# Al Aina Restaurant & Fastfood platform

This workspace contains a working local restaurant ordering and operations system, plus the wider requirements and rollout plans for the full platform. It is a new project artifact; there was no existing application repository in the workspace.

## What works in this release

- Public bilingual menu site with search, basket, server quote, pickup/dine-in/delivery order submission, private order tracking, one-time private feedback after paid completion, and eligible pending-order cancellation.
- Staff owner setup, sign-in/out, role-based access, staff account creation/deactivation and activity log.
- Menu review and publication gates for source verification, bilingual category/item/variant names, dietary class, kitchen station, resolved source questions and approved tax settings.
- Order desk with website and counter orders, cashier POS, kitchen tickets, preparation/ready transitions, full cash payment recording and order completion. Cashiers must open a shift before POS billing; cash-in/out, payment totals, unpaid-order close gates and counted variance are recorded.
- Manager-authorized partial/full cash refunds for captured counter orders. Refunds require an open, sufficiently funded drawer, are capped by remaining recorded payment, and write an idempotent refund, drawer movement and audit entry together. Delivery-driver COD refunds wait for cash handoff reconciliation.
- Private receipt previews and audit-logged 58 mm/80 mm browser print requests for owner/admin/manager/cashier. Browser dialog only; receipts are not GST tax invoices, and physical printer output has not been verified.
- Table floor setup, waiter assignment, capacity-checked table sessions, waiter KOT orders, order settlement and session close.
- Public table reservation requests, staff confirmation/decline, capacity and overlap checks, seating linked to a table session and automatic completion when that session closes.
- Manager-configured delivery postal zones, fees/minimums, delivery checkout, kitchen-ready dispatch, driver assignment, pickup/failure/delivery steps and exact-amount COD recording.
- Ingredient stock, suppliers, idempotent purchase orders, partial goods receipts, receipt-matched supplier invoices, manually recorded partial vendor payments, stock counts, wastage and per-menu-option recipes. Goods receipts update purchase-order balances and stock movements in one transaction; configured recipe stock is deducted when kitchen work starts.
- Transaction-based reports for gross payment captures, recorded cash refunds, net collections, order type/source, daily order activity and paid menu items, using Asia/Kolkata business dates. Reports include a date-filtered refund register and formula-safe refund CSV export.
- Append-only, idempotent expense records with payment method/reference, audit history and date-filtered totals.
- Owner/admin-published editorial content for 10 public routes (story, offers information, gallery, catering information, contact, policies and FAQ). The CMS supports private drafts, version-conflict protection, owner review, image-rights confirmation and audit history. It does not yet accept image uploads, apply coupons or collect catering leads.
- Installable public-site PWA shell; only the public page and static assets are cached. API calls and checkout still require a connection.
- Android customer app source in `apps/mobile/android-customer`: bilingual menu browsing, secure basket/order-token storage, server-priced pickup/dine-in/delivery checkout, private tracking/cancellation, eligible feedback and reservation requests. A debug APK builds and its signature has been verified; no Android emulator or physical device was connected for an install/visual run. It is a guest app and does not add accounts, OTP, online payments or push notifications.
- PostgreSQL-compatible schema, migration and persistence. Local development uses embedded PGlite. A PostgreSQL server can be used with `DATABASE_URL`.
- Automated HTTP integration coverage includes feedback token/eligibility/retry handling, partial/full cash refund limits and drawer reconciliation, gross/refund/net report checks, report CSV exports, table/waiter and reservation service, cashier cash-shift reconciliation, procurement and inventory/recipe handling, and website-to-driver COD lifecycle.

The imported catalog is deliberately still unpublished. The original menu images and logo were not attached, so all 37 English menu entries and rupee amounts must be checked against the printed source. Hindi names and the labels for multi-price options are not supplied. Unknown portions, the flagged egg item, tax treatment and menu classifications stay blocked from sale until staff verify them.

`DEMO_CONTENT_MODE` defaults to on. The public site and Android app then show clearly labelled invented sample dishes/prices and demo editorial copy, while public price quotes, online orders and reservation requests are blocked. Keep this setting on for demo deployments. Replace every sample with owner-approved content, approve the menu and policies, configure service/tax details, then explicitly set `DEMO_CONTENT_MODE=false` and restart to open the real ordering flow.

## Run locally

Requirements: Node.js 24.15 or later and npm.

```powershell
npm install
npm test
npm run menu:validate
npm start
```

Optional configuration: copy `.env.example` to `.env` before startup. See [environment configuration](docs/ENVIRONMENT.md) for PostgreSQL and secure proxy settings.

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/) for the public site or [http://127.0.0.1:4173/ops](http://127.0.0.1:4173/ops) for setup and staff operations. Create the first owner account locally, then verify and publish the source menu and configure accountant-approved tax/service settings before enabling checkout.

The local database persists under `var/pglite/`; `var/` is excluded from source control. Keep the service bound to localhost for local use. Local embedded PGlite is single-process development/UAT storage. For a multi-terminal deployment, configure `DATABASE_URL` to PostgreSQL and review `docs/DEPLOYMENT.md` before exposing the service.

## Release boundaries

This is a tested local operations foundation, not the complete commercial ecosystem in the brief. Ten CMS-backed public information routes are implemented, but each starts in draft and needs owner-approved copy. Offers pages do not redeem discounts; catering does not yet submit leads; customer accounts, policy approval, media uploads and full remaining brief routes are not implemented. No original logo or menu photographs were attached; the temporary monogram and menu remain unpublished until the original assets and values are reviewed. Reservations are staff-confirmed requests; there are no configured business hours, automated availability display or SMS/email confirmations. Purchase orders, partial goods receipts, receipt-level supplier invoice matching, manually recorded vendor payments and cashier cash shifts are implemented, but payment settlement is not externally verified and there is no double-entry accounting or stock valuation. Counter-cash refunds are implemented for completed/cancelled dine-in and pickup orders; gateway refunds and delivery COD refunds require settlement integrations and driver cash handoff reconciliation. Sales reports cover recorded payment captures, refunds and net collections alongside order activity; a basic expense ledger records costs, and date-filtered sales and expense CSV downloads are available. There is no full report catalogue or accounting export. Delivery supports only manually configured postal-code zones and driver COD; there is no map/distance serviceability, time-slot capacity, driver app or payment gateway. The Android guest app source is included; a locally debug-signed APK was built and signature-verified, but it has not been installed on a device here. The system also does not include loyalty, customer accounts, fiscal customer invoices, split tenders, direct thermal/KOT printer integration, aggregator/Petpooja connections, SMS/email notifications or offline sync. Pickup/dine-in are paid at the counter; delivery is paid in cash to the assigned driver. No production deployment or production/UAT sign-off has been completed. Delivery remains closed until real zones and accountant-approved delivery-tax treatment are configured by the owner.

## Project documents

- [Requirements](docs/PROJECT_REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Business rules](docs/BUSINESS_RULES.md)
- [API reference](docs/API_DOCUMENTATION.md)
- [Deployment guide](docs/DEPLOYMENT.md)
- [Environment configuration](docs/ENVIRONMENT.md)
- [Test plan and executed checks](docs/TESTING_PLAN.md)
- [Implementation tracker](docs/PROGRESS.md)
- [QA report](docs/QA_REPORT.md)
- [Client confirmations still needed](docs/CLIENT_CONFIRMATIONS.md)
- [Owner guide](docs/OWNER_GUIDE.md)
- [Staff guide](docs/STAFF_GUIDE.md)
- [Backup and restore notes](docs/BACKUP_RESTORE.md)
- [Printer setup status](docs/PRINTER_SETUP.md)
- [Integration setup status](docs/INTEGRATION_SETUP.md)
- [Petpooja migration plan](docs/PETPOOJA_MIGRATION.md)
