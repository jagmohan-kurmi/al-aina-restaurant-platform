let receiptData = null;
let paperWidthMm = 80;

const $ = (selector) => document.querySelector(selector);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[character]));
const money = (paise) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 }).format(Number(paise || 0) / 100);
const dateTime = (value) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value));

function orderTypeLabel(value) {
  return ({ DINE_IN: "DINE IN", PICKUP: "PICKUP", DELIVERY: "DELIVERY" })[value] || value;
}

function renderReceipt() {
  if (!receiptData) return;
  const { outlet, order, items, payments, refunds, capturedPaise, refundedPaise, nextCopyNumber } = receiptData;
  const copyLabel = nextCopyNumber > 1 ? `REPRINT · COPY ${nextCopyNumber}` : "CUSTOMER COPY";
  const paymentLabel = order.paymentStatus === "REFUNDED" ? "REFUNDED IN FULL"
    : refundedPaise > 0 ? "PARTIALLY REFUNDED" : order.paymentStatus === "PAID" ? "PAID" : "PAYMENT DUE";
  const netPaidPaise = Math.max(0, capturedPaise - refundedPaise);
  const rows = items.map((item) => `<tr><td><span class="item-name">${esc(item.nameEn)}</span><span class="item-variant">${esc(item.variantNameEn || "")}</span><span class="item-math">${esc(item.quantity)} × ${money(item.unitPricePaise)}</span></td><td>${money(item.lineTotalPaise)}</td></tr>`).join("");
  const discounts = order.discountPaise > 0 ? `<div class="total-row"><span>Discount</span><span>−${money(order.discountPaise)}</span></div>` : "";
  const paymentsMarkup = payments.length ? payments.map((payment) => `<div class="total-row"><span>${esc(payment.method)} · ${dateTime(payment.createdAt)}</span><span>${money(payment.amountPaise)}</span></div>`).join("") : `<div class="total-row"><span>No payment recorded</span><span>${money(0)}</span></div>`;
  const refundMarkup = refundedPaise > 0 ? `<div class="total-row"><span>Cash refunded</span><span>−${money(refundedPaise)}</span></div>` : "";
  const customer = order.customerName || order.customerPhone
    ? `<div class="paper-customer">${order.customerName ? `<strong>${esc(order.customerName)}</strong>` : ""}${order.customerPhone ? `<br>${esc(order.customerPhone)}` : ""}</div>` : "";
  const address = [outlet.address, outlet.phone ? `Phone: ${outlet.phone}` : null].filter(Boolean).map(esc).join("<br>");
  const style = document.querySelector("#page-size-style") || document.createElement("style");
  style.id = "page-size-style";
  style.textContent = `@media print { @page { size: ${paperWidthMm}mm auto; margin: 2mm; } }`;
  document.head.append(style);
  document.documentElement.style.setProperty("--paper-width", `${paperWidthMm}mm`);
  $("#receipt-preview").innerHTML = `<article class="receipt-paper" aria-label="Receipt for order ${esc(order.displayCode)}">
    <header class="paper-head"><h1 class="paper-brand">${esc(outlet.businessName)}</h1>${outlet.name !== outlet.businessName ? `<p class="paper-outlet">${esc(outlet.name)}</p>` : ""}<p class="paper-contact">${address || "Restaurant address and phone not configured"}</p><span class="receipt-kind">ORDER RECEIPT · NOT A TAX INVOICE</span></header>
    <section class="paper-meta"><span>Order</span><b>${esc(order.displayCode)}</b><span>Placed</span><b>${dateTime(order.createdAt)}</b><span>Service</span><b>${orderTypeLabel(order.orderType)}</b><span>Order status</span><b>${esc(order.status.replaceAll("_", " "))}</b><span>Payment</span><b>${paymentLabel}</b><span>Copy</span><b>${copyLabel}</b></section>
    ${customer}
    <table class="paper-items"><thead><tr><th>ITEM</th><th>AMOUNT</th></tr></thead><tbody>${rows}</tbody></table>
    <section class="paper-totals"><div class="total-row"><span>Subtotal</span><span>${money(order.subtotalPaise)}</span></div>${discounts}<div class="total-row"><span>Tax</span><span>${money(order.taxPaise)}</span></div><div class="total-row"><span>Packaging</span><span>${money(order.packagingPaise)}</span></div>${order.deliveryPaise ? `<div class="total-row"><span>Delivery</span><span>${money(order.deliveryPaise)}</span></div>` : ""}<div class="total-row grand"><strong>ORDER TOTAL</strong><strong>${money(order.totalPaise)}</strong></div>${capturedPaise > 0 ? `<div class="total-row"><span>Gross captured</span><span>${money(capturedPaise)}</span></div>` : ""}${refundMarkup}${capturedPaise > 0 ? `<div class="total-row"><strong>Net paid</strong><strong>${money(netPaidPaise)}</strong></div>` : ""}</section>
    <section class="paper-payments"><h2>PAYMENT RECORDS</h2>${paymentsMarkup}${refunds.map((refund) => `<div class="total-row"><span>Refund · ${dateTime(refund.createdAt)}</span><span>${money(refund.amountPaise)}</span></div>`).join("")}</section>
    <footer class="paper-note">This is an operational order receipt. It is not a GST tax invoice.<p class="paper-footer">Thank you for choosing Al Aina.</p></footer>
  </article>`;
  $("#print-receipt").disabled = false;
  $("#print-note").textContent = "Choose Print to open your system print dialog. Silent printing is not used.";
}

async function loadReceipt() {
  const params = new URLSearchParams(location.search);
  const orderId = params.get("orderId") || "";
  const widthParam = Number(params.get("width") || 80);
  if (!/^[a-f0-9-]{36}$/i.test(orderId)) throw new Error("This receipt link is invalid.");
  if (![58, 80].includes(widthParam)) throw new Error("Choose a supported receipt width.");
  paperWidthMm = widthParam;
  $("#paper-width").value = String(paperWidthMm);
  const response = await fetch(`/api/v1/staff/orders/${encodeURIComponent(orderId)}/receipt-preview`, { credentials: "same-origin", cache: "no-store" });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error?.message || "Receipt data could not be loaded.");
  receiptData = result.receipt;
  renderReceipt();
}

$("#paper-width").addEventListener("change", () => {
  const updatedWidth = Number($("#paper-width").value);
  if (![58, 80].includes(updatedWidth)) return;
  paperWidthMm = updatedWidth;
  const params = new URLSearchParams(location.search);
  params.set("width", String(paperWidthMm));
  history.replaceState(null, "", `${location.pathname}?${params.toString()}`);
  renderReceipt();
});

$("#print-receipt").addEventListener("click", () => {
  const orderId = new URLSearchParams(location.search).get("orderId");
  const logPromise = fetch(`/api/v1/staff/orders/${encodeURIComponent(orderId)}/receipt-prints`, {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", "X-CSRF-Token": readCsrfToken(), Origin: location.origin },
    body: JSON.stringify({ paperWidthMm })
  }).then(async (response) => {
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.error?.message || "Print request could not be recorded.");
    receiptData.nextCopyNumber = result.copyNumber + 1;
    renderReceipt();
  });
  window.print();
  void logPromise.catch((error) => { $("#print-note").textContent = `Print opened, but the audit record failed: ${error.message}`; });
});

function readCsrfToken() {
  const cookie = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("alaina.csrf="));
  return cookie ? decodeURIComponent(cookie.slice("alaina.csrf=".length)) : "";
}

loadReceipt().catch((error) => {
  $("#receipt-preview").innerHTML = `<p class="receipt-error">${esc(error.message)} Sign in again from Operations if your session has expired.</p>`;
  $("#print-note").textContent = error.message;
});
