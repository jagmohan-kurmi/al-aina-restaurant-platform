# Architecture

## Target shape

Use a modular monolith with domain boundaries, transactional PostgreSQL persistence and versioned REST APIs. Keep customer web and staff web experiences separately deployable if operational needs justify it, but share API contracts, validation schemas and UI primitives. Avoid independent microservices until a measured reliability or scaling need exists.

```mermaid
flowchart LR
  Customer[Customer browser / PWA]
  Staff[Owner, POS, waiter, kitchen, delivery browsers]
  Mobile[Android customer app source]
  Web[Public web app]
  Ops[Operations web app]
  API[Versioned REST API + WebSocket events]
  Domains[Modular monolith domains]
  DB[(PostgreSQL)]
  Queue[Redis job queue + transactional outbox]
  Media[(S3-compatible media storage)]
  Bridge[Authorized local print bridge]
  Ext[Payment, SMS, messaging, maps, aggregators]

  Customer --> Web
  Staff --> Ops
  Mobile --> API
  Web --> API
  Ops --> API
  API --> Domains
  Domains --> DB
  Domains --> Queue
  Domains --> Media
  Queue --> Ext
  Domains --> Bridge
  Domains --> Ext
```

## Applications and boundaries

- Public web: SSR catalog and editorial pages, installable PWA shell, account/cart and calls to API. Public routes never expose admin data.
- Operations web: authenticated owner/admin, POS, order, table, kitchen, inventory, delivery, finance, staff, marketing and reporting workspaces. Route visibility is convenience only; API authorization remains authoritative.
- API: /api/v1, OpenAPI, request validation, authorization, server pricing, idempotency, audit events, stable pagination and WebSocket updates scoped by outlet/role.
- Domains: identity/access; outlets/settings; catalog/pricing; customers; reservations; orders; payments/refunds; POS/billing; tables; kitchen; inventory/recipes; procurement; delivery; CRM/loyalty/promotions; staff; accounting; analytics/reports; content/media; notifications; integrations/audit.
- PostgreSQL: authoritative transactional store; all business timestamps UTC with outlet-local reporting in Asia/Kolkata. Store outlet timezone explicitly if locations later differ.
- Background processing: Redis/BullMQ is proposed. Use a transactional outbox in PostgreSQL to avoid lost side effects. Queue consumers must be idempotent and record attempts/results.
- Print bridge: separately authorized local service for supported ESC/POS printers, with signed/limited API, outlet/device pairing, logs and no claim of browser-only silent printing.
- Integrations: adapters behind domain contracts; feature flags and explicit credentials. Keep payment, aggregator, notification and maps credentials server-side.

## Domain events and consistency

Use database transactions for order acceptance, immutable item snapshots, payment record updates and stock ledger writes where they are part of one business operation. Emit outbox records in the same transaction for notifications, KOT dispatch and integration sync. Deliver at least once and deduplicate by stable event/idempotency key. Reports query reconciled source data or versioned aggregates whose calculation and refresh time are visible.

Ordering and payment use separate state machines. A payment webhook's verified event is authoritative for gateway settlement state, subject to reconciliation. Kitchen status must not imply payment status. Inventory consumption follows documented business event policy (e.g. accepted/prepared/served) and reversal/waste policy, not an untracked quantity edit.

## Identity, authorization and outlet context

One business account may own multiple outlets. Users, employees, roles, outlet assignments and grants are distinct records. Every staff request resolves active user + outlet membership + permission. Customer identity is separate from staff identity. Use server-side sessions or short-lived token strategy appropriate to the web/mobile clients; support revocation, OTP throttling and owner/admin MFA. Never use a client-provided outlet ID as authority.

## API conventions

- Prefix: /api/v1. JSON over HTTPS. OpenAPI is the contract source.
- Use opaque IDs, server pagination, UTC ISO timestamps and explicit money currency/minor units.
- Validate bodies and query parameters. Return stable error codes and correlation IDs without leaking secrets.
- Require Idempotency-Key for order/payment/refund/import mutations where retries can duplicate effects.
- Use optimistic version checks for concurrent edits to orders, bills, stock counts and settings.
- WebSocket events are hints; clients refetch authoritative state and are scoped by outlet and permission.

## Security and operations

Separate development, staging and production secrets/data. Hash staff passwords with a maintained password-hashing algorithm and parameters; keep customer OTP and staff session policies distinct. Add rate limits and expiry for OTP and login, optional owner/admin MFA, secure cookie/session settings, session revocation and deactivation. Enforce role, outlet membership, ownership and sensitive field access in each protected server handler. Enforce TLS, restrictive security headers/CORS, CSRF protection for cookie-authenticated mutations, input validation, upload type/size limits and environment-only secrets. Use append-only audit events for privileged and financial actions, mask sensitive data in logs, restrict database network access and encrypt backups. Rehearse restoration before production.

## Architecture decisions and open checks

1. Modular monolith is accepted because the brief requests clear boundaries and low deployment complexity.
2. PostgreSQL is the source of truth; no direct writes from client apps.
3. PWA is Phase 1; native clients are later API clients.
4. Price snapshots, audit trails, ledger entries, outbox and idempotency are required invariants.
5. Validate current stable framework/ORM versions, support windows and security advisories before dependency pinning.
6. Choose offline multi-terminal architecture only after terminal count, network topology, printer hardware and safe conflict resolution are understood.
