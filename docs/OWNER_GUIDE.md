# Owner guide — local release

## First launch

From the project folder in PowerShell:

```powershell
npm install
npm start
```

Open `http://127.0.0.1:4173/ops` and create the first owner account. Use a unique username and a private password of at least 12 characters. The app creates its local PostgreSQL-compatible database in `var/pglite/` and seeds the menu as unpublished drafts.

Demo content mode is enabled unless `DEMO_CONTENT_MODE=false` is explicitly set. It shows clearly labelled sample dish names/prices and sample page copy in the web and Android customer apps. Public quotes, online orders and reservation submissions are blocked. Keep it enabled for demo deployments. Do not turn it off until the owner has replaced and approved menu/page copy, images, tax and service settings, then restart the server with `DEMO_CONTENT_MODE=false`.

## Prepare the menu

In **Menu review**, compare every English category/item name and every price with the original printed menu. Enter only confirmed Hindi names. Confirm each size/portion label before enabling a variant; the test Hindi labels and test tax values in the automated suite are not live settings. Resolve the specifically flagged egg dish only after the printed dish name has been confirmed.

For each category, verify the source heading and Hindi name before publishing. For each item, verify its source, set the correct dietary classification and kitchen station, assign bilingual variant labels, then publish and mark available. Unpublished rows never appear on the customer site or POS.

## Publish website information pages

Open **Website pages** to edit the story, offers, gallery, catering, contact, FAQ and policy pages. New pages are private drafts. Managers can edit drafts; only the owner or administrator can confirm review and publish. Saving a currently published page as a draft removes it from the public site. Public text is plain text and images require descriptive alt text plus rights confirmation. Place local, approved photos under `apps/web/public/assets/gallery/` and reference them as `/assets/gallery/filename.jpg`; remote images must use HTTPS. The editor does not upload media, redeem discounts or collect catering leads. Enter only confirmed business details, and have privacy, terms, refund and delivery wording checked by the restaurant before publishing. No sample restaurant history, policy text or photos are prefilled.

## Configure checkout

In **Outlet settings**, enter real contact details only after confirming them. Confirm the restaurant's tax treatment and whether one rate applies to every published item with its accountant. If a packaging fee is used, confirm its tax treatment too. For delivery, first use **Delivery** to enter the approved six-digit postal codes, fee, minimum basket and customer-facing estimate. Zone codes may not overlap. Then confirm delivery-fee tax treatment with the accountant in **Outlet settings** and enable Home delivery. The site will accept only addresses within those zones; no distance calculation or time-slot capacity is configured. Delivery orders are cash-on-delivery only.

For delivery dispatch, create a **Delivery Driver** account in **Staff access**, accept the pending web order from the order desk, and wait for its kitchen ticket to reach Ready. In **Delivery**, assign the job to an active driver. The driver signs into the same operations page, sees only that account's assigned delivery jobs, marks pickup, then enters the exact cash collected to complete delivery. The system records COD and completes the order atomically; driver cash is outside the counter register shift. A manager can cancel an accepted delivery only before kitchen preparation starts; the associated unstarted KOT is cancelled too. Counter cash shifts are described below. There is no payment gateway, customer fiscal invoice or refund workflow. Purchase orders and goods receipts update stock but do not create accounting entries. Leave delivery closed until actual zones, fees and accountant-approved tax treatment are entered.

## Expenses and reports

Use **Expenses** to append a dated expense with category, description, amount, payment method and optional receipt reference. Entries are immutable and idempotent; verify them before saving. Use **Sales reports** for a selected business-date range. It separates recorded collections and expenses and shows their difference as collections less expenses; this is not accounting profit or a balance sheet. The reports use recorded transactions and do not include exports, invoices, unpaid supplier balances or a double-entry ledger.

## Staff and daily service

Use **Staff access** to create an account for each person and assign the least access they need. Give temporary passwords privately. Deactivate accounts immediately when access ends; deactivation revokes their sessions.

The order desk shows pending website orders. Accepting sends the order to the kitchen. Reject only with a recorded reason. The kitchen moves each item from New to Cooking to Ready. Staff can record the full cash payment; an order completes only after it is Ready and Paid.

Cashiers must open **Register shift** before creating POS bills. Enter the opening float, record any paid-in/paid-out movement with its reason, and close the shift by entering the counted drawer amount. POS cash payments are assigned to the active shift. The system blocks closing while a linked POS order is unpaid and saves the expected amount and counted variance. Managers can review recent shifts and close an ended shift. This counter drawer record does not include driver COD or act as a bank reconciliation.

## Table service

Open **Tables & waiter** to add dining areas and tables. Waiters open a table with the seated guest count, then add menu options and send each round to the kitchen. Table capacity and active-session uniqueness are enforced by the server. Orders must be paid and completed (or unpaid and cancelled) before a session can close. Configure a waiter account in **Staff access** before assigning service.

## Inventory and recipes

Open **Inventory & recipes** to add raw materials using a consistent base unit: grams, millilitres or whole each-counts. Add a supplier, submit a purchase order with one or more items and expected quantities, then use **Record goods received** for each delivery. You can receive less than ordered across multiple deliveries; the order stays partially received until every line is fulfilled. The system prevents receiving more than the outstanding quantity and updates stock in the same transaction. Cancel an unreceived balance if the supplier cannot fulfill it; quantities already received stay in stock history. For stock bought without a PO, use **Receive items**. Receipt requests are idempotent, so retrying the same request does not add stock twice. Use **Match invoice to goods** to record a supplier invoice against its receipt(s), then record partial or full payments from the verified restaurant payment record. The system prevents duplicate invoice numbers per supplier and payments above the outstanding balance. These manual entries do not verify bank settlement or create accounting journal entries. Use stock count/waste actions to keep records aligned with physical stock. Configure quantities per active menu variant. When kitchen staff moves an item from New to Cooking, each configured recipe is deducted once in the same database transaction. Insufficient stock leaves that kitchen item New. Menu options without a configured recipe remain cookable but do not automatically consume stock; the AP module does not provide invoice line-level or tax reconciliation.

## Reservation requests

Customers can send a preferred date, time and party size from the public site. Requests remain **Requested** until a manager assigns a suitable table and stay duration and confirms them. The server checks table capacity and overlapping confirmed reservations. A manager can decline with a reason. When guests arrive, use **Seat guests** to open the linked table session; closing that session completes the reservation. The site does not display business hours or promise instant availability, and it does not send SMS/email confirmations.

For POS, select verified items and the order type, then create the order. The POS flow records full cash payment after saving. If cash recording fails, the interface reports that the order exists but remains unpaid; record payment from the order card only after receiving the cash.

## Data and service limits

Local data persists under `var/pglite/`. Stop the service with Ctrl+C before making a manual copy. There is no automated backup/restore job. See `BACKUP_RESTORE.md` before relying on this data for live service.

Keep the service bound to localhost for development. Do not expose this local release as a public production site. It has not had production PostgreSQL, security, backup restoration, printer, payment, browser-device or restaurant UAT sign-off. See `PROGRESS.md` for the remaining modules and gates.
