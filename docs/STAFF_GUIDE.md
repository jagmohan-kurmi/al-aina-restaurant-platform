# Staff guide — local release

Sign in at `http://127.0.0.1:4173/ops` with the account provided by the owner. Each account shows only the sections allowed for its role.

## Order desk and cashier

- Review the active order list and confirm the displayed order type and item notes.
- Accept a pending web order to send its kitchen ticket, or reject it with a clear reason.
- For POS, choose the customer items and Pickup or Dine-in, then create the cash order. Check the on-screen result. If the system says cash is still due, use **Record cash received** only after collecting the full amount.
- A ready order cannot be completed until payment is recorded. The system does not split tenders or issue fiscal invoices in this release.

## Kitchen

- Open **Kitchen display** and check the station label and item instructions.
- Move each item from New to Cooking, then to Ready. For menu options with a configured recipe, stock deducts when Cooking starts. If stock is insufficient, the item stays New; ask the manager to receive stock or correct the physical count before retrying.
- This release does not support item cancellation, ticket edits, KOT printing, station reassignment or sound alerts.

## Delivery

- Managers assign accepted delivery orders only after checking the recipient and address. A driver can pick up only after the kitchen marks the order Ready.
- Sign in with the **Delivery Driver** account. The driver queue contains only jobs assigned to that account. Verify the address and customer phone before leaving.
- At the door, enter the exact cash amount shown as due. The order becomes Paid and Completed only after that exact amount is accepted. If delivery cannot be completed, report the reason to the manager; do not mark it delivered.
- Managers can reassign failed or not-yet-picked-up jobs. A pending order can be cancelled from the Delivery board. For an accepted order, use the order desk so cancellation is recorded against the order.

## Waiter, inventory and packing accounts

- Waiters open a table with the seated guest count, send additional items from its waiter order pad, and close the session after all linked orders are completed. Customer contact and notes are masked. Waiters cannot create cash POS orders, record cash or view outlet-wide sales totals.
- Managers review public reservation requests in **Reservations**. Choose an active table large enough for the party and enter the restaurant-approved stay duration before confirming. The system blocks overlapping confirmed bookings. Seat guests from the reservation after they arrive; closing the linked table session completes it.
- Owners, administrators and managers manage stock items, suppliers, receipts, counts, wastage and recipes. Kitchen staff can record wastage but cannot browse stock or change recipes. Always use the item's configured base unit and enter a reason for counts and waste.
- Owners, administrators and managers can record dated expenses with the payment method and receipt reference in **Expenses**. Verify the amount/date before saving; expense records are immutable. **Sales reports** show collections and expenses separately and are not a profit statement.
- Packing staff can read kitchen tickets only. Packing checks and printing are not implemented yet.

If an order, amount, tax or item appears wrong, pause the transaction and contact the owner/manager before completing it. Never mark an unpaid order Paid or Ready by assumption.
