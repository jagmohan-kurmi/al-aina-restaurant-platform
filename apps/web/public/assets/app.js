const state = {
  settings: null,
  categories: [],
  filter: "all",
  search: "",
  cart: new Map(),
  quote: null,
  quoteTimer: null,
  quoteRequestSequence: 0,
  quoteContext: null,
  orderTypes: [],
  checkoutLocked: false,
  lastOrderId: sessionStorage.getItem("alaina.last-order-id") || null,
  reservationKey: sessionStorage.getItem("alaina.reservation-key") || `reservation-${crypto.randomUUID()}`
};
sessionStorage.setItem("alaina.reservation-key", state.reservationKey);
let currentTrackedOrder = null;

const $ = (selector, root = document) => root.querySelector(selector);
const money = (paise) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 }).format(Number(paise || 0) / 100);
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[character]));

async function api(path, options = {}) {
  const headers = { "X-AlAina-Request": "1", ...(options.headers || {}) };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { credentials: "same-origin", cache: "no-store", ...options, headers });
  let result;
  try { result = await response.json(); } catch { result = null; }
  if (!response.ok) {
    const error = new Error(result?.error?.message || "The request could not be completed.");
    error.code = result?.error?.code;
    error.status = response.status;
    error.fields = result?.error?.fields || [];
    throw error;
  }
  return result;
}

function getVariant(variantId) {
  for (const category of state.categories) {
    for (const item of category.items) {
      const variant = item.variants.find((entry) => entry.id === variantId);
      if (variant) return { category, item, variant };
    }
  }
  return null;
}

function cartItems() {
  return [...state.cart.values()].filter((line) => line.quantity > 0 && getVariant(line.variantId));
}

function setAnnouncement() {
  const announcement = $("#announcement");
  const serviceNote = $("#service-note");
  const orderButtons = [$("#header-order"), $("#hero-order")];
  if (state.settings?.demoMode) {
    announcement.classList.add("demo-announcement");
    announcement.textContent = "DEMO SITE · sample menu and page copy · checkout and table requests disabled";
    serviceNote.textContent = "This preview uses invented sample menu names and prices. Replace all sample copy and verify business settings before launch.";
    orderButtons.forEach((button) => { button.disabled = true; button.textContent = "Demo · ordering off"; });
    $("#demo-menu-notice").hidden = false;
    $("#menu-footnote").textContent = "Sample menu content and prices are not for sale and are not connected to checkout.";
    const reservationForm = $("#reservation-form");
    reservationForm.querySelectorAll("input, textarea, button").forEach((control) => { control.disabled = true; });
    $("#reservation-feedback").textContent = "Demo mode: reservation requests are not being accepted.";
    $("#reservation-feedback").classList.add("demo-reservation-note");
  } else if (state.settings?.acceptingOrders) {
    announcement.classList.remove("demo-announcement");
    const modes = state.settings.enabledOrderTypes.map((type) => type === "PICKUP" ? "pickup" : type === "DELIVERY" ? "delivery" : "dine-in");
    const paymentNote = modes.includes("delivery")
      ? "Pickup and dine-in are paid at the counter; delivery is cash on delivery."
      : "Payment is collected at the counter.";
    announcement.textContent = `Ordering is open for ${modes.join(" and ")}. ${paymentNote}`;
    serviceNote.textContent = `Currently available: ${modes.join(" and ")}. The restaurant confirms each new order.`;
    orderButtons.forEach((button) => { button.disabled = false; button.textContent = "View your basket"; });
  } else {
    announcement.classList.remove("demo-announcement");
    announcement.textContent = "The menu is available to browse · online ordering is currently closed";
    serviceNote.textContent = "The restaurant has not enabled online ordering yet. Check back when service is open.";
    orderButtons.forEach((button) => { button.disabled = true; button.textContent = "Ordering closed"; });
  }
  $("#year").textContent = String(new Date().getFullYear());
}

function renderCategoryFilters() {
  const root = $("#menu-categories");
  const categories = state.settings?.demoMode ? (window.AL_AINA_DEMO_CONTENT?.categories || []) : state.categories;
  const buttons = [{ id: "all", nameEn: "All sections" }, ...categories.map((category) => ({ id: category.id, nameEn: category.nameEn }))];
  root.innerHTML = buttons.map((category) => `<button class="category-filter" type="button" data-category="${esc(category.id)}" aria-pressed="${state.filter === category.id}">${esc(category.nameEn)}</button>`).join("");
  root.querySelectorAll("button").forEach((button) => button.addEventListener("click", () => {
    state.filter = button.dataset.category;
    renderCategoryFilters();
    renderMenu();
  }));
}

function renderDemoMenu() {
  const root = $("#menu-results");
  const query = state.search.trim().toLocaleLowerCase();
  const demoCategories = window.AL_AINA_DEMO_CONTENT?.categories || [];
  const categories = demoCategories.map((category) => {
    if (state.filter !== "all" && category.id !== state.filter) return "";
    const items = category.items.filter((item) => `${category.nameEn} ${item.nameEn} ${item.description}`.toLocaleLowerCase().includes(query));
    if (!items.length) return "";
    const cards = items.map((item) => `<article class="menu-item demo-menu-card"><div class="menu-item-top"><h3 class="menu-item-name">${esc(item.nameEn)}</h3><span class="demo-item-label">Demo · not orderable</span></div><p class="menu-item-description">${esc(item.description)}</p><div class="demo-price"><span>Sample price</span><strong>${esc(item.samplePrice)}</strong></div></article>`).join("");
    return `<section class="menu-category" aria-labelledby="category-${esc(category.id)}"><div class="menu-category-heading"><h2 id="category-${esc(category.id)}">${esc(category.nameEn)}</h2><span class="category-entry-count">${items.length} samples</span></div><div class="menu-item-grid">${cards}</div></section>`;
  }).join("");
  if (!demoCategories.length) {
    root.innerHTML = '<div class="menu-empty">Demo menu content is unavailable. Check the bundled demo-content.js file.</div>';
    root.setAttribute("aria-busy", "false");
    return;
  }
  root.innerHTML = categories || '<div class="menu-empty">No sample dishes match this search.</div>';
  root.setAttribute("aria-busy", "false");
}

function renderMenu() {
  const root = $("#menu-results");
  if (state.settings?.demoMode) { renderDemoMenu(); return; }
  root.setAttribute("aria-busy", "false");
  const query = state.search.trim().toLocaleLowerCase();
  let totalVisible = 0;
  const categories = state.categories.map((category) => {
    if (state.filter !== "all" && category.id !== state.filter) return "";
    const items = category.items.filter((item) => `${item.nameEn} ${item.nameHi || ""} ${item.description || ""}`.toLocaleLowerCase().includes(query));
    if (!items.length) return "";
    totalVisible += items.length;
    const itemMarkup = items.map((item) => {
      const dietary = item.dietaryClass === "VEG" ? "Vegetarian" : item.dietaryClass === "EGG" ? "Egg" : "Non-vegetarian";
      const description = item.description ? `<p class="menu-item-description">${esc(item.description)}</p>` : "";
      const variants = item.variants.map((variant) => {
        const buttonLabel = `Add ${item.nameEn}, ${variant.nameEn}, ${money(variant.pricePaise)} to order`;
        const action = state.settings?.acceptingOrders
          ? `<button class="variant-choice" type="button" data-variant="${esc(variant.id)}" aria-label="${esc(buttonLabel)}"><span>${esc(variant.nameEn)}<span class="hindi-label" lang="hi">${esc(variant.nameHi)}</span></span><strong>${money(variant.pricePaise)}</strong></button>`
          : `<span class="variant-choice"><span>${esc(variant.nameEn)}<span class="hindi-label" lang="hi">${esc(variant.nameHi)}</span></span><strong>${money(variant.pricePaise)}</strong></span>`;
        return action;
      }).join("");
      return `<article class="menu-item"><div class="menu-item-top"><h3 class="menu-item-name">${esc(item.nameEn)}<span class="hindi-label" lang="hi">${esc(item.nameHi)}</span></h3><span class="dietary-chip" data-kind="${esc(item.dietaryClass)}">${dietary}</span></div>${description}<div class="menu-variants">${variants}</div></article>`;
    }).join("");
    return `<section class="menu-category" aria-labelledby="category-${esc(category.id)}"><div class="menu-category-heading"><h2 id="category-${esc(category.id)}">${esc(category.nameEn)}<span class="hindi-label" lang="hi">${esc(category.nameHi)}</span></h2><span class="category-entry-count">${items.length} dishes</span></div><div class="menu-item-grid">${itemMarkup}</div></section>`;
  }).join("");

  if (totalVisible === 0) {
    const message = state.categories.length === 0
      ? "The restaurant is verifying its menu details before offering dishes for sale. The verified menu will appear here."
      : "No dishes match this search. Try a different name or menu section.";
    root.innerHTML = `<div class="menu-empty">${esc(message)}</div>`;
    return;
  }
  root.innerHTML = categories;
  root.querySelectorAll("[data-variant]").forEach((button) => button.addEventListener("click", () => addToCart(button.dataset.variant)));
}

function loadCart() {
  try {
    const saved = JSON.parse(localStorage.getItem("alaina.cart") || "[]");
    if (Array.isArray(saved)) {
      for (const line of saved) {
        if (typeof line.variantId === "string" && Number.isInteger(line.quantity) && line.quantity > 0 && line.quantity <= 50) {
          state.cart.set(line.variantId, { variantId: line.variantId, quantity: line.quantity });
        }
      }
    }
  } catch { localStorage.removeItem("alaina.cart"); }
}

function saveCart() {
  localStorage.setItem("alaina.cart", JSON.stringify([...state.cart.values()]));
  state.quote = null;
  if (!state.checkoutLocked) sessionStorage.removeItem("alaina.checkout-key");
  renderCartLines();
  updateMobileCart();
}

function addToCart(variantId) {
  if (!state.settings?.acceptingOrders) return;
  const current = state.cart.get(variantId)?.quantity || 0;
  if (current >= 50) return showToast("A maximum of 50 of each menu option can be ordered.");
  state.cart.set(variantId, { variantId, quantity: current + 1 });
  saveCart();
  showToast("Added to your basket.");
}

function updateMobileCart() {
  const count = cartItems().reduce((sum, line) => sum + line.quantity, 0);
  const bar = $("#mobile-cart-bar");
  bar.hidden = count === 0 || !state.settings?.acceptingOrders;
  $("#mobile-cart-summary").textContent = `${count} ${count === 1 ? "item" : "items"}`;
}

function openCart() {
  renderCartLines();
  $("#cart-dialog").showModal();
  if (state.settings?.acceptingOrders && cartItems().length > 0) requestQuote();
}

function renderCartLines() {
  const root = $("#cart-lines");
  const lines = cartItems();
  if (lines.length === 0) {
    root.innerHTML = `<div class="cart-empty">Your basket is empty. Add a menu option to start an order.</div>`;
  } else {
    root.innerHTML = lines.map((line) => {
      const found = getVariant(line.variantId);
      if (!found) return "";
      return `<article class="cart-line"><div><p class="cart-line-name">${esc(found.item.nameEn)} · ${esc(found.variant.nameEn)}</p><p class="cart-line-meta" lang="hi">${esc(found.item.nameHi)} · ${esc(found.variant.nameHi)}</p><div class="quantity-control" aria-label="Quantity for ${esc(found.item.nameEn)}"><button type="button" data-cart-action="decrease" data-variant="${esc(line.variantId)}" aria-label="Remove one ${esc(found.item.nameEn)}">−</button><span>${line.quantity}</span><button type="button" data-cart-action="increase" data-variant="${esc(line.variantId)}" aria-label="Add one ${esc(found.item.nameEn)}">+</button></div></div><div class="cart-line-price">${money(found.variant.pricePaise * line.quantity)}</div></article>`;
    }).join("");
  }
  root.querySelectorAll("[data-cart-action]").forEach((button) => button.addEventListener("click", () => {
    const line = state.cart.get(button.dataset.variant);
    if (!line) return;
    if (button.dataset.cartAction === "increase" && line.quantity < 50) line.quantity += 1;
    if (button.dataset.cartAction === "decrease") line.quantity -= 1;
    if (line.quantity <= 0) state.cart.delete(line.variantId);
    saveCart();
    if (state.settings?.acceptingOrders && cartItems().length) requestQuote();
  }));
  $("#checkout-form").hidden = lines.length === 0 || !state.settings?.acceptingOrders;
  $("#cart-closed-note").hidden = state.settings?.acceptingOrders || lines.length === 0;
  if (lines.length === 0) $("#quote-summary").textContent = "";
}

function requestQuote() {
  clearTimeout(state.quoteTimer);
  const sequence = ++state.quoteRequestSequence;
  const lines = cartItems();
  const orderType = $("#order-type").value || state.orderTypes[0];
  const postalCode = orderType === "DELIVERY" ? $("#checkout-form [name=postalCode]").value.trim() : "";
  state.quote = null;
  state.quoteContext = null;
  if (!state.settings?.acceptingOrders || lines.length === 0 || !orderType) return;
  $("#quote-summary").innerHTML = `<p class="quote-note">Checking current prices and availability…</p>`;
  state.quoteTimer = setTimeout(async () => {
    try {
      const quote = await api("/api/v1/public/quote", {
        method: "POST",
        body: JSON.stringify({
          orderType,
          ...(orderType === "DELIVERY" ? { postalCode } : {}),
          items: lines.map((line) => ({ variantId: line.variantId, quantity: line.quantity }))
        })
      });
      if (sequence !== state.quoteRequestSequence) return;
      state.quote = quote;
      state.quoteContext = JSON.stringify({ orderType, postalCode, items: lines.map((line) => [line.variantId, line.quantity]) });
      renderQuote();
    } catch (error) {
      if (sequence !== state.quoteRequestSequence) return;
      state.quote = null;
      state.quoteContext = null;
      $("#quote-summary").innerHTML = `<p class="form-feedback" role="alert">${esc(error.message)}</p>`;
    }
  }, 180);
}

function currentCheckoutQuoteContext(orderType, lines, postalCode) {
  return JSON.stringify({
    orderType,
    postalCode: orderType === "DELIVERY" ? String(postalCode || "").trim() : "",
    items: lines.map((line) => [line.variantId, line.quantity])
  });
}

function renderQuote() {
  const quote = state.quote;
  if (!quote) return;
  const rows = [
    `<div class="quote-row"><span>Items subtotal</span><span>${money(quote.subtotalPaise)}</span></div>`,
    ...(quote.taxInclusive ? [`<div class="quote-row"><span>Tax included</span><span>${money(quote.taxPaise)}</span></div>`] : [`<div class="quote-row"><span>Tax</span><span>${money(quote.taxPaise)}</span></div>`]),
    `<div class="quote-row"><span>Packaging</span><span>${money(quote.packagingPaise)}</span></div>`,
    ...(quote.deliveryZoneName ? [`<div class="quote-row"><span>Delivery · ${esc(quote.deliveryZoneName)}</span><span>${money(quote.deliveryPaise)}</span></div>`] : []),
    `<div class="quote-row total"><span>${$("#order-type").value === "DELIVERY" ? "Total due on delivery" : "Total due at counter"}</span><span>${money(quote.totalPaise)}</span></div>`
  ];
  $("#quote-summary").innerHTML = rows.join("") + `<p class="quote-note">This server quote is checked again when the order is submitted.</p>`;
}

function updateDeliveryCheckoutFields() {
  const delivery = $("#order-type").value === "DELIVERY";
  const fields = $("#delivery-fields");
  fields.hidden = !delivery;
  fields.querySelector('[name="deliveryAddress"]').required = delivery;
  fields.querySelector('[name="postalCode"]').required = delivery;
  $("#payment-note").textContent = delivery
    ? "Cash is collected by the delivery driver when the order arrives. Online payment is not enabled."
    : "Payment is collected at the counter. Online payment is not enabled.";
}

function getCheckoutKey() {
  let key = sessionStorage.getItem("alaina.checkout-key");
  if (!key) {
    key = crypto.randomUUID();
    sessionStorage.setItem("alaina.checkout-key", key);
  }
  return key;
}

async function placeOrder(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const feedback = $("#checkout-feedback");
  feedback.textContent = "";
  const data = new FormData(form);
  const orderType = String(data.get("orderType") || "");
  const currentLines = cartItems();
  const context = currentCheckoutQuoteContext(orderType, currentLines, data.get("postalCode"));
  if (!state.quote || state.quoteContext !== context) {
    requestQuote();
    feedback.textContent = "Confirm the current price and availability before placing the order.";
    return;
  }
  const submit = $(".checkout-submit", form);
  submit.disabled = true;
  state.checkoutLocked = true;
  submit.textContent = "Sending order…";
  try {
    const result = await api("/api/v1/public/orders", {
      method: "POST",
      headers: { "Idempotency-Key": getCheckoutKey() },
      body: JSON.stringify({
        customerName: data.get("customerName"),
        customerPhone: data.get("customerPhone"),
        customerNote: data.get("customerNote"),
        orderType: data.get("orderType"),
        ...(data.get("orderType") === "DELIVERY" ? { deliveryAddress: data.get("deliveryAddress"), postalCode: data.get("postalCode") } : {}),
        items: cartItems().map((line) => ({ variantId: line.variantId, quantity: line.quantity }))
      })
    });
    if (!result.duplicate) {
      sessionStorage.setItem(`alaina.track.${result.order.id}`, result.trackingToken);
      sessionStorage.setItem("alaina.last-order-id", result.order.id);
      state.lastOrderId = result.order.id;
      state.cart.clear();
      saveCart();
      const paymentDestination = data.get("orderType") === "DELIVERY" ? "Cash is due to the delivery driver." : "Payment is due at the counter.";
      $("#confirm-copy").textContent = `${result.order.displayCode} · ${paymentDestination} Keep your private tracking token safe.`;
      $("#confirm-total").textContent = `Total: ${money(result.order.totalPaise)}`;
      $("#tracking-secret").innerHTML = `Private tracking token<code>${esc(result.trackingToken)}</code><button class="small-link" id="copy-token" type="button">Copy token</button>`;
      $("#copy-token").addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(result.trackingToken); showToast("Tracking token copied."); }
        catch { showToast("Select and copy the tracking token above."); }
      });
      sessionStorage.removeItem("alaina.checkout-key");
      $("#cart-dialog").close();
      $("#confirm-dialog").showModal();
    } else {
      const existingToken = sessionStorage.getItem(`alaina.track.${result.order.id}`);
      feedback.textContent = existingToken
        ? `This request was already received as ${result.order.displayCode}. Use the tracking button below.`
        : `This request was already received as ${result.order.displayCode}. Your saved private tracking token is required to view it.`;
      state.lastOrderId = result.order.id;
      sessionStorage.setItem("alaina.last-order-id", result.order.id);
      state.checkoutLocked = false;
    }
  } catch (error) {
    feedback.textContent = error.message;
    state.checkoutLocked = false;
  } finally {
    submit.disabled = false;
    submit.innerHTML = `Place order <span aria-hidden="true">→</span>`;
  }
}

const TRACK_STEPS = ["PENDING", "CONFIRMED", "PREPARING", "READY", "COMPLETED"];
const STATUS_LABELS = { PENDING: "Sent to restaurant", CONFIRMED: "Accepted", PREPARING: "In the kitchen", READY: "Ready", COMPLETED: "Completed", CANCELLED: "Cancelled" };
const DELIVERY_TRACK_STEPS = [
  ["PENDING", "Sent to restaurant"], ["CONFIRMED", "Accepted"], ["PREPARING", "In the kitchen"],
  ["READY", "Ready for dispatch"], ["ASSIGNED", "Driver assigned"], ["PICKED_UP", "Out for delivery"], ["DELIVERED", "Delivered"]
];

async function openTracking(orderId, token) {
  const feedback = $("#tracking-feedback");
  const content = $("#tracking-content");
  currentTrackedOrder = { orderId, token };
  const feedbackForm = $("#order-feedback-form");
  feedbackForm.hidden = true;
  feedbackForm.reset();
  feedback.textContent = "";
  content.innerHTML = `<div class="menu-loading"><span class="loader-mark" aria-hidden="true">✳</span><p>Checking order status…</p></div>`;
  $("#cancel-order").hidden = true;
  $("#tracking-dialog").showModal();
  try {
    const order = await api(`/api/v1/public/orders/${encodeURIComponent(orderId)}`, { headers: { "X-Order-Token": token } });
    if (order.status === "COMPLETED" && order.paymentStatus === "PAID" && !order.feedbackSubmitted) {
      feedbackForm.hidden = false;
    } else if (order.feedbackSubmitted) {
      feedback.textContent = "Thank you. Your feedback was sent privately to the restaurant.";
    }
    const cancelled = order.status === "CANCELLED";
    const timeline = TRACK_STEPS.map((step) => {
      const completed = order.timeline.some((entry) => entry.status === step);
      return `<div class="timeline-step ${completed ? "done" : ""}">${esc(STATUS_LABELS[step])}</div>`;
    }).join("");
    let trackingSteps = timeline;
    let trackingLabel = STATUS_LABELS[order.status] || order.status;
    if (order.orderType === "DELIVERY") {
      const deliveryStatuses = new Set([...(order.deliveryTimeline || []).map((entry) => entry.status)]);
      trackingSteps = DELIVERY_TRACK_STEPS.map(([step, label]) => {
        const completed = order.timeline.some((entry) => entry.status === step) || deliveryStatuses.has(step);
        return `<div class="timeline-step ${completed ? "done" : ""}">${esc(label)}</div>`;
      }).join("");
      const deliveryLabels = { PENDING: "Awaiting delivery assignment", ASSIGNED: "Driver assigned", PICKED_UP: "Out for delivery", DELIVERED: "Delivered", FAILED: "Delivery update pending", CANCELLED: "Cancelled" };
      trackingLabel = deliveryLabels[order.deliveryStatus] || STATUS_LABELS[order.status] || order.status;
      if (order.deliveryStatus === "FAILED") feedback.textContent = "The restaurant is reviewing a delivery issue. Please contact the restaurant for an update.";
    }
    const paymentLabel = order.paymentStatus === "REFUNDED" ? `Refunded ${money(order.refundedPaise)}`
      : order.refundedPaise > 0 ? `Partially refunded ${money(order.refundedPaise)}`
        : order.paymentStatus === "PAID" ? "Paid" : order.orderType === "DELIVERY" ? "Cash due on delivery" : "Payment due at counter";
    content.innerHTML = `<div class="tracking-order-head"><div class="tracking-order-code">${esc(order.displayCode)}</div><p class="tracking-state">${esc(trackingLabel)} · ${paymentLabel}</p></div><div class="tracking-lines">${order.items.map((item) => `${esc(item.quantity)} × ${esc(item.nameEn)} · ${esc(item.variantNameEn)}`).join("<br>")}<br><strong>Total ${money(order.totalPaise)}</strong></div><div class="timeline" aria-label="Order progress">${cancelled ? `<div class="timeline-step cancelled">Cancelled</div>` : trackingSteps}</div>`;
    if (order.status === "PENDING") {
      const cancel = $("#cancel-order");
      cancel.hidden = false;
      cancel.onclick = async () => {
        cancel.disabled = true;
        try {
          await api(`/api/v1/public/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST", headers: { "X-Order-Token": token }, body: JSON.stringify({}) });
          await openTracking(orderId, token);
        } catch (error) { feedback.textContent = error.message; cancel.disabled = false; }
      };
    }
  } catch (error) {
    content.innerHTML = "";
    feedback.textContent = error.message;
  }
}

async function submitOrderFeedback(event) {
  event.preventDefault();
  if (!currentTrackedOrder) return;
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const data = new FormData(form);
  const feedback = $("#tracking-feedback");
  button.disabled = true;
  feedback.textContent = "Sending your feedback…";
  try {
    await api(`/api/v1/public/orders/${encodeURIComponent(currentTrackedOrder.orderId)}/feedback`, {
      method: "POST",
      headers: { "X-Order-Token": currentTrackedOrder.token },
      body: JSON.stringify({ rating: Number(data.get("rating")), comment: data.get("comment") })
    });
    await openTracking(currentTrackedOrder.orderId, currentTrackedOrder.token);
  } catch (error) {
    feedback.textContent = error.message;
    button.disabled = false;
  }
}

function trackLastOrder() {
  if (!state.lastOrderId) {
    $("#track-feedback").textContent = "No order is saved in this browser session. Enter the order reference and private token below.";
    return;
  }
  const token = sessionStorage.getItem(`alaina.track.${state.lastOrderId}`);
  if (!token) {
    $("#track-feedback").textContent = "The private token for this session is unavailable. Enter your saved order reference and token below.";
    return;
  }
  openTracking(state.lastOrderId, token);
}

async function requestReservation(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector("button[type=submit]");
  const feedback = $("#reservation-feedback");
  const data = new FormData(form);
  const requestedAt = new Date(data.get("requestedAt"));
  if (!Number.isFinite(requestedAt.getTime())) {
    feedback.textContent = "Choose a valid date and time.";
    return;
  }
  button.disabled = true;
  feedback.textContent = "Sending your request…";
  try {
    const result = await api("/api/v1/public/reservations", {
      method: "POST", headers: { "Idempotency-Key": state.reservationKey },
      body: JSON.stringify({
        guestName: data.get("guestName"), guestPhone: data.get("guestPhone"),
        guestCount: Number(data.get("guestCount")), requestedAt: requestedAt.toISOString(), guestNote: data.get("guestNote")
      })
    });
    const localTime = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(result.reservation.requestedAt));
    feedback.textContent = `Request ${result.reservation.reservationCode} received for ${localTime}. It is pending until the restaurant confirms it.`;
    form.reset();
    form.elements.guestCount.value = "2";
    state.reservationKey = `reservation-${crypto.randomUUID()}`;
    sessionStorage.setItem("alaina.reservation-key", state.reservationKey);
  } catch (error) {
    feedback.textContent = error.message;
  } finally { button.disabled = false; }
}

function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("visible"), 2400);
}

function wireEvents() {
  const reservationTimeInput = $("#reservation-form [name=requestedAt]");
  const minimumLocalTime = new Date();
  minimumLocalTime.setMinutes(minimumLocalTime.getMinutes() - minimumLocalTime.getTimezoneOffset());
  reservationTimeInput.min = minimumLocalTime.toISOString().slice(0, 16);
  $("#menu-search").addEventListener("input", (event) => { state.search = event.target.value; renderMenu(); });
  [$("#header-order"), $("#hero-order"), $("#mobile-cart-open")].forEach((button) => button.addEventListener("click", openCart));
  $("#cart-close").addEventListener("click", () => $("#cart-dialog").close());
  $("#checkout-form").addEventListener("submit", placeOrder);
  $("#reservation-form").addEventListener("submit", requestReservation);
  $("#order-type").addEventListener("change", () => { updateDeliveryCheckoutFields(); requestQuote(); });
  $("#delivery-fields [name=postalCode]").addEventListener("input", requestQuote);
  $("#confirm-close").addEventListener("click", () => $("#confirm-dialog").close());
  $("#confirm-track").addEventListener("click", () => { $("#confirm-dialog").close(); trackLastOrder(); });
  $("#track-open").addEventListener("click", trackLastOrder);
  $("#tracking-close").addEventListener("click", () => $("#tracking-dialog").close());
  $("#order-feedback-form").addEventListener("submit", submitOrderFeedback);
  $("#manual-track-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const code = String(data.get("orderCode") || "").trim().toUpperCase();
    const token = String(data.get("trackingToken") || "").trim();
    $("#track-feedback").textContent = "";
    try {
      const found = await api(`/api/v1/public/orders/lookup/${encodeURIComponent(code)}`, { headers: { "X-Order-Token": token } });
      sessionStorage.setItem(`alaina.track.${found.id}`, token);
      state.lastOrderId = found.id;
      sessionStorage.setItem("alaina.last-order-id", found.id);
      await openTracking(found.id, token);
    } catch (error) {
      $("#track-feedback").textContent = error.message;
    }
  });
  const mobileToggle = $("#mobile-menu-toggle");
  mobileToggle.addEventListener("click", () => {
    const nav = $("#mobile-nav");
    const expanded = mobileToggle.getAttribute("aria-expanded") === "true";
    mobileToggle.setAttribute("aria-expanded", String(!expanded));
    nav.hidden = expanded;
  });
  $("#mobile-nav").querySelectorAll("a").forEach((link) => link.addEventListener("click", () => {
    $("#mobile-nav").hidden = true;
    mobileToggle.setAttribute("aria-expanded", "false");
  }));
}

function registerPublicAppShell() {
  if (!("serviceWorker" in navigator)) return;
  if (location.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(location.hostname)) return;
  navigator.serviceWorker.register("/service-worker.js", { scope: "/" }).catch(() => {});
}

async function init() {
  registerPublicAppShell();
  wireEvents();
  loadCart();
  try {
    const [settings, menu] = await Promise.all([api("/api/v1/public/config"), api("/api/v1/public/menu")]);
    state.settings = settings;
    state.categories = menu.categories;
    state.orderTypes = settings.enabledOrderTypes || [];
    $("#order-type").innerHTML = state.orderTypes.map((type) => `<option value="${esc(type)}">${type === "PICKUP" ? "Pickup / takeaway" : type === "DELIVERY" ? "Home delivery" : "Dine-in"}</option>`).join("");
    updateDeliveryCheckoutFields();
    $("#menu-search").disabled = false;
    setAnnouncement();
    renderCategoryFilters();
    renderMenu();
    renderCartLines();
    updateMobileCart();
  } catch (error) {
    $("#announcement").textContent = "Restaurant service is not available right now.";
    $("#menu-results").innerHTML = `<div class="menu-empty" role="alert">${esc(error.message)} The operations service may be starting or unavailable.</div>`;
  }
}

init();
