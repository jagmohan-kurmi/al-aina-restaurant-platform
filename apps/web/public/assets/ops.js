let currentUser = null;
let adminCatalog = null;
let posCatalog = null;
let diningState = null;
let inventoryState = null;
let purchaseOrderState = [];
let supplierInvoiceState = { invoices: [], availableReceipts: [] };
let cashShiftState = { shift: null, shifts: [] };
const pendingRefundRequests = new Map();
let reservationState = null;
let reservationStatusFilter = "ACTIVE";
let deliveryState = null;
let salesReportState = null;
let expenseState = null;
let contentPages = [];
let selectedContentSlug = null;
let expenseRequestKey = `expense-${crypto.randomUUID()}`;
let recipeDraft = [];
let recipeDraftVariantId = null;
let recipeDraftDirty = false;
let receiptRequestKey = `receipt-${crypto.randomUUID()}`;
let purchaseOrderRequestKey = `purchase-order-${crypto.randomUUID()}`;
let purchaseOrderDraft = [];
const purchaseReceiptKeys = new Map();
let supplierInvoiceRequestKey = `supplier-invoice-${crypto.randomUUID()}`;
const supplierPaymentKeys = new Map();
let cashShiftMovementKey = `cash-shift-movement-${crypto.randomUUID()}`;
const waiterCarts = new Map();
const waiterOrderKeys = new Map();
let selectedItemSku = null;
let selectedCategoryId = null;
let currentOrderFilter = "ACTIVE";
let posSelection = new Map();
let posIdempotencyKey = crypto.randomUUID();
let activeView = "dashboard";
let toastTimer = null;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[character]));
const money = (paise) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 }).format(Number(paise || 0) / 100);
const dateTime = (value) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(new Date(value));
const poundsToPaise = (value, field) => {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || Math.round(amount * 100) > Number.MAX_SAFE_INTEGER) throw new Error(`${field} must be a valid non-negative rupee amount.`);
  return Math.round(amount * 100);
};

function csrfToken() {
  const row = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith("alaina.csrf="));
  return row ? decodeURIComponent(row.slice("alaina.csrf=".length)) : "";
}

async function api(path, options = {}) {
  const method = options.method || "GET";
  const headers = { ...(options.headers || {}) };
  if (["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    headers["X-AlAina-Request"] = "1";
    const token = csrfToken();
    if (token) headers["X-CSRF-Token"] = token;
  }
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { cache: "no-store", credentials: "same-origin", ...options, headers });
  let result;
  try { result = await response.json(); } catch { result = null; }
  if (!response.ok) {
    const error = new Error(result?.error?.message || "The request could not be completed.");
    error.code = result?.error?.code;
    error.status = response.status;
    error.fields = result?.error?.fields || [];
    if (response.status === 401 && currentUser) showGate();
    throw error;
  }
  return result;
}

function setMessage(selector, text, isError = false) {
  const element = $(selector);
  if (!element) return;
  element.textContent = text || "";
  element.dataset.kind = isError ? "error" : "";
}

function showToast(message) {
  const toast = $("#ops-toast");
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("visible"), 2600);
}

function showGate() {
  currentUser = null;
  $("#workspace").hidden = true;
  $("#user-session").hidden = true;
  $("#logout-button").hidden = true;
  $("#gate-view").hidden = false;
  $("#login-panel").hidden = false;
  $("#setup-panel").hidden = true;
}

async function initGate() {
  try {
    const setup = await api("/api/v1/setup/status");
    if (setup.needsOwnerSetup) {
      $("#setup-panel").hidden = false;
      $("#login-panel").hidden = true;
      return;
    }
    try {
      const result = await api("/api/v1/auth/me");
      await enterWorkspace(result.user);
    } catch {
      showGate();
    }
  } catch (error) {
    showGate();
    setMessage("#login-message", error.message, true);
  }
}

async function createOwner(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  setMessage("#setup-message", "Creating owner account…");
  try {
    const result = await api("/api/v1/setup/owner", {
      method: "POST",
      body: JSON.stringify({ displayName: data.get("displayName"), username: data.get("username"), password: data.get("password") })
    });
    form.reset();
    await enterWorkspace(result.user);
  } catch (error) {
    setMessage("#setup-message", error.message, true);
  } finally { button.disabled = false; }
}

async function signIn(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  setMessage("#login-message", "Signing in…");
  try {
    const result = await api("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ username: data.get("username"), password: data.get("password") })
    });
    form.reset();
    await enterWorkspace(result.user);
  } catch (error) {
    setMessage("#login-message", error.message, true);
  } finally { button.disabled = false; }
}

async function signOut() {
  try { await api("/api/v1/auth/logout", { method: "POST", body: JSON.stringify({}) }); }
  catch (error) { setMessage("#global-message", error.message, true); }
  showGate();
}

function canVisit(view) {
  const role = currentUser?.role;
  if (view === "dashboard") return ["OWNER", "ADMIN", "MANAGER", "CASHIER"].includes(role);
  if (view === "orders") return ["OWNER", "ADMIN", "MANAGER", "CASHIER", "WAITER"].includes(role);
  if (view === "tables") return ["OWNER", "ADMIN", "MANAGER", "WAITER"].includes(role);
  if (view === "inventory") return ["OWNER", "ADMIN", "MANAGER"].includes(role);
  if (view === "reservations") return ["OWNER", "ADMIN", "MANAGER"].includes(role);
  if (view === "delivery") return ["OWNER", "ADMIN", "MANAGER", "DRIVER"].includes(role);
  if (view === "reports") return ["OWNER", "ADMIN", "MANAGER"].includes(role);
  if (view === "expenses") return ["OWNER", "ADMIN", "MANAGER"].includes(role);
  if (view === "feedback") return ["OWNER", "ADMIN", "MANAGER"].includes(role);
  if (view === "content") return ["OWNER", "ADMIN", "MANAGER"].includes(role);
  if (view === "kitchen") return ["OWNER", "ADMIN", "MANAGER", "KITCHEN", "PACKING"].includes(role);
  if (view === "menu") return ["OWNER", "ADMIN"].includes(role);
  if (view === "settings") return ["OWNER", "ADMIN"].includes(role);
  if (view === "staff") return role === "OWNER";
  if (view === "audit") return ["OWNER", "ADMIN"].includes(role);
  return false;
}

async function enterWorkspace(user) {
  currentUser = user;
  $("#gate-view").hidden = true;
  $("#workspace").hidden = false;
  $("#user-session").hidden = false;
  $("#user-session").textContent = `${user.displayName} · ${user.role}`;
  $("#logout-button").hidden = false;
  $$(".owner-only").forEach((node) => { node.hidden = !["OWNER", "ADMIN"].includes(user.role) || (node.dataset.view === "staff" && user.role !== "OWNER"); });
  if (user.role !== "OWNER") $("[data-view=staff]").hidden = true;
  $$(".dining-role").forEach((node) => { node.hidden = !canVisit("tables"); });
  $$(".inventory-role").forEach((node) => { node.hidden = !canVisit("inventory"); });
  $$(".reservation-role").forEach((node) => { node.hidden = !canVisit("reservations"); });
  $$(".delivery-role").forEach((node) => { node.hidden = !canVisit("delivery"); });
  $$(".reports-role").forEach((node) => { node.hidden = !canVisit("reports"); });
  $$(".expense-role").forEach((node) => { node.hidden = !canVisit("expenses"); });
  $$(".feedback-role").forEach((node) => { node.hidden = !canVisit("feedback"); });
  $$(".content-role").forEach((node) => { node.hidden = !canVisit("content"); });
  $("#content-publish").hidden = !["OWNER", "ADMIN"].includes(user.role);
  $(".content-review-check").hidden = !["OWNER", "ADMIN"].includes(user.role);
  $$(".manager-only").forEach((node) => { node.hidden = !["OWNER", "ADMIN", "MANAGER"].includes(user.role); });
  $("#cash-shift-panel").hidden = !["OWNER", "ADMIN", "MANAGER", "CASHIER"].includes(user.role);
  $("#pos-panel").hidden = !["OWNER", "ADMIN", "MANAGER", "CASHIER"].includes(user.role);
  switchView(canVisit("dashboard") ? "dashboard" : canVisit("delivery") ? "delivery" : canVisit("tables") ? "tables" : canVisit("kitchen") ? "kitchen" : "orders");
}

function switchView(view) {
  if (!canVisit(view)) return;
  activeView = view;
  $$("[data-panel]").forEach((panel) => { panel.hidden = panel.dataset.panel !== view; });
  $$(".nav-item").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  const titles = {
    dashboard: ["Service today", "Overview"], orders: ["Front of house", "Order desk"],
    tables: ["Dine-in service", "Tables & waiter"],
    inventory: ["Stock control", "Inventory & recipes"],
    reservations: ["Guest planning", "Reservations"],
    delivery: ["Dispatch & service area", "Delivery"],
    reports: ["Transaction-based reporting", "Sales reports"],
    expenses: ["Audited payment records", "Expenses"],
    feedback: ["Customer care", "Guest feedback"],
    content: ["Public website", "Website pages"],
    kitchen: ["Kitchen service", "Kitchen display"], menu: ["Catalog control", "Menu review"],
    settings: ["Outlet configuration", "Outlet settings"], staff: ["Access control", "Staff access"], audit: ["Traceable changes", "Activity log"]
  };
  $("#view-kicker").textContent = titles[view][0];
  $("#view-title").textContent = titles[view][1];
  if (view === "dashboard") void loadDashboard();
  if (view === "orders") { void loadOrders(); void loadPosCatalog(); }
  if (view === "tables") void loadTables();
  if (view === "inventory") void loadInventory();
  if (view === "reservations") void loadReservations();
  if (view === "delivery") void loadDelivery();
  if (view === "reports") void loadReports();
  if (view === "expenses") void loadExpenses();
  if (view === "feedback") void loadFeedback();
  if (view === "content") void loadContentPages();
  if (view === "orders") void loadCashShift();
  if (view === "kitchen") void loadKitchen();
  if (view === "menu") void loadMenuAdmin();
  if (view === "settings") void loadSettings();
  if (view === "staff") void loadStaff();
  if (view === "audit") void loadAudit();
}

function contentSectionRow(section = {}) {
  return `<article class="content-edit-row" data-content-section><div class="content-row-heading"><span>Section</span><button type="button" class="small-link" data-content-remove>Remove</button></div><label>Heading<input data-section-heading maxlength="120" value="${esc(section.heading || "")}" required></label><label>Text<textarea data-section-body rows="4" maxlength="2000" required>${esc(section.body || "")}</textarea></label></article>`;
}

function contentImageRow(image = {}) {
  return `<article class="content-edit-row" data-content-image><div class="content-row-heading"><span>Image</span><button type="button" class="small-link" data-content-remove>Remove</button></div><label>Image path or HTTPS URL<input data-image-src maxlength="500" value="${esc(image.src || "")}" required placeholder="/assets/gallery/restaurant.jpg"></label><label>Alternative text<input data-image-alt maxlength="180" value="${esc(image.alt || "")}" required></label><label>Caption <span class="optional">Optional</span><input data-image-caption maxlength="180" value="${esc(image.caption || "")}"></label><label class="check-row"><input data-image-rights type="checkbox" ${image.rightsConfirmed ? "checked" : ""} required><span>I have permission to publish this image.</span></label></article>`;
}

function renderContentPageList() {
  const root = $("#content-page-list");
  if (!contentPages.length) {
    root.innerHTML = '<p class="muted-note">No editable pages are available.</p>';
    return;
  }
  root.innerHTML = contentPages.map((page) => `<button type="button" class="content-page-choice${selectedContentSlug === page.slug ? " active" : ""}" data-content-select="${esc(page.slug)}"><span><strong>${esc(page.title)}</strong><small>/${esc(page.slug)}</small></span><em class="content-state ${page.status === "PUBLISHED" && page.ownerReviewed ? "is-published" : ""}">${page.status === "PUBLISHED" && page.ownerReviewed ? "Published" : "Draft"}</em></button>`).join("");
}

function selectContentPage(slug) {
  const page = contentPages.find((candidate) => candidate.slug === slug);
  if (!page) return;
  selectedContentSlug = slug;
  const form = $("#content-page-form");
  form.hidden = false;
  $("#content-empty-state").hidden = true;
  $("#content-edit-title").textContent = page.title;
  $("#content-edit-status").textContent = page.status === "PUBLISHED" && page.ownerReviewed ? "Published" : "Draft";
  $("#content-edit-status").className = `status-pill${page.status === "PUBLISHED" && page.ownerReviewed ? " status-ready" : ""}`;
  form.dataset.version = String(page.version);
  form.elements.title.value = page.title;
  form.elements.eyebrow.value = page.eyebrow;
  form.elements.summary.value = page.summary;
  form.elements.metaDescription.value = page.metaDescription;
  form.elements.ownerReviewed.checked = page.ownerReviewed;
  const readOnly = page.status === "PUBLISHED" && !["OWNER", "ADMIN"].includes(currentUser?.role);
  if (!["OWNER", "ADMIN"].includes(currentUser?.role)) $("#content-publish").hidden = true;
  $("#content-section-rows").innerHTML = (page.sections || []).map(contentSectionRow).join("");
  $("#content-gallery-rows").innerHTML = (page.gallery || []).map(contentImageRow).join("");
  form.querySelectorAll("input, textarea, button").forEach((control) => { control.disabled = readOnly; });
  setMessage("#content-save-message", readOnly ? "Published pages are read-only for managers. Ask an owner or administrator to make changes." : "");
  renderContentPageList();
}

async function loadContentPages() {
  try {
    const result = await api("/api/v1/staff/content/pages");
    contentPages = result.pages || [];
    renderContentPageList();
    if (selectedContentSlug && contentPages.some((page) => page.slug === selectedContentSlug)) selectContentPage(selectedContentSlug);
    else if (contentPages.length) selectContentPage(contentPages[0].slug);
  } catch (error) { showToast(error.message); }
}

async function saveContentPage(status) {
  const form = $("#content-page-form");
  if (!form.reportValidity() || !selectedContentSlug) return;
  const sectionRows = $$("[data-content-section]", $("#content-section-rows"));
  const imageRows = $$("[data-content-image]", $("#content-gallery-rows"));
  if (sectionRows.length > 10 || imageRows.length > 12) {
    setMessage("#content-save-message", "A page can have up to 10 text sections and 12 images.", true);
    return;
  }
  const existingPage = contentPages.find((page) => page.slug === selectedContentSlug);
  if (status === "DRAFT" && existingPage?.status === "PUBLISHED" && !confirm("This page is currently live. Saving it as a draft will remove it from the public website. Continue?")) return;
  const body = {
    version: Number(form.dataset.version),
    title: form.elements.title.value,
    eyebrow: form.elements.eyebrow.value,
    summary: form.elements.summary.value,
    metaDescription: form.elements.metaDescription.value,
    sections: sectionRows.map((row) => ({ heading: $("[data-section-heading]", row).value, body: $("[data-section-body]", row).value })),
    gallery: imageRows.map((row) => ({ src: $("[data-image-src]", row).value, alt: $("[data-image-alt]", row).value, caption: $("[data-image-caption]", row).value, rightsConfirmed: $("[data-image-rights]", row).checked })),
    status,
    ownerReviewed: form.elements.ownerReviewed.checked
  };
  const buttons = [$("#content-save-draft"), $("#content-publish")];
  buttons.forEach((button) => { button.disabled = true; });
  setMessage("#content-save-message", status === "PUBLISHED" ? "Publishing page…" : "Saving draft…");
  try {
    const result = await api(`/api/v1/staff/content/pages/${encodeURIComponent(selectedContentSlug)}`, { method: "PUT", body: JSON.stringify(body) });
    contentPages = contentPages.map((page) => page.slug === result.page.slug ? result.page : page);
    selectContentPage(result.page.slug);
    setMessage("#content-save-message", status === "PUBLISHED" ? "Page published on the public website." : "Draft saved. It is not visible to customers.");
  } catch (error) { setMessage("#content-save-message", error.message, true); }
  finally { buttons.forEach((button) => { button.disabled = false; }); }
}

function addContentRow(container, renderer) {
  const root = $(container);
  if (root.children.length >= (container === "#content-section-rows" ? 10 : 12)) {
    showToast(container === "#content-section-rows" ? "A page can have up to 10 sections." : "A page can have up to 12 images.");
    return;
  }
  root.insertAdjacentHTML("beforeend", renderer());
}

function refreshClock() {
  $("#current-time").textContent = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date()) + " · IST";
}

function businessDate(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function updateCsvExportLink(selector, endpoint, form) {
  const query = new URLSearchParams({ from: form.elements.from.value, to: form.elements.to.value });
  $(selector).href = `${endpoint}?${query.toString()}`;
}

async function loadReports() {
  const form = $("#reports-form");
  if (!form.elements.from.value || !form.elements.to.value) {
    const today = new Date();
    form.elements.to.value = businessDate(today);
    form.elements.from.value = businessDate(new Date(today.getTime() - 6 * 86_400_000));
  }
  updateCsvExportLink("#sales-report-export", "/api/v1/staff/reports/sales.csv", form);
  updateCsvExportLink("#refund-report-export", "/api/v1/staff/reports/refunds.csv", form);
  try {
    const query = new URLSearchParams({ from: form.elements.from.value, to: form.elements.to.value });
    salesReportState = await api(`/api/v1/staff/reports/sales?${query.toString()}`);
    renderSalesReport();
  } catch (error) {
    for (const selector of ["#report-summary", "#report-daily", "#report-order-types", "#report-channels", "#report-items", "#report-refunds"]) {
      $(selector).innerHTML = `<div class="empty-state">${esc(error.message)}</div>`;
    }
  }
}

async function loadExpenses() {
  const filterForm = $("#expenses-filter-form");
  if (!filterForm.elements.from.value || !filterForm.elements.to.value) {
    const today = new Date();
    filterForm.elements.to.value = businessDate(today);
    filterForm.elements.from.value = businessDate(new Date(today.getTime() - 29 * 86_400_000));
  }
  updateCsvExportLink("#expenses-export", "/api/v1/staff/expenses.csv", filterForm);
  const expenseForm = $("#expense-form");
  if (!expenseForm.elements.expenseDate.value) expenseForm.elements.expenseDate.value = businessDate(new Date());
  try {
    const query = new URLSearchParams({ from: filterForm.elements.from.value, to: filterForm.elements.to.value });
    expenseState = await api(`/api/v1/staff/expenses?${query.toString()}`);
    renderExpenses();
  } catch (error) { $("#expense-list").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; }
}

async function loadFeedback() {
  const list = $("#feedback-list");
  list.innerHTML = `<div class="inventory-empty">Loading customer feedback…</div>`;
  try {
    const result = await api("/api/v1/staff/feedback");
    list.innerHTML = result.feedback.length ? result.feedback.map((row) => `<article class="customer-feedback-row"><div class="customer-feedback-meta"><strong>${esc(row.displayCode)} · ${row.rating}/5</strong><time>${esc(dateTime(row.createdAt))}</time></div><p>${row.comment ? esc(row.comment) : "No note was included."}</p></article>`).join("") : `<div class="inventory-empty">No customer feedback has been submitted yet.</div>`;
  } catch (error) {
    list.innerHTML = `<div class="inventory-empty">${esc(error.message)}</div>`;
  }
}

function renderExpenses() {
  if (!expenseState) return;
  const { expenses, summary } = expenseState;
  $("#expense-total").textContent = `${money(summary.totalPaise)} · ${summary.count} records`;
  const suffix = summary.truncated ? `<p class="expense-note">Showing the latest 500 entries in this date range.</p>` : "";
  $("#expense-list").innerHTML = expenses.length
    ? expenses.map((expense) => `<article class="expense-row"><div><strong>${esc(expense.category)}</strong><span>${esc(expense.expenseDate)} · ${esc(expense.paymentMethod)}${expense.reference ? ` · ${esc(expense.reference)}` : ""}</span><small>${esc(expense.description)} · Recorded by ${esc(expense.recordedBy)}</small></div><b>${money(expense.amountPaise)}</b></article>`).join("") + suffix
    : `<div class="empty-state">No recorded expenses in this period.</div>`;
}

async function recordExpense(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  setMessage("#expense-message", "Saving expense record…");
  try {
    const result = await api("/api/v1/staff/expenses", {
      method: "POST", headers: { "Idempotency-Key": expenseRequestKey },
      body: JSON.stringify({
        category: data.get("category"), description: data.get("description"),
        amountPaise: poundsToPaise(data.get("amount"), "Expense amount"),
        paymentMethod: data.get("paymentMethod"), expenseDate: data.get("expenseDate"), reference: data.get("reference")
      })
    });
    expenseRequestKey = `expense-${crypto.randomUUID()}`;
    form.reset();
    form.elements.expenseDate.value = businessDate(new Date());
    setMessage("#expense-message", result.duplicate ? "This expense request was already recorded." : "Expense recorded and audited.");
    await loadExpenses();
  } catch (error) { setMessage("#expense-message", error.message, true); }
  finally { button.disabled = false; }
}

function renderSalesReport() {
  if (!salesReportState) return;
  const report = salesReportState;
  const cards = [
    ["Gross cash payments", money(report.summary.collectedPaise)],
    ["Cash refunds recorded", money(report.summary.refundedPaise)],
    ["Net collections after refunds", money(report.summary.netCollectedPaise)],
    ["Expenses recorded", money(report.summary.expensePaise)],
    ["Net collections less expenses", money(report.summary.collectionsLessExpensesPaise)],
    ["Payment records", report.summary.paymentCount],
    ["Completed with captured payment", report.summary.completedPaidOrders],
    ["Currently pending", report.summary.pendingOrders],
    ["Cancelled", report.summary.cancelledOrders]
  ];
  $("#report-summary").innerHTML = cards.map(([label, value]) => `<article class="metric-card"><span class="metric-label">${esc(label)}</span><strong class="metric-value ${typeof value === "string" ? "currency" : ""}">${esc(value)}</strong></article>`).join("");
  const renderRows = (selector, rows, makeContent, empty) => {
    $(selector).innerHTML = rows.length ? rows.map(makeContent).join("") : `<div class="report-empty">${esc(empty)}</div>`;
  };
  renderRows("#report-daily", report.daily, (row) => `<div class="report-row"><strong>${esc(row.date)}</strong><span>${esc(row.orders)} orders</span><span>${esc(row.cancelledOrders)} cancelled</span></div>`, "No orders in this period.");
  renderRows("#report-order-types", report.orderTypes, (row) => `<div class="report-row"><strong>${esc(row.orderType.replaceAll("_", " "))}</strong><span>${esc(row.paidOrders)} paid orders</span><b>${money(row.collectedPaise)}</b></div>`, "No payments in this period.");
  renderRows("#report-channels", report.channels, (row) => `<div class="report-row"><strong>${esc(row.source)}</strong><span>${esc(row.paidOrders)} paid orders</span><b>${money(row.collectedPaise)}</b></div>`, "No payments in this period.");
  renderRows("#report-items", report.topItems, (row) => `<div class="report-row"><strong>${esc(row.name)}</strong><span>${esc(row.quantity)} sold</span><b>${money(row.salesPaise)}</b></div>`, "No paid items in this period.");
  renderRows("#report-refunds", report.refunds, (row) => `<div class="report-row"><strong>${esc(row.displayCode)} · ${money(row.amountPaise)}</strong><span>${esc(row.reason)} · ${esc(row.recordedBy)} · ${dateTime(row.createdAt)}${row.reference ? ` · ${esc(row.reference)}` : ""}</span></div>`, "No cash refunds in this period.");
}

async function loadDashboard() {
  refreshClock();
  try {
    const [metrics, orderResult] = await Promise.all([
      api("/api/v1/staff/dashboard"),
      api("/api/v1/staff/orders?status=ALL")
    ]);
    const cards = [
      ["Pending orders", metrics.pending], ["In preparation", metrics.preparing], ["Ready to serve", metrics.ready],
      ["Completed today", metrics.completedToday], ["Net counter cash today", money(metrics.collectedTodayPaise)]
    ];
    $("#metrics-grid").innerHTML = cards.map(([label, value]) => `<article class="metric-card"><span class="metric-label">${esc(label)}</span><strong class="metric-value ${typeof value === "string" ? "currency" : ""}">${esc(value)}</strong></article>`).join("");
    const recent = orderResult.orders.slice(0, 7);
    $("#recent-orders").innerHTML = recent.length ? recent.map((order) => `<div class="recent-order-row"><div><span class="recent-code">${esc(order.displayCode)}</span><div class="recent-meta">${esc(order.source)} · ${esc(order.status)} · ${dateTime(order.createdAt)}</div></div><span class="recent-total">${money(order.totalPaise)}</span></div>`).join("") : `<div class="empty-state">No orders have been recorded yet.</div>`;
  } catch (error) { showGlobalMessage(error.message); }
}

function showGlobalMessage(message) {
  const node = $("#global-message");
  node.hidden = false;
  node.textContent = message;
}

function clearGlobalMessage() { const node = $("#global-message"); node.hidden = true; node.textContent = ""; }

function renderOrders(orders) {
  const root = $("#orders-list");
  if (!orders.length) {
    root.innerHTML = `<div class="empty-state">No orders in this view. New website orders and staff-entered orders will appear here.</div>`;
    return;
  }
  root.innerHTML = orders.map((order) => {
    const statusClass = `status-${order.status.toLowerCase()}`;
    const actions = [];
    if (order.status === "PENDING" && ["OWNER", "ADMIN", "MANAGER", "CASHIER"].includes(currentUser.role)) {
      actions.push(`<button class="ops-button ops-button-gold" data-action="accept" data-id="${esc(order.id)}">Accept &amp; send to kitchen</button>`);
      actions.push(`<button class="ops-button ops-button-danger" data-action="reject" data-id="${esc(order.id)}">Reject order</button>`);
    }
    if (order.orderType !== "DELIVERY" && order.paymentStatus === "UNPAID" && order.status !== "CANCELLED" && order.status !== "COMPLETED" && ["OWNER", "ADMIN", "MANAGER", "CASHIER"].includes(currentUser.role)) {
      actions.push(`<button class="ops-button ops-button-outline" data-action="cash-payment" data-id="${esc(order.id)}">Record cash received</button>`);
    }
    if (order.orderType !== "DELIVERY" && order.refundablePaise > 0 && ["OWNER", "ADMIN", "MANAGER"].includes(currentUser.role)) {
      actions.push(`<button class="ops-button ops-button-danger" data-action="refund" data-id="${esc(order.id)}">Refund up to ${money(order.refundablePaise)}</button>`);
    }
    if (order.orderType !== "DELIVERY" && order.status === "READY" && order.paymentStatus === "PAID" && ["OWNER", "ADMIN", "MANAGER", "CASHIER", "WAITER"].includes(currentUser.role)) {
      actions.push(`<button class="ops-button ops-button-gold" data-action="complete" data-id="${esc(order.id)}">Complete order</button>`);
    }
    if (["OWNER", "ADMIN", "MANAGER", "CASHIER"].includes(currentUser.role)) {
      actions.push(`<a class="ops-button ops-button-outline" href="/receipt.html?orderId=${encodeURIComponent(order.id)}&amp;width=80" target="_blank" rel="noopener">Receipt preview · 80 mm</a>`);
      actions.push(`<a class="ops-button ops-button-outline" href="/receipt.html?orderId=${encodeURIComponent(order.id)}&amp;width=58" target="_blank" rel="noopener">Receipt preview · 58 mm</a>`);
    }
    const lines = order.items.map((item) => `<div class="order-line-row"><span>${esc(item.quantity)} × ${esc(item.nameEn)} · ${esc(item.variantNameEn)}${item.instructions ? `<br><em>${esc(item.instructions)}</em>` : ""}</span><span>${money(item.lineTotalPaise)}</span></div>`).join("");
    const deliveryDetail = order.orderType === "DELIVERY" ? `<p class="delivery-order-address">Deliver to: ${esc(order.deliveryAddress || "Address unavailable")}${order.deliveryPostalCode ? ` · PIN ${esc(order.deliveryPostalCode)}` : ""} · Manage cash collection and completion in Delivery.</p>` : "";
    return `<article class="order-card"><div class="order-card-head"><div><h2 class="order-heading-code">${esc(order.displayCode)}</h2><p class="order-subhead">${esc(order.source)} · ${esc(order.orderType.replace("_", " "))} · ${dateTime(order.createdAt)}</p></div><span class="status-pill ${statusClass}">${esc(order.status.replace("_", " "))}</span></div><div class="order-card-body"><div><div class="order-customer">${esc(order.customerName || "Walk-in order")}<span>${order.customerPhone ? esc(order.customerPhone) : "No contact supplied"}${order.customerNote ? ` · ${esc(order.customerNote)}` : ""}</span></div>${deliveryDetail}<div class="order-lines">${lines}</div></div><div class="order-totals"><span>Items ${money(order.subtotalPaise)}</span><span>Tax ${money(order.taxPaise)}</span><span>Packaging ${money(order.packagingPaise)}</span>${order.deliveryPaise ? `<span>Delivery ${money(order.deliveryPaise)}</span>` : ""}<strong>${money(order.totalPaise)}</strong><span>Payment ${esc(order.paymentStatus)}</span>${order.refundedPaise ? `<span>Refunded ${money(order.refundedPaise)}</span>` : ""}</div></div>${actions.length ? `<div class="order-card-actions">${actions.join("")}</div>` : ""}</article>`;
  }).join("");
  root.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => void handleOrderAction(button.dataset.action, button.dataset.id, button)));
}

async function loadOrders() {
  try {
    const result = await api(`/api/v1/staff/orders?status=${encodeURIComponent(currentOrderFilter)}`);
    renderOrders(result.orders);
    clearGlobalMessage();
  } catch (error) { $("#orders-list").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; }
}

async function handleOrderAction(action, orderId, button) {
  button.disabled = true;
  try {
    if (action === "reject") {
      const reason = prompt("Reason for rejecting this order:");
      if (!reason || !reason.trim()) { button.disabled = false; return; }
      await api(`/api/v1/staff/orders/${encodeURIComponent(orderId)}/reject`, { method: "POST", body: JSON.stringify({ reason: reason.trim() }) });
    } else if (action === "accept") {
      await api(`/api/v1/staff/orders/${encodeURIComponent(orderId)}/accept`, { method: "POST", body: JSON.stringify({}) });
    } else if (action === "cash-payment") {
      if (!confirm("Confirm that the full order amount was received in cash?")) { button.disabled = false; return; }
      await api(`/api/v1/staff/orders/${encodeURIComponent(orderId)}/cash-payment`, { method: "POST", body: JSON.stringify({}) });
    } else if (action === "refund") {
      let refundRequest = pendingRefundRequests.get(orderId);
      const refundStorageKey = `alaina-refund:${orderId}`;
      if (!refundRequest) {
        try {
          const stored = sessionStorage.getItem(refundStorageKey);
          if (stored) {
            const parsed = JSON.parse(stored);
            if (Number.isSafeInteger(parsed.amountPaise) && typeof parsed.reason === "string" && typeof parsed.key === "string") refundRequest = parsed;
          }
        } catch {}
      }
      if (!refundRequest) {
        const rawAmount = prompt("Enter the cash refund amount in rupees (up to the remaining balance shown on the order):");
        if (rawAmount === null) { button.disabled = false; return; }
        const match = rawAmount.trim().match(/^(\d+)(?:\.(\d{1,2}))?$/);
        if (!match) throw new Error("Enter a rupee amount with up to two decimal places.");
        const amountPaise = Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
        if (!Number.isSafeInteger(amountPaise) || amountPaise < 1) throw new Error("Refund amount must be at least ₹0.01.");
        const reason = prompt("Reason for refund (recorded in the audit log):");
        if (!reason || !reason.trim()) { button.disabled = false; return; }
        if (!confirm(`Confirm that ₹${(amountPaise / 100).toFixed(2)} has been physically paid back to the customer in cash?`)) { button.disabled = false; return; }
        refundRequest = { amountPaise, reason: reason.trim(), key: `cash-refund-${crypto.randomUUID()}` };
      }
      pendingRefundRequests.set(orderId, refundRequest);
      try { sessionStorage.setItem(refundStorageKey, JSON.stringify(refundRequest)); } catch {}
      await api(`/api/v1/staff/orders/${encodeURIComponent(orderId)}/refunds`, {
        method: "POST", headers: { "Idempotency-Key": refundRequest.key },
        body: JSON.stringify({ amountPaise: refundRequest.amountPaise, reason: refundRequest.reason })
      });
      pendingRefundRequests.delete(orderId);
      try { sessionStorage.removeItem(refundStorageKey); } catch {}
    } else if (action === "complete") {
      await api(`/api/v1/staff/orders/${encodeURIComponent(orderId)}/complete`, { method: "POST", body: JSON.stringify({}) });
    }
    showToast("Order updated.");
    await Promise.all([loadOrders(), loadDashboard()]);
  } catch (error) {
    if (action === "refund" && error.status >= 400 && error.status < 500) {
      pendingRefundRequests.delete(orderId);
      try { sessionStorage.removeItem(`alaina-refund:${orderId}`); } catch {}
    }
    showToast(error.message);
    button.disabled = false;
  }
}

async function loadPosCatalog(force = false) {
  try {
    if (!posCatalog || force) posCatalog = await api("/api/v1/staff/pos-menu");
    renderPosCatalog();
  } catch (error) { $("#pos-catalog").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; }
}

function renderPosCatalog() {
  const root = $("#pos-catalog");
  const products = (posCatalog?.categories || []).flatMap((category) => category.items)
    .flatMap((item) => item.variants.map((variant) => ({ item, variant })));
  if (!products.length) {
    root.innerHTML = `<div class="empty-state">No verified, available menu options are ready for sale. Publish approved menu entries first.</div>`;
    $("#pos-submit").disabled = true;
    return;
  }
  root.innerHTML = products.map(({ item, variant }) => {
    const quantity = posSelection.get(variant.id)?.quantity || 0;
    return `<button class="pos-product ${quantity ? "selected" : ""}" type="button" data-pos-variant="${esc(variant.id)}"><strong>${esc(item.nameEn)} · ${esc(variant.nameEn)}${quantity ? ` × ${quantity}` : ""}</strong><span>${money(variant.pricePaise)}</span></button>`;
  }).join("");
  root.querySelectorAll("[data-pos-variant]").forEach((button) => button.addEventListener("click", () => {
    const id = button.dataset.posVariant;
    const current = posSelection.get(id)?.quantity || 0;
    if (current >= 50) return showToast("Quantity limit is 50.");
    const product = products.find(({ variant }) => variant.id === id);
    posSelection.set(id, { variantId: id, quantity: current + 1, pricePaise: product.variant.pricePaise });
    renderPosCatalog();
    renderPosTotal();
  }));
  renderPosTotal();
}

function renderPosTotal() {
  const lines = [...posSelection.values()];
  const total = lines.reduce((sum, line) => sum + line.quantity * line.pricePaise, 0);
  const count = lines.reduce((sum, line) => sum + line.quantity, 0);
  $("#pos-count").textContent = count ? `${count} item${count === 1 ? "" : "s"} selected` : "No items selected";
  $("#pos-total").textContent = count ? `Items subtotal ${money(total)} · tax confirmed at submit` : "Choose menu items above";
  $("#pos-submit").disabled = count === 0 || !canUseCashierPos();
}

function canUseCashierPos() {
  return currentUser?.role !== "CASHIER" || Boolean(cashShiftState.shift?.status === "OPEN");
}

function renderCashShift() {
  const shift = cashShiftState.shift;
  const openForm = $("#cash-shift-open-form");
  const controls = $("#cash-shift-controls");
  openForm.hidden = Boolean(shift);
  controls.hidden = !shift;
  $("#cash-shift-status").textContent = shift
    ? `Open · ${shift.userName} · since ${dateTime(shift.openedAt)} · current expected ${money(shift.expectedCashPaise)}`
    : "No active cash shift for this account. Cashiers must open a shift before billing.";
  if (shift) {
    $("#cash-shift-metrics").innerHTML = `<div class="inventory-summary-card"><span>Opening float</span><strong>${money(shift.openingCashPaise)}</strong></div><div class="inventory-summary-card"><span>Expected drawer cash</span><strong>${money(shift.expectedCashPaise)}</strong></div><div class="inventory-summary-card"><span>Cash payments</span><strong>${shift.cashPaymentCount}</strong></div>`;
  }
  const history = $("#cash-shift-history");
  if (history) {
    history.innerHTML = cashShiftState.shifts.length ? cashShiftState.shifts.map((row) => `<div class="cash-shift-history-row"><div><strong>${esc(row.userName)} · ${esc(row.status)}</strong><span>${esc(dateTime(row.openedAt))}${row.closedAt ? ` to ${esc(dateTime(row.closedAt))}` : " · active"}</span></div><div><strong>Expected ${money(row.expectedCashPaise)}</strong><span>Counted ${row.countedCashPaise === null ? "—" : money(row.countedCashPaise)} · Variance ${row.variancePaise === null ? "—" : money(row.variancePaise)}</span></div>${row.status === "OPEN" ? `<button type="button" class="small-link" data-cash-shift-admin-close="${esc(row.id)}">Close shift</button>` : ""}</div>`).join("") : `<div class="inventory-empty">No cash shifts recorded yet.</div>`;
  }
  renderPosTotal();
}

async function loadCashShift() {
  try {
    const manager = ["OWNER", "ADMIN", "MANAGER"].includes(currentUser?.role);
    const [current, history] = await Promise.all([
      api("/api/v1/staff/cash-shifts/current"),
      manager ? api("/api/v1/staff/cash-shifts") : Promise.resolve({ shifts: [] })
    ]);
    cashShiftState = { shift: current.shift, shifts: history.shifts };
    renderCashShift();
  } catch (error) {
    $("#cash-shift-status").textContent = error.message;
  }
}

async function openCashShift(event) {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const openingCashPaise = poundsToPaise(form.elements.openingCashRupees.value, "Opening cash");
    const result = await api("/api/v1/staff/cash-shifts/open", { method: "POST", body: JSON.stringify({ openingCashPaise }) });
    setMessage("#cash-shift-message", result.duplicate ? "An active shift already exists; its opening float was kept." : "Cash shift opened.");
    await loadCashShift();
  } catch (error) { setMessage("#cash-shift-message", error.message, true); }
}

async function recordCashShiftMovementFromForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const shiftId = cashShiftState.shift?.id;
  if (!shiftId) return;
  try {
    const result = await api(`/api/v1/staff/cash-shifts/${encodeURIComponent(shiftId)}/movements`, {
      method: "POST", headers: { "Idempotency-Key": cashShiftMovementKey },
      body: JSON.stringify({ type: form.elements.type.value, amountPaise: poundsToPaise(form.elements.amountRupees.value, "Cash movement"), note: form.elements.note.value })
    });
    cashShiftMovementKey = `cash-shift-movement-${crypto.randomUUID()}`;
    form.reset();
    setMessage("#cash-shift-message", result.duplicate ? "Cash movement was already recorded." : "Cash movement recorded.");
    await loadCashShift();
  } catch (error) { setMessage("#cash-shift-message", error.message, true); }
}

async function closeCashShiftFromForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const shiftId = cashShiftState.shift?.id;
  if (!shiftId) return;
  if (!confirm("Close this shift using the counted drawer cash? The variance will be saved in the audit history.")) return;
  try {
    const result = await api(`/api/v1/staff/cash-shifts/${encodeURIComponent(shiftId)}/close`, {
      method: "POST", body: JSON.stringify({ countedCashPaise: poundsToPaise(form.elements.countedCashRupees.value, "Counted drawer cash"), note: form.elements.note.value })
    });
    setMessage("#cash-shift-message", `Shift closed. Variance: ${money(result.shift.variancePaise)}.`);
    await loadCashShift();
  } catch (error) { setMessage("#cash-shift-message", error.message, true); }
}

async function closeCashShiftFromHistory(button) {
  const shift = cashShiftState.shifts.find((row) => row.id === button.dataset.cashShiftAdminClose);
  if (!shift) return;
  const rawCount = prompt(`Counted drawer cash for ${shift.userName}. Expected ${money(shift.expectedCashPaise)}:`, (shift.expectedCashPaise / 100).toFixed(2));
  if (rawCount === null) return;
  try {
    const result = await api(`/api/v1/staff/cash-shifts/${encodeURIComponent(shift.id)}/close`, { method: "POST", body: JSON.stringify({ countedCashPaise: poundsToPaise(rawCount, "Counted drawer cash"), note: "Manager closed shift" }) });
    showToast(`Shift closed. Variance: ${money(result.shift.variancePaise)}.`);
    await loadCashShift();
  } catch (error) { showToast(error.message); }
}

async function createPosOrder(event) {
  event.preventDefault();
  const lines = [...posSelection.values()];
  if (!lines.length) return;
  if (!canUseCashierPos()) { setMessage("#pos-message", "Open a cash shift before creating cashier POS orders.", true); return; }
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = $("#pos-submit");
  button.disabled = true;
  setMessage("#pos-message", "Saving order and kitchen ticket…");
  try {
    const result = await api("/api/v1/staff/orders", {
      method: "POST",
      headers: { "Idempotency-Key": posIdempotencyKey },
      body: JSON.stringify({
        orderType: data.get("orderType"),
        customerName: data.get("customerName"),
        customerPhone: data.get("customerPhone"),
        items: lines.map(({ variantId, quantity }) => ({ variantId, quantity }))
      })
    });
    if (result.order.paymentStatus !== "PAID") {
      try {
        await api(`/api/v1/staff/orders/${encodeURIComponent(result.order.id)}/cash-payment`, { method: "POST", body: JSON.stringify({}) });
      } catch (paymentError) {
        setMessage("#pos-message", `Order ${result.order.displayCode} was saved. Cash collection still needs to be recorded: ${paymentError.message}`, true);
        return;
      }
    }
    setMessage("#pos-message", `Order ${result.order.displayCode} saved and marked paid in cash. Fiscal invoice generation is not configured in this release.`);
    posSelection.clear();
    posIdempotencyKey = crypto.randomUUID();
    form.reset();
    await Promise.all([loadOrders(), loadDashboard(), loadKitchen()]);
    renderPosCatalog();
  } catch (error) {
    setMessage("#pos-message", error.message, true);
  } finally { button.disabled = posSelection.size === 0 || !canUseCashierPos(); }
}

async function loadKitchen() {
  try {
    const result = await api("/api/v1/staff/kitchen/tickets");
    renderKitchen(result.tickets);
  } catch (error) { $("#kitchen-list").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; }
}

function renderKitchen(tickets) {
  const root = $("#kitchen-list");
  if (!tickets.length) {
    root.innerHTML = `<div class="empty-state">No open kitchen tickets. Accepted orders will route here by the item's configured station.</div>`;
    return;
  }
  root.innerHTML = tickets.map((ticket) => `<article class="kitchen-ticket"><div class="kitchen-ticket-head"><h2>${esc(ticket.orderCode)}</h2><span>${esc(ticket.orderType.replace("_", " "))} · ${dateTime(ticket.createdAt)}</span></div>${ticket.items.map((item) => `<div class="kitchen-item"><div class="kitchen-item-top"><h3>${esc(item.quantity)} × ${esc(item.nameEn)}<span>${esc(item.variantNameEn)} · ${esc(item.nameHi || "Hindi name unavailable")}</span></h3><span class="kitchen-qty">${esc(item.status)}</span></div>${item.instructions ? `<p class="kitchen-instructions">${esc(item.instructions)}</p>` : ""}<p class="kitchen-station">${esc(item.station)}</p><div class="kitchen-actions"><button class="ops-button ops-button-outline" data-kitchen-item="${esc(item.id)}" data-next-status="${item.status === "NEW" ? "COOKING" : "READY"}">${item.status === "NEW" ? "Start cooking" : "Mark ready"}</button></div></div>`).join("")}</article>`).join("");
  root.querySelectorAll("[data-kitchen-item]").forEach((button) => button.addEventListener("click", () => void advanceKitchenItem(button)));
}

async function advanceKitchenItem(button) {
  button.disabled = true;
  try {
    await api(`/api/v1/staff/kitchen/items/${encodeURIComponent(button.dataset.kitchenItem)}`, { method: "PATCH", body: JSON.stringify({ status: button.dataset.nextStatus }) });
    await Promise.all([loadKitchen(), loadOrders(), loadDashboard()]);
  } catch (error) { showToast(error.message); button.disabled = false; }
}

async function loadMenuAdmin(force = false) {
  try {
    if (!adminCatalog || force) adminCatalog = await api("/api/v1/staff/menu");
    renderMenuAdmin();
  } catch (error) { $("#admin-menu-list").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; }
}

function renderMenuAdmin() {
  if (!adminCatalog) return;
  $("#menu-count").textContent = `${adminCatalog.items.length} rows · draft source`;
  const query = $("#admin-menu-search").value.trim().toLocaleLowerCase();
  const items = adminCatalog.items.filter((item) => `${item.sku} ${item.nameEn} ${item.nameHi || ""} ${item.categoryNameEn}`.toLocaleLowerCase().includes(query));
  $("#admin-menu-list").innerHTML = items.map((item) => {
    const status = item.requiresClarification ? "Clarify dish" : item.published ? item.available ? "Published · available" : "Published · paused" : "Draft";
    return `<button type="button" class="admin-menu-row ${selectedItemSku === item.sku ? "selected" : ""}" data-sku="${esc(item.sku)}"><span><strong>${esc(item.nameEn)}</strong><small>${esc(item.sku)} · ${esc(item.categoryNameEn)}</small></span><span class="row-state">${esc(status)}</span></button>`;
  }).join("") || `<div class="empty-state">No dishes match this filter.</div>`;
  $("#admin-menu-list").querySelectorAll("[data-sku]").forEach((button) => button.addEventListener("click", () => {
    selectedItemSku = button.dataset.sku;
    renderMenuAdmin();
    renderItemEditor(adminCatalog.items.find((item) => item.sku === selectedItemSku));
  }));
  const select = $("#category-select");
  const previous = selectedCategoryId || select.value;
  select.innerHTML = adminCatalog.categories.map((category) => `<option value="${esc(category.id)}">${esc(category.nameEn)} · ${category.itemCount} rows</option>`).join("");
  if (previous && adminCatalog.categories.some((category) => category.id === previous)) select.value = previous;
  selectedCategoryId = select.value || null;
  renderCategoryEditor();
  if (selectedItemSku) renderItemEditor(adminCatalog.items.find((item) => item.sku === selectedItemSku));
}

function renderCategoryEditor() {
  const category = adminCatalog?.categories.find((entry) => entry.id === $("#category-select").value);
  if (!category) return;
  selectedCategoryId = category.id;
  $("#category-name-en").value = category.nameEn || "";
  $("#category-name-hi").value = category.nameHi || "";
  $("#category-source-verified").checked = Boolean(category.sourceVerified);
  $("#category-published").checked = Boolean(category.published);
  $("#category-save-message").textContent = `Source heading: ${category.sourceNameEn}`;
}

function renderItemEditor(item) {
  const form = $("#menu-item-form");
  if (!item) { form.hidden = true; $("#menu-edit-title").textContent = "Select a dish"; return; }
  form.hidden = false;
  $("#menu-edit-title").textContent = item.nameEn;
  $("#edit-item-status").textContent = item.requiresClarification ? "Clarify" : item.published ? item.available ? "For sale" : "Paused" : "Draft";
  $("#edit-item-status").className = `status-pill ${item.published ? item.available ? "status-ready" : "" : ""}`;
  $("#source-name").textContent = `SKU ${item.sku} · Original text: ${item.sourceNameEn}${item.requiresClarification ? " · The supplied brief flags this dish name for confirmation." : ""}`;
  form.elements.nameEn.value = item.nameEn || "";
  form.elements.nameHi.value = item.nameHi || "";
  form.elements.description.value = item.description || "";
  form.elements.dietaryClass.value = item.dietaryClass || "UNKNOWN";
  form.elements.kitchenStation.value = item.kitchenStation || "";
  form.elements.sourceVerified.checked = Boolean(item.sourceVerified);
  form.elements.published.checked = Boolean(item.published);
  form.elements.available.checked = Boolean(item.available);
  $("#clarification-check").hidden = !item.requiresClarification;
  form.elements.resolveClarification.checked = false;
  $("#item-save-message").textContent = "";
  renderVariantRows(item.variants);
}

function renderVariantRows(variants) {
  $("#variant-rows").innerHTML = variants.map((variant) => variantRow(variant)).join("") || `<p class="muted-note">No price options. Add a verified option after checking the source menu.</p>`;
}

function variantRow(variant = {}) {
  return `<div class="variant-row" data-variant-row><label>English label<input data-variant-en maxlength="80" value="${esc(variant.nameEn || "")}" placeholder="Verified size"></label><label>Hindi label<input data-variant-hi maxlength="80" lang="hi" value="${esc(variant.nameHi || "")}" placeholder="आकार"></label><label>Price ₹<input data-variant-price type="number" min="0.01" step="0.01" value="${variant.pricePaise != null ? esc((Number(variant.pricePaise) / 100).toFixed(2)) : ""}" placeholder="0.00"></label><input type="checkbox" class="variant-active" data-variant-active aria-label="Enable this variant" ${variant.active ? "checked" : ""}><button type="button" class="variant-remove" data-remove-variant aria-label="Remove price option">×</button><small class="source-price">Source listed: ${money(variant.sourcePricePaise ?? variant.pricePaise ?? 0)} · existing order prices remain unchanged</small><input type="hidden" data-variant-id value="${esc(variant.id || "")}"></div>`;
}

function readVariantRows() {
  return $$("[data-variant-row]", $("#variant-rows")).map((row) => ({
    id: row.querySelector("[data-variant-id]").value || undefined,
    nameEn: row.querySelector("[data-variant-en]").value,
    nameHi: row.querySelector("[data-variant-hi]").value,
    pricePaise: poundsToPaise(row.querySelector("[data-variant-price]").value, "Variant price"),
    active: row.querySelector("[data-variant-active]").checked
  }));
}

async function saveVariants() {
  if (!selectedItemSku) return;
  const button = $("#save-variants");
  button.disabled = true;
  setMessage("#item-save-message", "Saving price options…");
  try {
    const variants = readVariantRows();
    await api(`/api/v1/staff/menu/items/${encodeURIComponent(selectedItemSku)}/variants`, {
      method: "PUT", body: JSON.stringify({ variants, published: $("#menu-item-form").elements.published.checked })
    });
    await loadMenuAdmin(true);
    await loadPosCatalog(true);
    setMessage("#item-save-message", "Price options saved. Source amounts remain recorded for review.");
  } catch (error) { setMessage("#item-save-message", error.message, true); }
  finally { button.disabled = false; }
}

async function saveMenuItem(event) {
  event.preventDefault();
  if (!selectedItemSku) return;
  const form = event.currentTarget;
  const item = adminCatalog.items.find((entry) => entry.sku === selectedItemSku);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  setMessage("#item-save-message", "Saving dish details…");
  try {
    await api(`/api/v1/staff/menu/items/${encodeURIComponent(selectedItemSku)}`, {
      method: "PATCH",
      body: JSON.stringify({
        nameEn: form.elements.nameEn.value,
        nameHi: form.elements.nameHi.value,
        description: form.elements.description.value,
        dietaryClass: form.elements.dietaryClass.value,
        kitchenStation: form.elements.kitchenStation.value,
        sourceVerified: form.elements.sourceVerified.checked,
        resolveClarification: form.elements.resolveClarification.checked,
        published: form.elements.published.checked,
        available: form.elements.available.checked
      })
    });
    await loadMenuAdmin(true);
    await loadPosCatalog(true);
    setMessage("#item-save-message", item?.requiresClarification && form.elements.resolveClarification.checked ? "Dish saved; the unresolved source flag is cleared in the audit log." : "Dish saved.");
  } catch (error) { setMessage("#item-save-message", error.message, true); }
  finally { button.disabled = false; }
}

async function saveCategory() {
  const categoryId = $("#category-select").value;
  if (!categoryId) return;
  const button = $("#save-category");
  button.disabled = true;
  setMessage("#category-save-message", "Saving category…");
  try {
    await api(`/api/v1/staff/menu/categories/${encodeURIComponent(categoryId)}`, {
      method: "PATCH",
      body: JSON.stringify({
        nameEn: $("#category-name-en").value,
        nameHi: $("#category-name-hi").value,
        sourceVerified: $("#category-source-verified").checked,
        published: $("#category-published").checked
      })
    });
    await loadMenuAdmin(true);
    await loadPosCatalog(true);
    setMessage("#category-save-message", "Category saved.");
  } catch (error) { setMessage("#category-save-message", error.message, true); }
  finally { button.disabled = false; }
}

async function loadSettings() {
  try {
    const settings = await api("/api/v1/staff/settings");
    const form = $("#settings-form");
    form.elements.outletName.value = settings.outlet_name || "";
    form.elements.address.value = settings.address || "";
    form.elements.phone.value = settings.phone || "";
    form.elements.acceptingOrders.checked = settings.accepting_orders;
    form.elements.confirmTaxConfiguration.checked = settings.tax_configured;
    form.elements.uniformTax.checked = settings.uniform_tax_confirmed;
    form.elements.taxPercent.value = settings.tax_basis_points == null ? "" : (Number(settings.tax_basis_points) / 100).toFixed(2);
    form.elements.taxInclusive.checked = Boolean(settings.tax_inclusive);
    form.elements.confirmPackagingTaxTreatment.checked = Boolean(settings.packaging_tax_configured);
    form.elements.packagingTaxable.checked = Boolean(settings.packaging_taxable);
    form.elements.confirmDeliveryTaxTreatment.checked = Boolean(settings.delivery_tax_configured);
    form.elements.deliveryTaxable.checked = Boolean(settings.delivery_taxable);
    form.elements.minimumOrder.value = (Number(settings.minimum_order_paise) / 100).toFixed(2);
    form.elements.packagingFee.value = (Number(settings.packaging_fee_paise) / 100).toFixed(2);
    for (const checkbox of $$('input[name="enabledOrderTypes"]', form)) checkbox.checked = settings.enabled_order_types.includes(checkbox.value);
  } catch (error) { setMessage("#settings-message", error.message, true); }
}

async function saveSettings(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  setMessage("#settings-message", "Saving outlet configuration…");
  try {
    const taxPercent = data.get("taxPercent");
    const taxBasisPoints = taxPercent === "" ? null : Math.round(Number(taxPercent) * 100);
    if (taxPercent !== "" && (!Number.isFinite(Number(taxPercent)) || Number(taxPercent) < 0 || Number(taxPercent) > 100)) throw new Error("Tax rate must be between 0 and 100 percent.");
    await api("/api/v1/staff/settings", {
      method: "PUT",
      body: JSON.stringify({
        outletName: data.get("outletName"), address: data.get("address"), phone: data.get("phone"),
        acceptingOrders: data.has("acceptingOrders"),
        enabledOrderTypes: data.getAll("enabledOrderTypes"),
        confirmTaxConfiguration: data.has("confirmTaxConfiguration"), uniformTax: data.has("uniformTax"),
        taxBasisPoints, taxInclusive: data.has("taxInclusive"),
        confirmPackagingTaxTreatment: data.has("confirmPackagingTaxTreatment"), packagingTaxable: data.has("packagingTaxable"),
        confirmDeliveryTaxTreatment: data.has("confirmDeliveryTaxTreatment"), deliveryTaxable: data.has("deliveryTaxable"),
        minimumOrderPaise: poundsToPaise(data.get("minimumOrder") || "0", "Minimum order"),
        packagingFeePaise: poundsToPaise(data.get("packagingFee") || "0", "Packaging fee")
      })
    });
    setMessage("#settings-message", "Outlet settings saved. Online orders are open only if all required checks passed.");
  } catch (error) { setMessage("#settings-message", error.message, true); }
  finally { button.disabled = false; }
}

async function loadStaff() {
  try {
    const result = await api("/api/v1/staff/users");
    $("#staff-list").innerHTML = result.users.map((user) => `<div class="staff-row"><div class="staff-row-main"><strong>${esc(user.display_name)} · ${esc(user.role)}</strong><small>${esc(user.username)} · ${user.active ? "Active" : "Inactive"}</small></div>${user.active && user.role !== "OWNER" ? `<button type="button" class="ops-button ops-button-danger" data-deactivate-user="${esc(user.id)}">Deactivate</button>` : ""}</div>`).join("");
    $("#staff-list").querySelectorAll("[data-deactivate-user]").forEach((button) => button.addEventListener("click", () => void deactivateStaff(button)));
  } catch (error) { $("#staff-list").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; }
}

async function deactivateStaff(button) {
  if (!confirm("Deactivate this staff account and revoke its active sessions?")) return;
  button.disabled = true;
  try {
    await api(`/api/v1/staff/users/${encodeURIComponent(button.dataset.deactivateUser)}/deactivate`, { method: "POST", body: JSON.stringify({}) });
    await loadStaff();
  } catch (error) { showToast(error.message); button.disabled = false; }
}

async function createStaff(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  setMessage("#staff-message", "Creating staff account…");
  try {
    const result = await api("/api/v1/staff/users", {
      method: "POST",
      body: JSON.stringify({ displayName: data.get("displayName"), username: data.get("username"), role: data.get("role"), password: data.get("password") })
    });
    form.reset();
    setMessage("#staff-message", `Account for ${result.user.username} created. Share the temporary password privately.`);
    await loadStaff();
  } catch (error) { setMessage("#staff-message", error.message, true); }
  finally { button.disabled = false; }
}

async function loadAudit() {
  try {
    const result = await api("/api/v1/staff/audit");
    $("#audit-list").innerHTML = result.entries.length ? result.entries.map((entry) => `<div class="audit-row"><div class="audit-row-main"><strong>${esc(entry.action.replaceAll("_", " "))}</strong><small>${esc(entry.entity_type)} · ${esc(entry.entity_id)}${entry.details?.reason ? ` · ${esc(entry.details.reason)}` : ""}</small></div><span class="audit-time">${dateTime(entry.created_at)}</span></div>`).join("") : `<div class="empty-state">No audited actions yet.</div>`;
  } catch (error) { $("#audit-list").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; }
}

function waiterMenuOptions() {
  return (posCatalog?.categories || []).flatMap((category) => category.items.flatMap((item) => item.variants.map((variant) => ({
    id: variant.id,
    label: `${item.nameEn} · ${variant.nameEn} · ${money(variant.pricePaise)}`,
    itemName: item.nameEn,
    variantName: variant.nameEn,
    pricePaise: variant.pricePaise
  }))));
}

async function loadTables() {
  try {
    const [tables, menu] = await Promise.all([
      api("/api/v1/staff/tables"),
      api("/api/v1/staff/pos-menu")
    ]);
    diningState = tables;
    posCatalog = menu;
    const areaSelect = $("#dining-table-form [name=areaId]");
    const selectedArea = areaSelect.value;
    areaSelect.innerHTML = `<option value="">No area</option>` + tables.areas.filter((area) => area.active)
      .map((area) => `<option value="${esc(area.id)}">${esc(area.name)}</option>`).join("");
    if (tables.areas.some((area) => area.id === selectedArea && area.active)) areaSelect.value = selectedArea;
    const sessions = await Promise.all(tables.tables.filter((table) => table.session).map(async (table) => {
      try { return [table.session.id, (await api(`/api/v1/staff/table-sessions/${encodeURIComponent(table.session.id)}`)).session]; }
      catch { return [table.session.id, null]; }
    }));
    const byId = new Map(sessions);
    diningState.tables = tables.tables.map((table) => ({ ...table, sessionDetails: table.session ? byId.get(table.session.id) || null : null }));
    renderTables();
  } catch (error) {
    $("#tables-list").innerHTML = `<div class="empty-state">${esc(error.message)}</div>`;
  }
}

function renderTables() {
  if (!diningState) return;
  const root = $("#tables-list");
  const openPads = new Set($$(".waiter-order-pad[open]", root).map((node) => node.dataset.sessionId));
  if (!diningState.tables.length) {
    root.innerHTML = `<div class="empty-state">No tables are configured yet. A manager can add floor areas and tables above.</div>`;
    return;
  }
  const options = waiterMenuOptions();
  root.innerHTML = diningState.tables.map((table) => {
    const details = table.sessionDetails;
    const occupiedByOther = table.occupiedByOther;
    const status = !table.active ? "Inactive" : occupiedByOther ? "In use by another waiter" : table.session ? "Open session" : "Available";
    const orders = details?.orders || [];
    const orderMarkup = orders.length ? `<div class="table-orders">${orders.map((order) => `<div class="table-order-row"><span><strong>${esc(order.displayCode)}</strong> · ${esc(order.status)} · ${esc(order.paymentStatus)}</span><span>${money(order.totalPaise)}</span></div>`).join("")}</div>` : "";
    const sessionInfo = table.session && !occupiedByOther ? `<div class="table-session-meta"><span>${esc(table.session.guestCount)} guests</span><span>${esc(table.session.orderCount)} order${table.session.orderCount === 1 ? "" : "s"}</span><span>Unpaid ${money(table.session.unpaidTotalPaise)}</span></div>${orderMarkup}` : "";
    const canOpen = table.active && !table.session && !occupiedByOther;
    const waiterPad = table.session && !occupiedByOther ? `<details class="waiter-order-pad" data-session-id="${esc(table.session.id)}" ${openPads.has(table.session.id) ? "open" : ""}><summary>Add waiter order</summary><form class="waiter-order-form" data-session-id="${esc(table.session.id)}"><label>Menu item<select data-order-variant required>${options.map((option) => `<option value="${esc(option.id)}">${esc(option.label)}</option>`).join("")}</select></label><div class="form-row"><label>Quantity<input data-order-quantity type="number" min="1" max="50" value="1" required></label><label>Kitchen note<input data-order-instructions maxlength="240" placeholder="Optional"></label></div><button class="ops-button ops-button-outline" type="button" data-table-action="cart-add" data-session-id="${esc(table.session.id)}">Add item</button></form><div class="waiter-cart-lines" data-waiter-cart="${esc(table.session.id)}"></div><button class="ops-button ops-button-gold" type="button" data-table-action="send-order" data-session-id="${esc(table.session.id)}">Send order to kitchen</button></details>` : "";
    const actionMarkup = canOpen
      ? `<button class="ops-button ops-button-gold" type="button" data-table-action="open" data-table-id="${esc(table.id)}">Open table</button>`
      : table.session && !occupiedByOther
        ? `${waiterPad}<button class="ops-button ops-button-outline" type="button" data-table-action="close" data-session-id="${esc(table.session.id)}" ${table.session.activeOrderCount ? "disabled title=\"Settle or cancel active orders first\"" : ""}>Close table</button>`
        : occupiedByOther ? `<p class="muted-note">This session is assigned to another waiter.</p>` : "";
    const managerAction = ["OWNER", "ADMIN", "MANAGER"].includes(currentUser?.role)
      ? `<button class="small-link" type="button" data-table-action="toggle" data-table-id="${esc(table.id)}">${table.active ? "Deactivate table" : "Reactivate table"}</button>`
      : "";
    return `<article class="table-card ${table.session ? "table-card-open" : ""} ${!table.active ? "table-card-inactive" : ""}"><div class="table-card-head"><div><p class="section-kicker">${esc(table.areaName || "Dining")}</p><h2>${esc(table.name)}</h2><span class="table-card-code">${esc(table.code)} · seats ${esc(table.capacity)}</span></div><span class="status-pill ${table.session && !occupiedByOther ? "status-preparing" : table.active ? "" : "status-cancelled"}">${esc(status)}</span></div>${sessionInfo}<div class="table-card-actions">${actionMarkup}${managerAction}</div></article>`;
  }).join("");
  for (const table of diningState.tables) if (table.session && !table.occupiedByOther) renderWaiterCart(table.session.id);
}

function renderWaiterCart(sessionId) {
  const root = $(`[data-waiter-cart="${sessionId}"]`);
  if (!root) return;
  const items = waiterCarts.get(sessionId) || [];
  root.innerHTML = items.length ? items.map((line, index) => `<div class="waiter-cart-row"><span>${esc(line.quantity)} × ${esc(line.name)} · ${esc(line.variantName)}${line.instructions ? `<small>${esc(line.instructions)}</small>` : ""}</span><span>${money(line.pricePaise * line.quantity)} <button type="button" class="remove-cart-line" data-table-action="cart-remove" data-session-id="${esc(sessionId)}" data-line-index="${index}" aria-label="Remove item">×</button></span></div>`).join("") : `<p class="muted-note">No new items added to this waiter order.</p>`;
}

async function createDiningArea(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  try {
    await api("/api/v1/staff/tables/areas", { method: "POST", body: JSON.stringify({ name: data.get("name"), displayOrder: Number(data.get("displayOrder") || 0) }) });
    form.reset();
    form.elements.displayOrder.value = "1";
    setMessage("#area-message", "Dining area saved.");
    await loadTables();
  } catch (error) { setMessage("#area-message", error.message, true); }
}

async function createDiningTable(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  try {
    await api("/api/v1/staff/tables", { method: "POST", body: JSON.stringify({ tableCode: data.get("tableCode"), name: data.get("name"), capacity: Number(data.get("capacity")), areaId: data.get("areaId") || null }) });
    form.reset();
    form.elements.capacity.value = "2";
    setMessage("#table-message", "Table saved.");
    await loadTables();
  } catch (error) { setMessage("#table-message", error.message, true); }
}

async function handleTableAction(button) {
  const action = button.dataset.tableAction;
  const tableId = button.dataset.tableId;
  const sessionId = button.dataset.sessionId;
  button.disabled = true;
  try {
    if (action === "open") {
      const raw = prompt("How many guests are seated?");
      if (raw === null) return;
      const guestCount = Number(raw);
      if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 50) throw new Error("Enter a guest count from 1 to 50.");
      await api(`/api/v1/staff/tables/${encodeURIComponent(tableId)}/open`, { method: "POST", body: JSON.stringify({ guestCount }) });
      showToast("Table session opened.");
    } else if (action === "close") {
      if (!confirm("Close this table session? The server will check that all orders are settled.")) return;
      await api(`/api/v1/staff/table-sessions/${encodeURIComponent(sessionId)}/close`, { method: "POST", body: JSON.stringify({}) });
      waiterCarts.delete(sessionId);
      waiterOrderKeys.delete(sessionId);
      showToast("Table session closed.");
    } else if (action === "toggle") {
      const table = diningState.tables.find((item) => item.id === tableId);
      await api(`/api/v1/staff/tables/${encodeURIComponent(tableId)}`, {
        method: "PATCH", body: JSON.stringify({ tableCode: table.code, name: table.name, capacity: table.capacity, areaId: table.areaId, active: !table.active })
      });
      showToast(table.active ? "Table deactivated." : "Table reactivated.");
    } else if (action === "cart-add") {
      const form = button.closest(".waiter-order-form");
      const variantId = form.querySelector("[data-order-variant]").value;
      const quantity = Number(form.querySelector("[data-order-quantity]").value);
      const instructions = form.querySelector("[data-order-instructions]").value.trim();
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw new Error("Quantity must be from 1 to 50.");
      const product = waiterMenuOptions().find((item) => item.id === variantId);
      if (!product) throw new Error("That menu option is no longer available. Refresh the table list.");
      const lines = waiterCarts.get(sessionId) || [];
      const existing = lines.find((line) => line.variantId === variantId);
      if (existing) {
        if (existing.quantity + quantity > 50) throw new Error("A maximum of 50 per menu option can be ordered.");
        existing.quantity += quantity;
        if (instructions) existing.instructions = [existing.instructions, instructions].filter(Boolean).join("; ").slice(0, 240);
      } else {
        lines.push({ variantId, name: product.itemName, variantName: product.variantName, pricePaise: product.pricePaise, quantity, instructions });
      }
      waiterCarts.set(sessionId, lines);
      renderWaiterCart(sessionId);
      form.querySelector("[data-order-quantity]").value = "1";
      form.querySelector("[data-order-instructions]").value = "";
      return;
    } else if (action === "cart-remove") {
      const lines = waiterCarts.get(sessionId) || [];
      lines.splice(Number(button.dataset.lineIndex), 1);
      waiterCarts.set(sessionId, lines);
      renderWaiterCart(sessionId);
      return;
    } else if (action === "send-order") {
      const lines = waiterCarts.get(sessionId) || [];
      if (!lines.length) throw new Error("Add at least one item before sending the waiter order.");
      let key = waiterOrderKeys.get(sessionId);
      if (!key) { key = crypto.randomUUID(); waiterOrderKeys.set(sessionId, key); }
      const result = await api(`/api/v1/staff/table-sessions/${encodeURIComponent(sessionId)}/orders`, {
        method: "POST", headers: { "Idempotency-Key": key },
        body: JSON.stringify({ diningSessionId: sessionId, orderType: "DINE_IN", items: lines.map(({ variantId, quantity, instructions }) => ({ variantId, quantity, instructions })) })
      });
      waiterCarts.delete(sessionId);
      waiterOrderKeys.set(sessionId, crypto.randomUUID());
      showToast(`Order ${result.order.displayCode} sent to the kitchen.`);
    }
    await loadTables();
  } catch (error) {
    showToast(error.message);
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

function stockNumber(value) {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 3 }).format(Number(value || 0));
}

function inventorySelectOptions(rows, emptyLabel, labelFor) {
  const empty = emptyLabel ? `<option value="">${esc(emptyLabel)}</option>` : "";
  return empty + rows.map((row) => `<option value="${esc(row.id)}">${esc(labelFor(row))}</option>`).join("");
}

function renderRecipeDraft() {
  const root = $("#recipe-lines");
  if (!recipeDraft.length) {
    root.innerHTML = `<p class="muted-note">Add the raw quantity of each ingredient needed for one serving.</p>`;
    return;
  }
  root.innerHTML = recipeDraft.map((line, index) => {
    const item = inventoryState?.items.find((row) => row.id === line.inventoryItemId);
    return `<div class="recipe-line"><span>${esc(item?.name || "Inactive item")} · ${esc(stockNumber(line.quantity))} ${esc(item?.unit || "")}</span><button type="button" data-recipe-remove="${index}" aria-label="Remove recipe ingredient">×</button></div>`;
  }).join("");
}

function syncInventoryForms() {
  if (!inventoryState) return;
  const activeItems = inventoryState.items.filter((item) => item.active);
  const receiptItem = $("#inventory-receipt-form [name=inventoryItemId]");
  const receiptItemValue = receiptItem.value;
  receiptItem.innerHTML = inventorySelectOptions(activeItems, "Choose a stock item", (item) => `${item.name} (${item.unit})`);
  if (activeItems.some((item) => item.id === receiptItemValue)) receiptItem.value = receiptItemValue;
  const receiptSupplier = $("#inventory-receipt-form [name=supplierId]");
  const supplierValue = receiptSupplier.value;
  receiptSupplier.innerHTML = inventorySelectOptions(inventoryState.suppliers.filter((supplier) => supplier.active), "No supplier selected", (supplier) => supplier.name);
  if (inventoryState.suppliers.some((supplier) => supplier.id === supplierValue && supplier.active)) receiptSupplier.value = supplierValue;
  const purchaseOrderForm = $("#purchase-order-form");
  const poSupplier = purchaseOrderForm.elements.supplierId;
  const poSupplierValue = poSupplier.value;
  poSupplier.innerHTML = inventorySelectOptions(inventoryState.suppliers.filter((supplier) => supplier.active), "Choose a supplier", (supplier) => supplier.name);
  if (inventoryState.suppliers.some((supplier) => supplier.id === poSupplierValue && supplier.active)) poSupplier.value = poSupplierValue;
  const poItem = purchaseOrderForm.elements.inventoryItemId;
  const poItemValue = poItem.value;
  poItem.innerHTML = inventorySelectOptions(activeItems, "Choose a stock item", (item) => `${item.name} (${item.unit})`);
  if (activeItems.some((item) => item.id === poItemValue)) poItem.value = poItemValue;
  const invoiceForm = $("#supplier-invoice-form");
  const invoiceSupplier = invoiceForm.elements.supplierId;
  const invoiceSupplierValue = invoiceSupplier.value;
  invoiceSupplier.innerHTML = inventorySelectOptions(inventoryState.suppliers, "Choose a supplier", (supplier) => supplier.name);
  if (inventoryState.suppliers.some((supplier) => supplier.id === invoiceSupplierValue)) invoiceSupplier.value = invoiceSupplierValue;
  const invoicePo = invoiceForm.elements.purchaseOrderId;
  const invoicePoValue = invoicePo.value;
  invoicePo.innerHTML = inventorySelectOptions(purchaseOrderState.filter((order) => order.status !== "CANCELLED"), "No purchase order selected", (order) => `${order.reference || "PO"} · ${order.supplierName} · ${order.status.replaceAll("_", " ")}`);
  if (purchaseOrderState.some((order) => order.id === invoicePoValue)) invoicePo.value = invoicePoValue;
  syncSupplierInvoiceReceipts();
  const recipeForm = $("#inventory-recipe-form");
  const variantSelect = recipeForm.elements.variantId;
  const variantValue = variantSelect.value;
  variantSelect.innerHTML = inventorySelectOptions(inventoryState.variants, "Choose a menu option", (variant) => `${variant.itemName} · ${variant.variantName || "Standard"}`);
  if (inventoryState.variants.some((variant) => variant.id === variantValue)) variantSelect.value = variantValue;
  const ingredientSelect = recipeForm.elements.inventoryItemId;
  const ingredientValue = ingredientSelect.value;
  ingredientSelect.innerHTML = inventorySelectOptions(activeItems, "Choose an ingredient", (item) => `${item.name} (${item.unit})`);
  if (activeItems.some((item) => item.id === ingredientValue)) ingredientSelect.value = ingredientValue;
  const selectedVariantId = variantSelect.value;
  if (selectedVariantId && (selectedVariantId !== recipeDraftVariantId || !recipeDraftDirty)) {
    const recipe = inventoryState.recipes.find((row) => row.variantId === selectedVariantId);
    recipeDraft = recipe ? recipe.lines.map((line) => ({ inventoryItemId: line.inventoryItemId, quantity: line.quantity })) : [];
    recipeDraftVariantId = selectedVariantId;
    recipeDraftDirty = false;
  }
  const recipeExists = inventoryState.recipes.some((row) => row.variantId === selectedVariantId);
  $("#recipe-remove").hidden = !recipeExists;
  renderRecipeDraft();
}

function syncSupplierInvoiceReceipts() {
  const form = $("#supplier-invoice-form");
  const select = form.elements.receiptIds;
  const selected = new Set([...select.selectedOptions].map((option) => option.value));
  const supplierId = form.elements.supplierId.value;
  const purchaseOrderId = form.elements.purchaseOrderId.value;
  const receipts = supplierInvoiceState.availableReceipts.filter((receipt) => receipt.supplierId === supplierId && (!purchaseOrderId || receipt.purchaseOrderId === purchaseOrderId));
  select.innerHTML = receipts.map((receipt) => `<option value="${esc(receipt.id)}">${esc(receipt.supplierName)} · ${esc(receipt.purchaseOrderReference || "Direct receipt")} · ${esc(receipt.reference || "No reference")} · ${esc(dateTime(receipt.receivedAt))}</option>`).join("");
  for (const option of select.options) if (selected.has(option.value)) option.selected = true;
}

function renderPurchaseOrderDraft() {
  const root = $("#purchase-order-draft");
  root.innerHTML = purchaseOrderDraft.length ? purchaseOrderDraft.map((line, index) => {
    const item = inventoryState?.items.find((row) => row.id === line.inventoryItemId);
    const cost = line.expectedLineTotalPaise === null ? "Cost not entered" : `Expected ${money(line.expectedLineTotalPaise)}`;
    return `<div class="recipe-line"><span>${esc(item?.name || "Stock item")} · ${esc(stockNumber(line.quantity))} ${esc(item?.unit || "")} · ${esc(cost)}</span><button type="button" data-po-draft-remove="${index}" aria-label="Remove purchase order line">×</button></div>`;
  }).join("") : `<p class="muted-note">Add each ordered stock item and quantity. Expected cost is optional.</p>`;
}

function renderPurchaseOrders() {
  const root = $("#purchase-orders-list");
  if (!root) return;
  $("#purchase-order-count").textContent = `${purchaseOrderState.length} orders`;
  if (!purchaseOrderState.length) {
    root.innerHTML = `<div class="inventory-empty">No purchase orders yet. Create one above to track supplier deliveries.</div>`;
    return;
  }
  root.innerHTML = purchaseOrderState.map((order) => {
    const statusLabel = order.status.replaceAll("_", " ");
    const open = ["SUBMITTED", "PARTIALLY_RECEIVED"].includes(order.status);
    const receiptForm = open ? `<form class="purchase-receipt-form" data-po-receipt-form="${esc(order.id)}"><div class="purchase-receipt-fields">${order.lines.filter((line) => line.outstandingQuantity > 0).map((line) => `<label><span>${esc(line.itemName)} · ${esc(stockNumber(line.outstandingQuantity))} ${esc(line.unit)} remaining</span><input type="number" min="0" max="${esc(line.outstandingQuantity)}" step="0.001" data-po-qty="${esc(line.id)}" placeholder="Quantity received"></label><label class="purchase-cost-field"><span>Invoice amount (₹), optional</span><input type="number" min="0" step="0.01" data-po-amount="${esc(line.id)}" placeholder="Optional"></label>`).join("")}</div><label>Delivery / invoice reference<input name="reference" maxlength="120" placeholder="Optional"></label><div class="edit-actions"><button class="ops-button ops-button-outline" type="submit">Record goods received</button><button class="small-link purchase-order-cancel" type="button" data-po-cancel="${esc(order.id)}">Cancel unreceived balance</button></div><p class="form-message" data-po-message role="status"></p></form>` : "";
    return `<article class="purchase-order-card"><div class="purchase-order-head"><div><p class="section-kicker">${esc(order.reference || "Purchase order")}</p><h3>${esc(order.supplierName)}</h3><span class="inventory-movement-meta">Created ${esc(dateTime(order.createdAt))}${order.note ? ` · ${esc(order.note)}` : ""}</span></div><span class="status-pill">${esc(statusLabel)}</span></div><div class="purchase-order-lines">${order.lines.map((line) => `<div class="purchase-order-line"><strong>${esc(line.itemName)} · ${esc(line.sku)}</strong><span>Ordered ${esc(stockNumber(line.orderedQuantity))} ${esc(line.unit)} · Received ${esc(stockNumber(line.receivedQuantity))} · Remaining ${esc(stockNumber(line.outstandingQuantity))}${line.expectedLineTotalPaise === null ? "" : ` · Expected ${money(line.expectedLineTotalPaise)}`}</span></div>`).join("")}</div>${receiptForm}</article>`;
  }).join("");
}

function renderSupplierInvoices() {
  const root = $("#supplier-invoice-list");
  if (!root) return;
  if (!supplierInvoiceState.invoices.length) {
    root.innerHTML = `<div class="inventory-empty">No supplier invoices recorded yet.</div>`;
    return;
  }
  root.innerHTML = supplierInvoiceState.invoices.map((invoice) => {
    const paymentForm = invoice.outstandingPaise > 0 ? `<form class="supplier-payment-form" data-supplier-payment="${esc(invoice.id)}"><div class="form-row"><label>Payment amount (₹)<input name="amountRupees" type="number" min="0.01" max="${esc((invoice.outstandingPaise / 100).toFixed(2))}" step="0.01" required></label><label>Method<select name="paymentMethod" required><option value="BANK_TRANSFER">Bank transfer</option><option value="UPI">UPI</option><option value="CASH">Cash</option><option value="CARD">Card</option><option value="CHEQUE">Cheque</option></select></label></div><label>Payment reference<input name="reference" maxlength="120" placeholder="Optional UTR / cheque reference"></label><button class="ops-button ops-button-outline" type="submit">Record payment</button><p class="form-message" data-payment-message role="status"></p></form>` : "";
    const matches = invoice.receipts.map((receipt) => `${esc(receipt.reference || "Goods receipt")} · ${esc(dateTime(receipt.receivedAt))}`).join("; ");
    const payments = invoice.payments.map((payment) => `${money(payment.amountPaise)} via ${esc(payment.paymentMethod)}${payment.reference ? ` · ${esc(payment.reference)}` : ""}`).join("; ");
    return `<article class="supplier-invoice-card"><div class="purchase-order-head"><div><p class="section-kicker">${esc(invoice.supplierName)} · ${esc(invoice.invoiceNumber)}</p><strong>${money(invoice.totalPaise)} invoice total</strong><span class="inventory-movement-meta">Invoice ${esc(invoice.invoiceDate)}${invoice.dueDate ? ` · Due ${esc(invoice.dueDate)}` : ""}${invoice.purchaseOrderReference ? ` · ${esc(invoice.purchaseOrderReference)}` : ""}</span></div><span class="status-pill">${esc(invoice.status.replaceAll("_", " "))}</span></div><div class="supplier-invoice-balance"><span>Paid <strong>${money(invoice.paidPaise)}</strong></span><span>Outstanding <strong>${money(invoice.outstandingPaise)}</strong></span></div><p class="inventory-movement-meta">Matched receipts: ${matches || "None"}</p>${payments ? `<p class="inventory-movement-meta">Payments: ${payments}</p>` : ""}${paymentForm}</article>`;
  }).join("");
}

function renderInventory() {
  if (!inventoryState) return;
  const activeItems = inventoryState.items.filter((item) => item.active);
  const lowStock = activeItems.filter((item) => item.lowStock).length;
  $("#inventory-summary").innerHTML = `<div class="inventory-summary-card"><span>Active stock items</span><strong>${activeItems.length}</strong></div><div class="inventory-summary-card"><span>At / below reorder level</span><strong>${lowStock}</strong></div><div class="inventory-summary-card"><span>Recipes configured</span><strong>${inventoryState.recipes.length}</strong></div>`;
  $("#inventory-count").textContent = `${inventoryState.items.length} items`;
  const itemsRoot = $("#inventory-items");
  itemsRoot.innerHTML = inventoryState.items.length ? inventoryState.items.map((item) => `<div class="inventory-item-row"><div class="inventory-item-name"><strong>${esc(item.name)}${!item.active ? " · inactive" : ""}</strong><span>${esc(item.sku)} · ${item.recipeCount} recipe use${item.recipeCount === 1 ? "" : "s"}</span></div><div><div class="inventory-stock-value ${item.lowStock ? "low" : ""}">${esc(stockNumber(item.onHand))} ${esc(item.unit)}</div><div class="inventory-stock-meta">Reorder at ${esc(stockNumber(item.reorderLevel))} ${esc(item.unit)}</div></div><div class="inventory-stock-meta">${item.lowStock ? "Reorder needed" : "Stock on hand"}</div><div class="inventory-row-actions">${item.active ? `<button type="button" data-inventory-action="count" data-id="${esc(item.id)}">Stock count</button><button type="button" data-inventory-action="waste" data-id="${esc(item.id)}">Record waste</button><button type="button" data-inventory-action="deactivate" data-id="${esc(item.id)}">Deactivate</button>` : `<button type="button" data-inventory-action="activate" data-id="${esc(item.id)}">Reactivate</button>`}</div></div>`).join("") : `<div class="inventory-empty">No raw materials have been added. Add an item to begin tracking stock.</div>`;
  const movementRoot = $("#inventory-movements");
  movementRoot.innerHTML = inventoryState.movements.length ? inventoryState.movements.slice(0, 30).map((movement) => `<div class="inventory-movement"><div class="inventory-movement-head"><strong>${esc(movement.itemName)} · ${esc(movement.type)}</strong><strong class="${movement.quantity > 0 ? "movement-positive" : "movement-negative"}">${movement.quantity > 0 ? "+" : ""}${esc(stockNumber(movement.quantity))} ${esc(movement.unit)}</strong></div><div class="inventory-movement-meta">${esc(movement.reason || movement.referenceType || "Stock movement")} · ${esc(movement.actorName || "System")} · ${esc(dateTime(movement.createdAt))}</div></div>`).join("") : `<div class="inventory-empty">Stock movements will appear here when items are received, counted, wasted or used in a recipe.</div>`;
  const recipeRoot = $("#inventory-recipes");
  recipeRoot.innerHTML = inventoryState.recipes.length ? inventoryState.recipes.map((recipe) => `<div class="inventory-recipe"><strong>${esc(recipe.itemName)} · ${esc(recipe.variantName || "Standard")}</strong><div class="inventory-movement-meta">${recipe.lines.map((line) => `${esc(line.ingredientName)} ${esc(stockNumber(line.quantity))} ${esc(line.unit)}`).join(" · ")}</div></div>`).join("") : `<div class="inventory-empty">No recipes configured. Orders will not deduct stock until a recipe is saved.</div>`;
  syncInventoryForms();
  renderPurchaseOrderDraft();
  renderPurchaseOrders();
  syncSupplierInvoiceReceipts();
  renderSupplierInvoices();
}

async function loadInventory() {
  try {
    const [inventory, purchases, invoices] = await Promise.all([api("/api/v1/staff/inventory"), api("/api/v1/staff/purchase-orders"), api("/api/v1/staff/supplier-invoices")]);
    inventoryState = inventory;
    purchaseOrderState = purchases.purchaseOrders;
    supplierInvoiceState = invoices;
    renderInventory();
  } catch (error) {
    $("#inventory-items").innerHTML = `<div class="inventory-empty">${esc(error.message)}</div>`;
  }
}

function capturePurchaseOrderLine(form) {
  const inventoryItemId = form.elements.inventoryItemId.value;
  const quantity = Number(form.elements.quantity.value);
  const expectedAmount = form.elements.expectedAmount.value;
  if (!inventoryItemId || !Number.isFinite(quantity) || quantity <= 0) throw new Error("Choose a stock item and enter a positive order quantity.");
  if (purchaseOrderDraft.some((line) => line.inventoryItemId === inventoryItemId)) throw new Error("That stock item is already in this purchase order.");
  const item = inventoryState.items.find((row) => row.id === inventoryItemId);
  if (item?.unit === "each" && !Number.isInteger(quantity)) throw new Error("Each-count items must use a whole order quantity.");
  purchaseOrderDraft.push({ inventoryItemId, quantity, expectedLineTotalPaise: expectedAmount === "" ? null : poundsToPaise(expectedAmount, "Expected amount") });
  form.elements.quantity.value = "";
  form.elements.expectedAmount.value = "";
  renderPurchaseOrderDraft();
}

async function createPurchaseOrder(event) {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    if (form.elements.inventoryItemId.value && form.elements.quantity.value) capturePurchaseOrderLine(form);
    if (!purchaseOrderDraft.length) throw new Error("Add at least one stock item to the purchase order.");
    const result = await api("/api/v1/staff/purchase-orders", {
      method: "POST", headers: { "Idempotency-Key": purchaseOrderRequestKey },
      body: JSON.stringify({ supplierId: form.elements.supplierId.value, reference: form.elements.reference.value, note: form.elements.note.value, lines: purchaseOrderDraft })
    });
    purchaseOrderDraft = [];
    purchaseOrderRequestKey = `purchase-order-${crypto.randomUUID()}`;
    form.reset();
    renderPurchaseOrderDraft();
    setMessage("#purchase-order-message", result.purchaseOrder.duplicate ? "Purchase order was already saved." : "Purchase order submitted.");
    await loadInventory();
  } catch (error) { setMessage("#purchase-order-message", error.message, true); }
}

async function receivePurchaseOrderGoods(form) {
  const purchaseOrderId = form.dataset.poReceiptForm;
  try {
    const lines = [];
    for (const quantityInput of $$('[data-po-qty]', form)) {
      const quantity = Number(quantityInput.value || 0);
      if (quantity <= 0) continue;
      const poLine = purchaseOrderState.flatMap((order) => order.lines).find((line) => line.id === quantityInput.dataset.poQty);
      if (!poLine) throw new Error("Purchase order line was not found. Refresh and try again.");
      const amountInput = $(`[data-po-amount="${CSS.escape(poLine.id)}"]`, form);
      const lineTotalPaise = amountInput?.value === "" ? null : poundsToPaise(amountInput.value, "Invoice amount");
      lines.push({ purchaseOrderLineId: poLine.id, inventoryItemId: poLine.inventoryItemId, quantity, lineTotalPaise });
    }
    if (!lines.length) throw new Error("Enter a received quantity for at least one item.");
    let key = purchaseReceiptKeys.get(purchaseOrderId);
    if (!key) { key = `purchase-receipt-${crypto.randomUUID()}`; purchaseReceiptKeys.set(purchaseOrderId, key); }
    const result = await api(`/api/v1/staff/purchase-orders/${encodeURIComponent(purchaseOrderId)}/receipts`, {
      method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ reference: form.elements.reference.value, lines })
    });
    purchaseReceiptKeys.set(purchaseOrderId, `purchase-receipt-${crypto.randomUUID()}`);
    showToast(result.duplicate ? "This goods receipt was already recorded." : "Goods received; stock and order totals updated.");
    await loadInventory();
  } catch (error) {
    const message = $("[data-po-message]", form);
    if (message) { message.textContent = error.message; message.classList.add("error"); }
  }
}

async function cancelPurchaseOrder(button) {
  const id = button.dataset.poCancel;
  if (!confirm("Cancel this purchase order's unreceived balance? Any stock already received will remain recorded.")) return;
  button.disabled = true;
  try {
    await api(`/api/v1/staff/purchase-orders/${encodeURIComponent(id)}/cancel`, { method: "POST", body: JSON.stringify({}) });
    showToast("Purchase order unreceived balance cancelled.");
    await loadInventory();
  } catch (error) { showToast(error.message); }
  finally { if (button.isConnected) button.disabled = false; }
}

async function createSupplierInvoice(event) {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    const amountPaise = poundsToPaise(form.elements.totalRupees.value, "Invoice total");
    const result = await api("/api/v1/staff/supplier-invoices", {
      method: "POST", headers: { "Idempotency-Key": supplierInvoiceRequestKey },
      body: JSON.stringify({
        supplierId: form.elements.supplierId.value,
        purchaseOrderId: form.elements.purchaseOrderId.value || null,
        invoiceNumber: form.elements.invoiceNumber.value,
        invoiceDate: form.elements.invoiceDate.value,
        dueDate: form.elements.dueDate.value || null,
        totalPaise: amountPaise,
        receiptIds: [...form.elements.receiptIds.selectedOptions].map((option) => option.value),
        note: form.elements.note.value
      })
    });
    supplierInvoiceRequestKey = `supplier-invoice-${crypto.randomUUID()}`;
    form.reset();
    setMessage("#supplier-invoice-message", result.invoice.duplicate ? "Supplier invoice was already recorded." : "Supplier invoice matched to the selected goods receipts.");
    await loadInventory();
  } catch (error) { setMessage("#supplier-invoice-message", error.message, true); }
}

async function recordSupplierInvoicePayment(form) {
  const invoiceId = form.dataset.supplierPayment;
  try {
    const invoice = supplierInvoiceState.invoices.find((row) => row.id === invoiceId);
    if (!invoice) throw new Error("Supplier invoice was not found. Refresh and try again.");
    const amountPaise = poundsToPaise(form.elements.amountRupees.value, "Payment amount");
    let key = supplierPaymentKeys.get(invoiceId);
    if (!key) { key = `supplier-payment-${crypto.randomUUID()}`; supplierPaymentKeys.set(invoiceId, key); }
    const result = await api(`/api/v1/staff/supplier-invoices/${encodeURIComponent(invoiceId)}/payments`, {
      method: "POST", headers: { "Idempotency-Key": key },
      body: JSON.stringify({ amountPaise, paymentMethod: form.elements.paymentMethod.value, reference: form.elements.reference.value })
    });
    supplierPaymentKeys.set(invoiceId, `supplier-payment-${crypto.randomUUID()}`);
    showToast(result.payment.duplicate ? "This supplier payment was already recorded." : "Supplier payment recorded.");
    await loadInventory();
  } catch (error) {
    const message = $("[data-payment-message]", form);
    if (message) { message.textContent = error.message; message.classList.add("error"); }
  }
}

async function createInventoryItem(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  try {
    await api("/api/v1/staff/inventory/items", { method: "POST", body: JSON.stringify({ sku: data.get("sku"), name: data.get("name"), unit: data.get("unit"), openingQuantity: Number(data.get("openingQuantity")), reorderLevel: Number(data.get("reorderLevel")) }) });
    form.reset();
    form.elements.unit.value = "g";
    form.elements.openingQuantity.value = "0";
    form.elements.reorderLevel.value = "0";
    setMessage("#inventory-item-message", "Stock item saved.");
    await loadInventory();
  } catch (error) { setMessage("#inventory-item-message", error.message, true); }
}

async function createInventorySupplier(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  try {
    await api("/api/v1/staff/inventory/suppliers", { method: "POST", body: JSON.stringify({ name: data.get("name"), phone: data.get("phone"), email: data.get("email") }) });
    form.reset();
    setMessage("#supplier-message", "Supplier saved.");
    await loadInventory();
  } catch (error) { setMessage("#supplier-message", error.message, true); }
}

async function receiveInventoryStock(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  try {
    const amount = data.get("amountRupees");
    const lineTotalPaise = amount === "" ? null : poundsToPaise(amount, "Invoice amount");
    await api("/api/v1/staff/inventory/receipts", {
      method: "POST", headers: { "Idempotency-Key": receiptRequestKey },
      body: JSON.stringify({ supplierId: data.get("supplierId") || null, reference: data.get("reference"), lines: [{ inventoryItemId: data.get("inventoryItemId"), quantity: Number(data.get("quantity")), lineTotalPaise }] })
    });
    form.reset();
    receiptRequestKey = `receipt-${crypto.randomUUID()}`;
    setMessage("#receipt-message", "Receipt recorded and stock updated.");
    await loadInventory();
  } catch (error) { setMessage("#receipt-message", error.message, true); }
}

function addRecipeLine() {
  const form = $("#inventory-recipe-form");
  const variantId = form.elements.variantId.value;
  const inventoryItemId = form.elements.inventoryItemId.value;
  const quantity = Number(form.elements.quantity.value);
  if (!variantId || !inventoryItemId || !Number.isFinite(quantity) || quantity <= 0) {
    setMessage("#recipe-message", "Choose a menu option, ingredient and a positive serving quantity.", true);
    return;
  }
  const item = inventoryState.items.find((row) => row.id === inventoryItemId);
  if (item?.unit === "each" && !Number.isInteger(quantity)) {
    setMessage("#recipe-message", "Each-count ingredients must use a whole number per serving.", true);
    return;
  }
  if (recipeDraft.some((line) => line.inventoryItemId === inventoryItemId)) {
    setMessage("#recipe-message", "This ingredient is already in the recipe. Remove it first if you need to change its amount.", true);
    return;
  }
  recipeDraft.push({ inventoryItemId, quantity });
  recipeDraftVariantId = variantId;
  recipeDraftDirty = true;
  form.elements.quantity.value = "";
  setMessage("#recipe-message", "Ingredient added to the recipe draft.");
  renderRecipeDraft();
}

async function saveInventoryRecipe(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const variantId = form.elements.variantId.value;
  if (!recipeDraft.length) {
    setMessage("#recipe-message", "Add at least one ingredient before saving the recipe.", true);
    return;
  }
  try {
    await api(`/api/v1/staff/inventory/recipes/${encodeURIComponent(variantId)}`, {
      method: "PUT", body: JSON.stringify({ lines: recipeDraft.map((line) => ({ ...line })) })
    });
    recipeDraftDirty = false;
    setMessage("#recipe-message", "Recipe saved. Kitchen cooking will now deduct these ingredients.");
    await loadInventory();
  } catch (error) { setMessage("#recipe-message", error.message, true); }
}

async function removeInventoryRecipe() {
  const variantId = $("#inventory-recipe-form").elements.variantId.value;
  if (!variantId || !confirm("Remove this recipe? Future kitchen items will no longer deduct its ingredients.")) return;
  try {
    await api(`/api/v1/staff/inventory/recipes/${encodeURIComponent(variantId)}`, { method: "DELETE", body: JSON.stringify({}) });
    recipeDraft = [];
    recipeDraftDirty = false;
    setMessage("#recipe-message", "Recipe removed.");
    await loadInventory();
  } catch (error) { setMessage("#recipe-message", error.message, true); }
}

async function handleInventoryAction(button) {
  const item = inventoryState?.items.find((row) => row.id === button.dataset.id);
  if (!item) return;
  const action = button.dataset.inventoryAction;
  button.disabled = true;
  try {
    if (action === "count") {
      const rawCount = prompt(`Counted quantity for ${item.name} (${item.unit}):`, String(item.onHand));
      if (rawCount === null) return;
      const reason = prompt("Why does the physical count differ from the recorded count?");
      if (reason === null || !reason.trim()) return;
      await api(`/api/v1/staff/inventory/items/${encodeURIComponent(item.id)}/adjust`, { method: "POST", body: JSON.stringify({ countedQuantity: Number(rawCount), reason }) });
      showToast("Stock count updated.");
    } else if (action === "waste") {
      const rawQuantity = prompt(`Wasted quantity for ${item.name} (${item.unit}):`);
      if (rawQuantity === null) return;
      const reason = prompt("Describe the waste (for example, spoilage or spill).");
      if (reason === null || !reason.trim()) return;
      const result = await api(`/api/v1/staff/inventory/items/${encodeURIComponent(item.id)}/waste`, {
        method: "POST", headers: { "Idempotency-Key": `waste-${crypto.randomUUID()}` }, body: JSON.stringify({ quantity: Number(rawQuantity), reason })
      });
      showToast(result.duplicate ? "Waste was already recorded." : "Waste recorded.");
    } else if (action === "deactivate" || action === "activate") {
      if (action === "deactivate" && !confirm(`Deactivate ${item.name}? Stock history is retained.`)) return;
      await api(`/api/v1/staff/inventory/items/${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ active: action === "activate", reorderLevel: item.reorderLevel }) });
      showToast(action === "activate" ? "Stock item reactivated." : "Stock item deactivated.");
    }
    await loadInventory();
  } catch (error) { showToast(error.message); }
  finally { if (button.isConnected) button.disabled = false; }
}

async function loadDelivery() {
  const jobsRoot = $("#delivery-jobs");
  try {
    const manager = ["OWNER", "ADMIN", "MANAGER"].includes(currentUser?.role);
    const [jobs, zones] = await Promise.all([
      api("/api/v1/staff/delivery/jobs"),
      manager ? api("/api/v1/staff/delivery/zones") : Promise.resolve({ zones: [] })
    ]);
    deliveryState = { jobs: jobs.jobs, drivers: jobs.drivers, zones: zones.zones };
    renderDelivery();
  } catch (error) {
    jobsRoot.innerHTML = `<div class="empty-state">${esc(error.message)}</div>`;
  }
}

function renderDelivery() {
  if (!deliveryState) return;
  const manager = ["OWNER", "ADMIN", "MANAGER"].includes(currentUser?.role);
  const zoneRoot = $("#delivery-zone-list");
  if (manager) {
    zoneRoot.innerHTML = deliveryState.zones.length ? deliveryState.zones.map((zone) => `<article class="delivery-zone-row"><div><strong>${esc(zone.name)}</strong><span>${esc(zone.postalCodes.join(", "))}</span><small>Fee ${money(zone.deliveryFeePaise)} · Minimum ${money(zone.minimumOrderPaise)} · ${esc(zone.estimatedMinutes)} min · ${zone.active ? "Active" : "Inactive"}</small></div><button type="button" class="ops-button ops-button-outline" data-zone-toggle="${esc(zone.id)}" data-active="${zone.active}">${zone.active ? "Pause" : "Activate"}</button></article>`).join("") : `<div class="inventory-empty">No delivery areas configured. Add only confirmed service postal codes.</div>`;
  }
  const jobs = deliveryState.jobs;
  $("#delivery-job-count").textContent = `${jobs.filter((job) => ["PENDING", "ASSIGNED", "PICKED_UP", "FAILED"].includes(job.status)).length} open`;
  const jobsRoot = $("#delivery-jobs");
  if (!jobs.length) {
    jobsRoot.innerHTML = `<div class="empty-state">No delivery jobs yet. New online delivery orders will appear here after staff accept them.</div>`;
    return;
  }
  jobsRoot.innerHTML = jobs.map((job) => {
    const assignForm = manager && ["PENDING", "ASSIGNED", "FAILED"].includes(job.status)
      ? deliveryState.drivers.length
        ? `<form class="delivery-assignment"><label>Assign driver<select name="driverUserId" required><option value="">Choose a driver</option>${deliveryState.drivers.map((driver) => `<option value="${esc(driver.id)}" ${driver.id === job.driverUserId ? "selected" : ""}>${esc(driver.name)}</option>`).join("")}</select></label><button type="button" class="ops-button ops-button-gold" data-delivery-action="assign" data-id="${esc(job.id)}">Assign / reassign</button></form>`
        : `<p class="delivery-note">Create an active Driver staff account before dispatching orders.</p>`
      : "";
    const actions = [];
    if (job.status === "ASSIGNED") actions.push(`<button type="button" class="ops-button ops-button-gold" data-delivery-action="PICKED_UP" data-id="${esc(job.id)}" ${job.orderStatus !== "READY" ? "disabled title=\"Wait for the kitchen to mark this order ready.\"" : ""}>Mark picked up</button>`);
    if (job.status === "PICKED_UP") actions.push(`<button type="button" class="ops-button ops-button-gold" data-delivery-action="DELIVERED" data-id="${esc(job.id)}">Complete delivery</button>`);
    if (["ASSIGNED", "PICKED_UP"].includes(job.status)) actions.push(`<button type="button" class="ops-button ops-button-outline" data-delivery-action="FAILED" data-id="${esc(job.id)}">Report failed</button>`);
    if (manager && job.orderStatus === "CONFIRMED" && ["PENDING", "ASSIGNED", "FAILED"].includes(job.status)) actions.push(`<button type="button" class="ops-button ops-button-danger" data-delivery-action="CANCELLED" data-id="${esc(job.id)}">Cancel before kitchen starts</button>`);
    const assigned = job.driverName ? `Driver: ${esc(job.driverName)}` : "Awaiting driver assignment";
    const payment = job.paymentStatus === "UNPAID" ? `COD due ${money(job.totalPaise)}` : "Already paid";
    return `<article class="delivery-job-card"><div class="delivery-job-head"><div><p class="section-kicker">${esc(job.orderCode)} · ${esc(job.zoneName || "Delivery")}</p><h3>${esc(job.customerName || "Customer")}</h3></div><span class="status-pill ${job.status === "DELIVERED" ? "status-ready" : job.status === "FAILED" || job.status === "CANCELLED" ? "status-cancelled" : job.status === "PICKED_UP" ? "status-preparing" : ""}">${esc(job.status.replace("_", " "))}</span></div><div class="delivery-job-details"><span>${esc(job.customerPhone || "No phone supplied")}</span><span>${esc(job.address)}</span><span>PIN ${esc(job.postalCode)}</span><span>${esc(assigned)}</span><span>${esc(payment)}</span><span>Order ${esc(job.orderStatus)}</span></div>${job.failureReason ? `<p class="delivery-note">Last issue: ${esc(job.failureReason)}</p>` : ""}${assignForm}${actions.length ? `<div class="delivery-job-actions">${actions.join("")}</div>` : ""}</article>`;
  }).join("");
}

async function createDeliveryZone(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const button = $("button[type=submit]", form);
  button.disabled = true;
  setMessage("#delivery-zone-message", "Saving service area…");
  try {
    await api("/api/v1/staff/delivery/zones", {
      method: "POST",
      body: JSON.stringify({
        name: data.get("name"), postalCodes: data.get("postalCodes"),
        deliveryFeePaise: poundsToPaise(data.get("deliveryFee"), "Delivery fee"),
        minimumOrderPaise: poundsToPaise(data.get("minimumOrder"), "Minimum order"),
        estimatedMinutes: Number(data.get("estimatedMinutes")), active: true
      })
    });
    form.reset();
    form.elements.deliveryFee.value = "0";
    form.elements.minimumOrder.value = "0";
    setMessage("#delivery-zone-message", "Delivery area saved. Enable delivery in Outlet settings after confirming tax treatment.");
    await loadDelivery();
  } catch (error) { setMessage("#delivery-zone-message", error.message, true); }
  finally { button.disabled = false; }
}

async function handleDeliveryAction(button) {
  const action = button.dataset.deliveryAction;
  const jobId = button.dataset.id;
  const job = deliveryState?.jobs.find((entry) => entry.id === jobId);
  if (!job) return;
  const body = { status: action };
  if (action === "assign") {
    body.status = "ASSIGNED";
    body.driverUserId = button.closest(".delivery-assignment").elements.driverUserId.value;
    if (!body.driverUserId) { showToast("Choose an active delivery driver first."); return; }
  } else if (action === "FAILED" || action === "CANCELLED") {
    if (action === "CANCELLED" && !confirm("Cancel this accepted delivery before kitchen preparation? Its new kitchen ticket will be cancelled too.")) return;
    const reason = prompt(action === "FAILED" ? "Why could this delivery not be completed?" : "Why is this pending order being cancelled?");
    if (reason === null || !reason.trim()) return;
    body.reason = reason.trim();
  } else if (action === "DELIVERED" && job.paymentStatus === "UNPAID") {
    const amount = prompt(`Enter cash collected in rupees. Exact amount due: ${money(job.totalPaise)}`);
    if (amount === null) return;
    try { body.cashReceivedPaise = poundsToPaise(amount, "Cash collected"); }
    catch (error) { showToast(error.message); return; }
  }
  button.disabled = true;
  try {
    await api(`/api/v1/staff/delivery/jobs/${encodeURIComponent(jobId)}`, { method: "PATCH", body: JSON.stringify(body) });
    showToast(action === "assign" ? "Driver assigned." : action === "PICKED_UP" ? "Order marked picked up." : action === "DELIVERED" ? "Delivery completed and cash recorded." : action === "FAILED" ? "Delivery issue recorded." : "Order and unstarted kitchen ticket cancelled.");
    await loadDelivery();
  } catch (error) { showToast(error.message); }
  finally { if (button.isConnected) button.disabled = false; }
}

async function handleDeliveryZoneToggle(button) {
  const zone = deliveryState?.zones.find((entry) => entry.id === button.dataset.zoneToggle);
  if (!zone) return;
  if (zone.active && !confirm(`Pause ${zone.name}? New checkouts will stop using this area.`)) return;
  button.disabled = true;
  try {
    await api(`/api/v1/staff/delivery/zones/${encodeURIComponent(zone.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ ...zone, active: !zone.active })
    });
    showToast(zone.active ? "Delivery area paused." : "Delivery area activated.");
    await loadDelivery();
  } catch (error) { showToast(error.message); }
  finally { if (button.isConnected) button.disabled = false; }
}

async function loadReservations() {
  const root = $("#reservation-list");
  try {
    const [result, tables] = await Promise.all([
      api(`/api/v1/staff/reservations?status=${encodeURIComponent(reservationStatusFilter)}`),
      api("/api/v1/staff/tables")
    ]);
    reservationState = { reservations: result.reservations, tables: tables.tables };
    renderReservations();
  } catch (error) { root.innerHTML = `<div class="empty-state">${esc(error.message)}</div>`; }
}

function renderReservations() {
  if (!reservationState) return;
  const root = $("#reservation-list");
  if (!reservationState.reservations.length) {
    root.innerHTML = `<div class="empty-state">No reservation requests in this view.</div>`;
    return;
  }
  root.innerHTML = reservationState.reservations.map((reservation) => {
    const candidateTables = reservationState.tables.filter((table) => table.active && table.capacity >= reservation.guestCount && !table.session);
    const tableOptions = `<option value="">Choose an available table</option>` + candidateTables.map((table) => `<option value="${esc(table.id)}">${esc(table.code)} · ${esc(table.name)} · ${esc(table.capacity)} seats</option>`).join("");
    let actions = "";
    if (reservation.status === "REQUESTED") actions = `<form class="reservation-actions" data-reservation-id="${esc(reservation.id)}"><label>Assign table<select name="tableId" required>${tableOptions}</select></label><label>Duration in minutes<input name="durationMinutes" type="number" min="15" max="360" step="15" required placeholder="15–360"></label><button class="ops-button ops-button-gold" type="button" data-reservation-action="confirm" data-id="${esc(reservation.id)}">Confirm request</button><button class="ops-button ops-button-outline" type="button" data-reservation-action="decline" data-id="${esc(reservation.id)}">Decline</button></form>`;
    else if (reservation.status === "CONFIRMED") actions = `<div class="reservation-actions"><button class="ops-button ops-button-gold" type="button" data-reservation-action="seat" data-id="${esc(reservation.id)}">Seat guests</button><button class="ops-button ops-button-outline" type="button" data-reservation-action="cancel" data-id="${esc(reservation.id)}">Cancel booking</button></div>`;
    else if (reservation.status === "SEATED") actions = `<div class="reservation-actions"><p class="muted-note">The reservation is linked to an open dining session. Close that table session after service to complete the reservation.</p><button class="ops-button ops-button-outline" type="button" data-goto="tables">Open tables &amp; waiter</button></div>`;
    const tableText = reservation.tableCode ? `Table ${reservation.tableCode} · ${reservation.durationMinutes} min` : "Table not assigned";
    return `<article class="reservation-card"><div class="reservation-card-head"><div><p class="section-kicker">${esc(reservation.reservationCode)}</p><h2>${esc(reservation.guestName)}</h2></div><span class="status-pill ${reservation.status === "CONFIRMED" || reservation.status === "SEATED" ? "status-preparing" : reservation.status === "DECLINED" || reservation.status === "CANCELLED" ? "status-cancelled" : ""}">${esc(reservation.status)}</span></div><div class="reservation-card-meta"><span>${esc(dateTime(reservation.requestedAt))}</span><span>${esc(reservation.guestCount)} guests</span><span>${esc(reservation.guestPhone)}</span><span>${esc(tableText)}</span></div>${reservation.guestNote ? `<p class="reservation-card-note">${esc(reservation.guestNote)}</p>` : ""}${reservation.declineReason ? `<p class="reservation-card-note">Reason: ${esc(reservation.declineReason)}</p>` : ""}${actions}</article>`;
  }).join("");
  $$("#reservation-filters [data-reservation-status]").forEach((button) => button.classList.toggle("active", button.dataset.reservationStatus === reservationStatusFilter));
}

async function handleReservationAction(button) {
  const action = button.dataset.reservationAction;
  const reservationId = button.dataset.id;
  const body = {};
  if (action === "confirm") {
    const form = button.closest("form");
    body.status = "CONFIRMED";
    body.tableId = form.elements.tableId.value;
    body.durationMinutes = Number(form.elements.durationMinutes.value);
    if (!body.tableId || !Number.isInteger(body.durationMinutes) || body.durationMinutes < 15 || body.durationMinutes > 360) {
      showToast("Choose a table and a duration from 15 to 360 minutes.");
      return;
    }
  } else if (action === "decline" || action === "cancel") {
    const promptText = action === "decline" ? "Why is this request being declined?" : "Why is this confirmed reservation being cancelled?";
    const reason = prompt(promptText);
    if (reason === null || !reason.trim()) return;
    body.status = action === "decline" ? "DECLINED" : "CANCELLED";
    body.reason = reason.trim();
  } else if (action === "seat") {
    if (!confirm("Seat the guests and open the linked table session?")) return;
    body.status = "SEATED";
  }
  button.disabled = true;
  try {
    await api(`/api/v1/staff/reservations/${encodeURIComponent(reservationId)}`, { method: "PATCH", body: JSON.stringify(body) });
    showToast(action === "confirm" ? "Reservation confirmed." : action === "decline" ? "Request declined." : action === "cancel" ? "Reservation cancelled." : "Guests seated.");
    await loadReservations();
  } catch (error) { showToast(error.message); }
  finally { if (button.isConnected) button.disabled = false; }
}

function wireEvents() {
  $("#setup-form").addEventListener("submit", createOwner);
  $("#login-form").addEventListener("submit", signIn);
  $("#logout-button").addEventListener("click", signOut);
  $("#ops-nav").querySelectorAll("[data-view]").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));
  document.querySelectorAll("[data-goto]").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.goto)));
  $$("#order-filters [data-status]").forEach((button) => button.addEventListener("click", () => {
    currentOrderFilter = button.dataset.status;
    $$("#order-filters [data-status]").forEach((filter) => filter.classList.toggle("active", filter === button));
    void loadOrders();
  }));
  $("#orders-refresh").addEventListener("click", () => void loadOrders());
  $("#cash-shift-refresh").addEventListener("click", () => void loadCashShift());
  $("#cash-shift-open-form").addEventListener("submit", openCashShift);
  $("#cash-shift-movement-form").addEventListener("submit", recordCashShiftMovementFromForm);
  $("#cash-shift-close-form").addEventListener("submit", closeCashShiftFromForm);
  $("#cash-shift-history").addEventListener("click", (event) => {
    const button = event.target.closest("[data-cash-shift-admin-close]");
    if (button) void closeCashShiftFromHistory(button);
  });
  $("#kitchen-refresh").addEventListener("click", () => void loadKitchen());
  $("#tables-refresh").addEventListener("click", () => void loadTables());
  $("#inventory-refresh").addEventListener("click", () => void loadInventory());
  $("#inventory-item-form").addEventListener("submit", createInventoryItem);
  $("#inventory-supplier-form").addEventListener("submit", createInventorySupplier);
  $("#inventory-receipt-form").addEventListener("submit", receiveInventoryStock);
  $("#purchase-order-form").addEventListener("submit", createPurchaseOrder);
  $("#purchase-order-add-line").addEventListener("click", () => {
    try { capturePurchaseOrderLine($("#purchase-order-form")); setMessage("#purchase-order-message", "Line added to the purchase order draft."); }
    catch (error) { setMessage("#purchase-order-message", error.message, true); }
  });
  $("#purchase-order-draft").addEventListener("click", (event) => {
    const button = event.target.closest("[data-po-draft-remove]");
    if (!button) return;
    purchaseOrderDraft.splice(Number(button.dataset.poDraftRemove), 1);
    renderPurchaseOrderDraft();
  });
  $("#purchase-orders-list").addEventListener("submit", (event) => {
    const form = event.target.closest("[data-po-receipt-form]");
    if (!form) return;
    event.preventDefault();
    void receivePurchaseOrderGoods(form);
  });
  $("#purchase-orders-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-po-cancel]");
    if (button) void cancelPurchaseOrder(button);
  });
  $("#supplier-invoice-form").addEventListener("submit", createSupplierInvoice);
  $("#supplier-invoice-form").elements.supplierId.addEventListener("change", syncSupplierInvoiceReceipts);
  $("#supplier-invoice-form").elements.purchaseOrderId.addEventListener("change", syncSupplierInvoiceReceipts);
  $("#supplier-invoice-list").addEventListener("submit", (event) => {
    const form = event.target.closest("[data-supplier-payment]");
    if (!form) return;
    event.preventDefault();
    void recordSupplierInvoicePayment(form);
  });
  $("#inventory-recipe-form").addEventListener("submit", saveInventoryRecipe);
  $("#inventory-recipe-form").elements.variantId.addEventListener("change", () => {
    recipeDraftDirty = false;
    syncInventoryForms();
    setMessage("#recipe-message", "");
  });
  $("#recipe-add-line").addEventListener("click", addRecipeLine);
  $("#recipe-remove").addEventListener("click", () => void removeInventoryRecipe());
  $("#recipe-lines").addEventListener("click", (event) => {
    const button = event.target.closest("[data-recipe-remove]");
    if (!button) return;
    recipeDraft.splice(Number(button.dataset.recipeRemove), 1);
    recipeDraftDirty = true;
    renderRecipeDraft();
  });
  $("#inventory-items").addEventListener("click", (event) => {
    const button = event.target.closest("[data-inventory-action]");
    if (button) void handleInventoryAction(button);
  });
  $("#reservations-refresh").addEventListener("click", () => void loadReservations());
  $("#delivery-refresh").addEventListener("click", () => void loadDelivery());
  $("#feedback-refresh").addEventListener("click", () => void loadFeedback());
  $("#reports-form").addEventListener("submit", (event) => { event.preventDefault(); void loadReports(); });
  $("#expenses-filter-form").addEventListener("submit", (event) => { event.preventDefault(); void loadExpenses(); });
  for (const name of ["from", "to"]) {
    $("#reports-form").elements[name].addEventListener("change", () => {
      const form = $("#reports-form");
      updateCsvExportLink("#sales-report-export", "/api/v1/staff/reports/sales.csv", form);
      updateCsvExportLink("#refund-report-export", "/api/v1/staff/reports/refunds.csv", form);
    });
    $("#expenses-filter-form").elements[name].addEventListener("change", () => updateCsvExportLink("#expenses-export", "/api/v1/staff/expenses.csv", $("#expenses-filter-form")));
  }
  $("#expense-form").addEventListener("submit", recordExpense);
  $("#delivery-zone-form").addEventListener("submit", createDeliveryZone);
  $("#delivery-zone-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-zone-toggle]");
    if (button) void handleDeliveryZoneToggle(button);
  });
  $("#delivery-jobs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-delivery-action]");
    if (button) void handleDeliveryAction(button);
  });
  $("#reservation-filters").addEventListener("click", (event) => {
    const button = event.target.closest("[data-reservation-status]");
    if (!button) return;
    reservationStatusFilter = button.dataset.reservationStatus;
    void loadReservations();
  });
  $("#reservation-list").addEventListener("click", (event) => {
    const actionButton = event.target.closest("[data-reservation-action]");
    if (actionButton) { void handleReservationAction(actionButton); return; }
    const gotoButton = event.target.closest("[data-goto]");
    if (gotoButton) switchView(gotoButton.dataset.goto);
  });
  $("#dining-area-form").addEventListener("submit", createDiningArea);
  $("#dining-table-form").addEventListener("submit", createDiningTable);
  $("#tables-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-table-action]");
    if (button) void handleTableAction(button);
  });
  $("#admin-menu-search").addEventListener("input", renderMenuAdmin);
  $("#category-select").addEventListener("change", renderCategoryEditor);
  $("#save-category").addEventListener("click", saveCategory);
  $("#menu-item-form").addEventListener("submit", saveMenuItem);
  $("#save-variants").addEventListener("click", saveVariants);
  $("#add-variant").addEventListener("click", () => {
    const root = $("#variant-rows");
    const empty = root.querySelector(".muted-note");
    if (empty) empty.remove();
    root.insertAdjacentHTML("beforeend", variantRow());
  });
  $("#variant-rows").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-variant]");
    if (!button) return;
    button.closest("[data-variant-row]").remove();
  });
  $("#settings-form").addEventListener("submit", saveSettings);
  $("#staff-form").addEventListener("submit", createStaff);
  $("#audit-refresh").addEventListener("click", () => void loadAudit());
  $("#content-refresh").addEventListener("click", () => void loadContentPages());
  $("#content-page-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-content-select]");
    if (button) selectContentPage(button.dataset.contentSelect);
  });
  $("#content-add-section").addEventListener("click", () => addContentRow("#content-section-rows", contentSectionRow));
  $("#content-add-image").addEventListener("click", () => addContentRow("#content-gallery-rows", contentImageRow));
  $("#content-section-rows").addEventListener("click", (event) => {
    const button = event.target.closest("[data-content-remove]");
    if (button) button.closest("[data-content-section]").remove();
  });
  $("#content-gallery-rows").addEventListener("click", (event) => {
    const button = event.target.closest("[data-content-remove]");
    if (button) button.closest("[data-content-image]").remove();
  });
  $("#content-save-draft").addEventListener("click", () => void saveContentPage("DRAFT"));
  $("#content-publish").addEventListener("click", () => void saveContentPage("PUBLISHED"));
  $("#pos-form").addEventListener("submit", createPosOrder);
}

function startPolling() {
  setInterval(() => {
    if (document.hidden) return;
    if (activeView === "orders") void loadOrders();
    else if (activeView === "tables") void loadTables();
    else if (activeView === "kitchen") void loadKitchen();
  }, 10000);
  setInterval(refreshClock, 60000);
}

wireEvents();
startPolling();
void initGate();
