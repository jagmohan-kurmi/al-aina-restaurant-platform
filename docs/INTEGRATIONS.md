# Integration feasibility and dependencies

No provider credentials, merchant approvals, contracts, account IDs, hardware details or test environments were included. The table records planned feasibility gates, not completed connections.

| Integration | Intended use | Readiness | Required confirmation / gate |
|---|---|---|---|
| Razorpay or approved gateway | Online payments, webhooks, refunds, settlement | Requires external configuration | Merchant account, enabled methods, keys/webhook secret, settlement access, test credentials, refund policy and production approval. Verify current API contract before implementation. |
| UPI/card | Online and POS tender | Requires gateway or POS/acquirer capability | Provider, terminal/device model, settlement and reconciliation process. Never collect raw card data. |
| Zomato | Menu/order import, status sync, settlements if partner API permits | Blocked on authorized access | Restaurant partner account, written/API access, supported functions, sandbox, data export format and commercial terms. Do not scrape or claim integration. |
| Swiggy | Menu/order import, status sync, settlements if partner API permits | Blocked on authorized access | Same partner/API/access evidence as above. |
| Petpooja | Parallel operation and migration | Requires export/access discovery | Current account access, export types, schema/field mapping, date range, order/customer/inventory scope, tax settings and cutover window. No direct replacement until reconciled. |
| WhatsApp Business Cloud API | Order/reservation notifications and enquiries | Requires business verification/configuration | Business account/number, templates, opt-in, API permissions, webhook endpoint and cost limits. |
| SMS | OTP/order alerts | Requires provider decision | DLT and sender/template requirements for India, approved provider, credentials and delivery reports. |
| Email | Receipts and notifications | Requires provider/domain | Verified sending domain, sender policy, templates and bounce handling. |
| Browser push | Staff alerts / opted-in customer alerts | Requires browser/PWA setup | HTTPS, service worker, consent, subscription lifecycle and notification policy. |
| Google Maps or approved alternative | Directions, pin selection, distance/serviceability | Requires key and billing/privacy review | Business location, allowed API services, key restrictions, budgets, privacy/consent and delivery-zone rule. |
| S3-compatible object storage | Menu/gallery/docs/attachments | Requires infrastructure | Provider, buckets, region, retention, encryption, upload limits and signed access. |
| Thermal printer / ESC-POS | POS receipts, KOT | Requires physical hardware test | Printer models, 58/80mm support, OS/network, terminal topology, drawer/cutter, paper layout and local bridge approval. Browser print alone is not silent printing. |
| Analytics, GTM, Search Console, Meta Pixel | Consent-aware measurement | Requires IDs and policy | Actual property/pixel IDs, consent preference, event plan, privacy notice and test environment. No fabricated events or tracking IDs. |

## Integration safety pattern

Each adapter must have a named owner, credential rotation plan, test and production configuration separation, retry/backoff, dead-letter review, idempotency key, payload masking, audit log, monitoring and manual recovery. External event acceptance is not external settlement confirmation. Reconcile imported orders and payouts against source reports before marking complete.

## Petpooja parallel-run plan

1. Inventory current modules, settings, outlets, tax, menu, KOT, printer, payment and aggregator flows.
2. Obtain authorized export and map records into staging with original IDs/source hashes.
3. Reconcile row counts and sample amounts with Petpooja reports; obtain client sign-off on data mapping.
4. Run in parallel without changing live POS/payment routing; compare daily orders, taxes, tenders, voids, stock and settlement reports.
5. Schedule cutover only after UAT, backup/restore, printer, outage and rollback rehearsals. Keep Petpooja available for an agreed fallback period.

No integration or migration is ready for production at this stage.
