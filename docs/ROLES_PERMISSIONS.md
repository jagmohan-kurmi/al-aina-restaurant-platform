# Roles and permissions

Grant permissions by action and outlet assignment. The matrix below is a default starting point, not an account setup. Owner grants are still subject to re-authentication/audit; system service identities are separate from human roles. Deny by default and test every protected API route.

## Roles currently implemented in the local release

The wider matrix below is the target for the full platform. The current application supports these roles and these narrower permissions:

| Role | Current local access |
|---|---|
| Owner | All implemented operations; creates/deactivates staff; menu, outlet settings, public content review/publishing, orders, POS, kitchen, tables, reservations, inventory, feedback, cash refunds, receipt printing, dashboard and audit. |
| Administrator | Menu, outlet settings, public content review/publishing, orders, POS, kitchen, tables, reservations, inventory, feedback, cash refunds, receipt printing, dashboard and audit; cannot manage staff accounts. |
| Restaurant Manager | Orders, POS, kitchen, tables, reservations, delivery, inventory, customer feedback, counter-cash refunds, operational receipt printing, transaction-based sales/refund reports, expense recording and dashboard. Can edit content drafts but cannot publish or change a live public page. No menu, outlet configuration, audit or staff administration. |
| Cashier | Order desk, POS, cash recording, operational receipt printing and own open/close shift, paid-in/out movements and shift summary; POS requires an open shift. Cannot view other staff shift history or update kitchen items or staff/menu/configuration. |
| Waiter | Assigned/open table sessions and dine-in POS/Waiter/QR order view; customer contact and notes are masked; no outlet-wide dashboard, cash handling, inventory master access or cash POS creation. |
| Kitchen | Kitchen tickets, kitchen status transitions and waste recording; configured recipes consume stock when cooking starts. No inventory master or supplier access. |
| Packing Staff | Kitchen ticket read access only; packing completion checks are not implemented yet. |
| Delivery Driver | Delivery queue for jobs assigned to that account; can mark a kitchen-ready job picked up, report a failure or complete it after confirming the exact COD amount. Cannot see zones, change assignments or access the general order desk. |

Current order, table, inventory, reservation, delivery, customer-feedback, cash-shift, refund, receipt-print, content-publishing and dashboard permissions are enforced in the API, not only hidden in the UI. Managers can save unpublished content drafts but cannot publish, mark owner-reviewed or alter an existing live page. Only owner/admin can publish. Only owner/admin/manager can issue cash refunds; cashier refund requests are denied. Cashiers can only view and operate their own shift; managers see shift history and refund records. Cashier/manager receipt access is limited to order receipt data and print requests. Waiter order lists are scoped to dine-in rows from POS/Waiter/QR sources. Delivery driver job reads are scoped to jobs assigned to that account; managers configure postal zones and assignment. Kitchen stock deduction runs under the kitchen status transaction; the kitchen role cannot browse inventory or change recipes.

Legend: Full = create/read/update/approve in assigned scope; Operate = daily task actions; Read = view; Own = customer's own records only; Limited = only fields/task needed; Approval = separate approval action.

| Role | Orders/POS | Menu/CMS | Kitchen | Tables/reservations | Stock/purchasing | Finance/payroll | Reports/settings | Customer/loyalty |
|---|---|---|---|---|---|---|---|---|
| Owner | Full + approvals | Full | Read | Full | Full + approvals | Full | Full | Full |
| Administrator | Full per grant | Full | Read | Full | Full per grant | Limited, no payroll by default | Configure, limited finance | Full per grant |
| Restaurant Manager | Operate + order adjustments | Read; request edits | Read | Operate | Read; approve within configured threshold | Read operational summaries | Outlet reports | Limited |
| Cashier | POS/orders, tenders, close shift; no override approval | Read | Read status | Read/operate assigned tables | None | Own shift cash only | Shift summary | Minimal lookup, no bulk export |
| Waiter | Create/update assigned table orders | Read | Read status | Operate assigned tables/reservations | None | No finance | Own service metrics | Minimal guest context |
| Kitchen Manager | Read order details needed for production | Read | Full station operations | None | Read ingredients/waste | None | Kitchen reports | None |
| Chef | Read ticket details | Read | Operate assigned station | None | Limited ingredient availability | None | Own station queue | None |
| Packing Staff | Read packing queue | Read | Mark packing checks | None | None | None | Packing queue only | No personal data beyond fulfillment need |
| Store Manager | Read relevant item/order demand | Read recipes | None | None | Full stock/receiving/counts; approve only assigned threshold | Supplier balances limited | Inventory/purchase reports | None |
| Accountant | Read bills/settlements | None | None | None | Read purchases | Full ledger/expenses/payables, no HR by default | Finance reports/exports | Limited billing contact |
| Delivery Partner | Own assigned delivery only | None | None | None | None | Record assigned COD handoff only | Own delivery history | Only assigned recipient/address until completion |
| Marketing Manager | Read aggregate order/customer segments | Manage offers/content per grant | None | None | None | Campaign costs limited | Aggregate channel results | Consent-scoped segments; no unrestricted PII export |
| Customer | Own order/payment/feedback only | Public catalog | None | Own reservations | None | Own invoices only | None | Own profile, addresses, loyalty |

## Permission examples

Use explicit keys such as orders.read, orders.accept, orders.reject, orders.cancel, orders.edit, payments.refund.request, payments.refund.approve, pos.bill.close, pos.discount.request, pos.discount.approve, catalog.price.update, inventory.count.post, purchase.receive, reports.finance.read, reports.export, staff.payroll.read, integrations.configure, security.roles.manage and content.publish. Separate request and approve grants for high-risk changes.

## Required checks

- Role, outlet, record ownership and data-field scope are checked server-side on every request.
- Staff deactivation revokes active sessions and future access without erasing audit history.
- Break-glass owner actions require reauthentication and audit.
- Delivery access expires or is revoked after assignment completion/reassignment.
- Customer cannot infer another order/table by sequential IDs or QR tokens.
- Reports and exports are limited by assigned outlet, dates and sensitive-field policy.
