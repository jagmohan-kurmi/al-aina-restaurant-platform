# Petpooja migration plan

No Petpooja account was accessed and no data was imported. Do not switch off the existing system based on this local build.

## Required source data

Request an owner-authorized, read-only export or documented partner API access for the agreed history window. Capture sample schemas for menu, categories, variants, taxes, orders, order lines, payments, refunds, tables, inventory, recipes, suppliers, purchase receipts, expenses, customers, loyalty and employee records as applicable. Exclude credentials and minimize customer personal data to the approved migration scope.

## Reconciliation steps

1. Preserve an immutable copy of every source export and record export time, row counts and checksums.
2. Map each source field to a target table with an explicit `unmapped`, `needs-review` or approved mapping state.
3. Keep legacy IDs as source references; do not invent target SKU, tax, portion or recipe meanings.
4. Import into a separate staging database with dry-run validation and duplicate detection.
5. Reconcile menu counts/prices, order totals, payment/refund totals, stock balances, supplier balances and date ranges to Petpooja reports with owner/accountant sign-off.
6. Run both systems in parallel. Compare a representative business period and test outage/reversal scenarios.
7. Cut over only in an approved window with a named source of truth, rollback criteria, support owner and next-day reconciliation.

Customer, employee, payment and accounting data requires a documented lawful basis, access/retention controls and the owner's approval. Integration credentials and exports are not present in this workspace.
