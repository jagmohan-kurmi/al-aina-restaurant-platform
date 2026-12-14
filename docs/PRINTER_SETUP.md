# Printer setup status

Staff can open a private order-receipt preview and request a browser print in 58 mm or 80 mm layout. Each requested print/reprint records its actor, order, paper width and copy number. The page opens the operating system/browser print dialog; it does not silently print. The receipt is an operational sales record, not a GST tax invoice, and does not issue a fiscal invoice number.

Physical thermal printing is not verified in this release. Kitchen tickets appear on the browser-based kitchen screen only; the POS has no direct ESC/POS connection and does not control a cash drawer.

Before implementation, record:

- Printer make/model, connection (USB, Ethernet or Bluetooth), width (58/80 mm), command set and firmware.
- POS device OS/browser, number of cashier terminals, local network topology and drawer model.
- Required receipt/KOT content, legal invoice number sequence, tax display, copies and customer consent rules.
- Kitchen station routing, reprint/void authorization and fallback steps during printer/network failure.

Before live use, confirm receipt content and business details with the owner/accountant, then validate the real printer, paper width, cut, Hindi font rendering, duplicate requests, browser margins and outage recovery on the target hardware. If silent direct printing or kitchen KOT printing is required, use an authorized local print bridge with per-device credentials, pairing, health checks, revocation and an auditable print queue. Do not expose a bridge publicly.
