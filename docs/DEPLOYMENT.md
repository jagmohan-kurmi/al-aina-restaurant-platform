# Deployment plan

The local application is runnable. No production environment has been deployed or approved. The production topology below remains a target plan.

## Local development / UAT

- Requirements: Node.js 24.15+ and npm. Run `npm install`, `npm test`, `npm run menu:validate`, then `npm start` from the project root.
- Open `http://127.0.0.1:4173/ops` for first-owner setup and staff operations; the public site is at `/`.
- Public demo content is on by default (`DEMO_CONTENT_MODE=true`, also shown in `.env.example`). It displays conspicuously labelled sample pages and a read-only sample menu; quote, web-order and reservation submissions return 503. Keep it on for a preview deployment. Turn it off only after replacing the samples, publishing owner-approved pages and menu data, and verifying taxes/service settings: set `DEMO_CONTENT_MODE=false` and restart the service.
- Without `DATABASE_URL`, the app persists its PostgreSQL-compatible development database under `var/pglite/`. This mode is single-process and for local development/UAT only. Do not run multiple service processes against it.
- For a PostgreSQL server, set `DATABASE_URL` and start the same app. Set `PG_SSL=true` when the PostgreSQL endpoint requires TLS. Set `NODE_ENV=production` to make startup reject embedded PGlite. Keep secrets out of source control.
- Binding beyond loopback requires `COOKIE_SECURE=true` and HTTPS terminated by a trusted reverse proxy. Review the first-owner setup route and rate limits at the edge before public exposure.
- Take a backup before replacing or moving the local `var/pglite/` data. No automated backup or restore job is included.

This local system has not been tested on restaurant devices, printer hardware, production PostgreSQL, a public reverse proxy or a payment provider. Do not treat a successful local test as production verification.

## Proposed topology

- Linux VPS or equivalent managed host, subject to measurable availability, backup and support requirements.
- Dockerized web app, operations app and modular API; PostgreSQL database; Redis worker queue; Nginx or managed TLS reverse proxy; S3-compatible object storage for media/backups.
- Separate development, staging and production environments with independent credentials, data and payment modes.
- Monitoring/log aggregation, uptime checks, error reporting, database/queue health and alert ownership.
- Local authorized print bridge on restaurant network for printers/drawer where needed; do not expose it publicly.

## Deployment requirements

- Pin validated supported dependency versions and build immutable artifacts.
- Store secrets in environment/secret manager, never source control; rotate and restrict them.
- TLS, secure headers, restricted CORS, rate limits, health/readiness checks and database network restrictions.
- Apply reviewed additive migrations with backups and rollback/forward-fix plan.
- Background worker retries are bounded, idempotent and inspectable; dead-letter alarms route to an owner.
- PII/payment references, audit, logs and backups follow reviewed retention and access policy.

## Backup and restoration

Define RPO/RTO with client. Back up PostgreSQL and media with encryption, separate credentials and off-host retention. Verify backup integrity on schedule and rehearse isolated restoration before production and before cutover. Record restore timestamp, expected missing events, reconciliation steps and approver. A backup job is not verified until restoration succeeds.

## Offline POS and printing prerequisites

Confirm number of outlets, terminals, local LAN reliability, device OS, printers and drawer models, internet failure profile, local-server availability, and invoice/legal numbering constraints. Choose single-terminal local queue, dedicated local service or local restaurant server based on evidence. Test duplicate replay, clock skew, data recovery and competing offline orders. Print bridge pairing should use per-device credentials, restricted network access, health checks and revocation.

## Cutover checklist

1. Complete client data confirmation and migration reconciliation.
2. Sign off UAT for roles, order flows, cash, tax, stock, reports and outage behavior.
3. Verify gateway sandbox/production webhooks, integrations and printer hardware.
4. Run backup restoration and rollback rehearsal.
5. Train staff and record support contacts/escalation ownership.
6. Define cutover window, source-of-truth system and stop/rollback criteria.
7. Reconcile first live business day with owner/accountant before extending rollout.
