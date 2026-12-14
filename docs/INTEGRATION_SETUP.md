# Integration setup status

No external integration is connected in this release.

| System | Current status | Required before implementation |
|---|---|---|
| Razorpay or another payment provider | Not connected; website orders are pay-at-counter and POS is cash-only. | Owner-authorized merchant account, sandbox credentials, approved payment/refund policy, webhook endpoint, signature secret and reconciliation owner. |
| Zomato / Swiggy | Not connected. | Authorized partner/API capability or exports, store identity, provider order/status/payment semantics, test access and reconciliation plan. |
| Petpooja | Not connected; no migration/import or replacement cutover performed. | Authorized export/API access, schemas/sample exports, mapping owner, historical scope, settlement/tax handling and parallel-run/cutover approval. |
| Maps and delivery serviceability | Manual six-digit postal-code zones, fee/minimum and COD dispatch work locally; map/distance and slot capacity are not connected. Delivery remains closed until real zones and accountant-approved fee tax handling are entered. | Confirmed business address, allowed postal codes, delivery fees/minimums/estimates, COD process, optional slot rules, map account and privacy/retention policy. |
| Email, SMS, WhatsApp and push | Not connected; no notifications are sent. | Approved provider/account, sender/domain verification, message templates, consent policy, delivery-failure handling and credentials. |
| Google Analytics / Meta | Not connected. | Property/pixel IDs, consent and privacy policy approval, event definitions and owner-approved audience settings. |

Keep provider keys in an environment/secret manager and separate test from production. Verify webhook signatures, provider event idempotency, retries and reconciliation in a sandbox before enabling a feature. No credentials or data are embedded in the repository.
