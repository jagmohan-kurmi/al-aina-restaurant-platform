import { randomUUID } from "node:crypto";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import {
  HttpError, can, clearSessionCookie, createOwner, createStaffUser, destroySession,
  findSession, login, readSessionCookie, sessionCookie, setupStatus, verifyCsrf
} from "./security.mjs";
import {
  getAdminCatalog, getOutletSettings, getPublicCatalog, replaceMenuVariants,
  updateCategory, updateMenuItem, updateOutletSettings
} from "./catalog.mjs";
import {
  acceptOrder, cancelCustomerOrder, completeOrder, createPosOrder, createWebOrder,
  createWaiterOrder, getOrderQuote, getPublicOrderTracking, listKitchenTickets, listStaffOrders, lookupPublicOrderByCode, recordCashPayment,
  rejectOrder, updateKitchenItem
} from "./orders.mjs";
import {
  closeDiningSession, createDiningArea, createDiningTable, getDiningSession, listDiningAreas,
  listDiningTables, openDiningSession, updateDiningArea, updateDiningTable
} from "./dining.mjs";
import {
  adjustInventoryCount, createInventoryItem, createInventorySupplier, deleteInventoryRecipe, getInventory,
  receiveInventory, recordInventoryWaste, setInventoryRecipe, updateInventoryItem
} from "./inventory.mjs";
import { cancelPurchaseOrder, createPurchaseOrder, listPurchaseOrders } from "./purchases.mjs";
import { createSupplierInvoice, listSupplierInvoices, recordSupplierPayment } from "./supplier-invoices.mjs";
import { createPublicReservation, listReservations, transitionReservation } from "./reservations.mjs";
import { createDeliveryZone, listDeliveryJobs, listDeliveryZones, updateDeliveryJob, updateDeliveryZone } from "./delivery.mjs";
import { getRefundReportCsv, getSalesReport, getSalesReportCsv } from "./reports.mjs";
import { listExpenses, listExpensesForExport, recordExpense } from "./expenses.mjs";
import { csvDocument } from "./csv.mjs";
import { listOrderFeedback, submitOrderFeedback } from "./feedback.mjs";
import { closeCashShift, getCurrentCashShift, listCashShifts, openCashShift, recordCashShiftMovement } from "./cash-shifts.mjs";
import { recordCashRefund } from "./refunds.mjs";
import { getReceiptPreview, recordReceiptPrintRequest } from "./receipts.mjs";
import { CONTENT_PAGE_SLUGS, getPublicContentPage, listContentPages, saveContentPage } from "./content.mjs";

const webDirectory = resolve(fileURLToPath(new URL("../web/public/", import.meta.url)));
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json; charset=utf-8", ".avif": "image/avif", ".gif": "image/gif", ".jpeg": "image/jpeg", ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };
const MAX_BODY_BYTES = 48 * 1024;
const RATE_WINDOWS = new Map();

function respondJson(response, status, value, requestId, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(value));
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Request-ID": requestId,
    ...extraHeaders
  });
  response.end(body);
}

function respondCsv(response, value, filename, requestId, extraHeaders = {}) {
  const body = Buffer.from(value, "utf8");
  response.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Length": body.length,
    "Content-Disposition": `attachment; filename="${filename}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Request-ID": requestId,
    ...extraHeaders
  });
  response.end(body);
}

function isLoopback(address = "") {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function enforceSameOrigin(request) {
  if (request.headers["x-alaina-request"] !== "1") throw new HttpError(403, "REQUEST_HEADER_REQUIRED", "Request could not be verified.");
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (origin) {
    let parsed;
    try { parsed = new URL(origin); } catch { throw new HttpError(403, "ORIGIN_REJECTED", "Request origin was not accepted."); }
    if (!host || parsed.host.toLowerCase() !== host.toLowerCase()) throw new HttpError(403, "ORIGIN_REJECTED", "Request origin was not accepted.");
  }
}

function clientAddress(request) {
  return request.socket.remoteAddress || "unknown";
}

function enforceRateLimit(key, limit, windowMs) {
  const now = Date.now();
  const entry = RATE_WINDOWS.get(key);
  if (!entry || entry.expiresAt <= now) {
    RATE_WINDOWS.set(key, { count: 1, expiresAt: now + windowMs });
    return;
  }
  entry.count += 1;
  if (entry.count > limit) throw new HttpError(429, "RATE_LIMITED", "Too many attempts. Wait a little and try again.");
}

function requestUrl(request) {
  return new URL(request.url || "/", `http://${request.headers.host || "127.0.0.1"}`);
}

async function readJson(request) {
  const contentType = String(request.headers["content-type"] || "").toLowerCase();
  if (!contentType.startsWith("application/json")) throw new HttpError(415, "JSON_REQUIRED", "Send request data as JSON.");
  const chunks = [];
  let byteCount = 0;
  for await (const chunk of request) {
    byteCount += chunk.length;
    if (byteCount > MAX_BODY_BYTES) throw new HttpError(413, "REQUEST_TOO_LARGE", "Request body is too large.");
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || Array.isArray(parsed) || typeof parsed !== "object") throw new Error("Object required");
    return parsed;
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Request body is not valid JSON.");
  }
}

function parseCookies(header = "") {
  return new Map(header.split(";").map((part) => {
    const index = part.indexOf("=");
    return index > -1 ? [part.slice(0, index).trim(), part.slice(index + 1).trim()] : ["", ""];
  }));
}

function csrfCookie(token, secure) {
  return `alaina.csrf=${token}; Path=/; SameSite=Strict; Max-Age=28800${secure ? "; Secure" : ""}`;
}

function securityHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
  };
}

function publicSettings(settings, demoContentMode = false) {
  return {
    outletName: settings.outlet_name,
    address: settings.address,
    phone: settings.phone,
    timezone: settings.timezone,
    acceptingOrders: demoContentMode ? false : settings.accepting_orders,
    enabledOrderTypes: demoContentMode ? [] : settings.enabled_order_types,
    taxConfigured: settings.tax_configured,
    currency: settings.currency,
    demoMode: demoContentMode
  };
}

function safeSessionResponse(result, secure) {
  return {
    status: 200,
    body: { user: result.user, csrfToken: result.csrfToken, expiresAt: result.expiresAt },
    headers: { "Set-Cookie": [sessionCookie(result.sessionToken, secure), csrfCookie(result.csrfToken, secure)] }
  };
}

async function resolveStatic(pathname) {
  const galleryMatch = pathname.match(/^\/assets\/gallery\/([A-Za-z0-9][A-Za-z0-9._-]{0,119}\.(?:avif|gif|jpe?g|png|svg|webp))$/i);
  if (galleryMatch) {
    const galleryDirectory = resolve(webDirectory, "assets/gallery");
    const filePath = resolve(galleryDirectory, galleryMatch[1]);
    if (!filePath.startsWith(`${galleryDirectory}${sep}`)) return null;
    try {
      return { content: await readFile(filePath), contentType: MIME[extname(filePath).toLowerCase()] || "application/octet-stream" };
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  }
  const allowed = new Map([
    ["/", "index.html"], ["/index.html", "index.html"], ["/ops", "ops.html"], ["/ops.html", "ops.html"],
    ["/receipt.html", "receipt.html"],
    ["/page.html", "page.html"], ["/assets/page.css", "assets/page.css"], ["/assets/page.js", "assets/page.js"], ["/assets/demo-content.js", "assets/demo-content.js"],
    ["/manifest.webmanifest", "manifest.webmanifest"], ["/service-worker.js", "service-worker.js"],
    ["/assets/app-icon.svg", "assets/app-icon.svg"],
    ["/assets/app.css", "assets/app.css"], ["/assets/app.js", "assets/app.js"],
    ["/assets/ops.css", "assets/ops.css"], ["/assets/ops.js", "assets/ops.js"],
    ["/assets/receipt.css", "assets/receipt.css"], ["/assets/receipt.js", "assets/receipt.js"]
  ]);
  for (const slug of CONTENT_PAGE_SLUGS) allowed.set(`/${slug}`, "page.html");
  const relative = allowed.get(pathname);
  if (!relative) return null;
  const filePath = resolve(webDirectory, relative);
  if (!filePath.startsWith(`${webDirectory}${sep}`) && filePath !== resolve(webDirectory, "index.html")) return null;
  const content = await readFile(filePath);
  return { content, contentType: MIME[extname(filePath)] || "application/octet-stream" };
}

export function createApiServer({ database, secureCookies = process.env.COOKIE_SECURE === "true", demoContentMode = process.env.DEMO_CONTENT_MODE !== "false" } = {}) {
  if (!database) throw new Error("A database adapter is required.");

  return async function handle(request, response) {
    const requestId = randomUUID();
    const headers = securityHeaders();
    try {
      const url = requestUrl(request);
      const path = url.pathname;
      const method = request.method || "GET";
      if (method === "OPTIONS") {
        response.writeHead(405, { Allow: "GET, HEAD, POST, PUT, PATCH, DELETE", "Content-Length": "0", ...headers });
        response.end();
        return;
      }

      if (path === "/health" && method === "GET") {
        respondJson(response, 200, { status: "ok", database: database.mode }, requestId, headers);
        return;
      }

      if (path.startsWith("/api/v1/")) {
        await routeApi({ request, response, requestId, method, path, url, database, secureCookies, demoContentMode, headers });
        return;
      }

      if (method === "GET" || method === "HEAD") {
        const page = await resolveStatic(path);
        if (page) {
          response.writeHead(200, {
            "Content-Type": page.contentType,
            "Content-Length": page.content.length,
            "Cache-Control": "no-cache",
            "X-Request-ID": requestId,
            ...headers
          });
          response.end(method === "HEAD" ? undefined : page.content);
          return;
        }
      }
      respondJson(response, 404, { error: { code: "NOT_FOUND", message: "Page or resource was not found.", requestId } }, requestId, headers);
    } catch (error) {
      if (error instanceof HttpError) {
        respondJson(response, error.status, {
          error: { code: error.code, message: error.message, fields: error.fields, requestId }
        }, requestId, headers);
        return;
      }
      console.error(JSON.stringify({ level: "error", requestId, error: error?.name || "Error" }));
      respondJson(response, 500, { error: { code: "INTERNAL_ERROR", message: "The request could not be completed.", requestId } }, requestId, headers);
    }
  };
}

async function routeApi({ request, response, requestId, method, path, url, database, secureCookies, demoContentMode, headers }) {
  const bodyNeeded = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
  const body = bodyNeeded ? await readJson(request) : null;
  if (bodyNeeded) enforceSameOrigin(request);

  if (path === "/api/v1/setup/status" && method === "GET") {
    const status = await setupStatus(database);
    respondJson(response, 200, status, requestId, headers);
    return;
  }

  if (path === "/api/v1/setup/owner" && method === "POST") {
    if (!isLoopback(clientAddress(request))) throw new HttpError(403, "LOCAL_SETUP_ONLY", "Initial owner setup is available only from the local machine.");
    enforceRateLimit(`setup:${clientAddress(request)}`, 5, 15 * 60 * 1000);
    const user = await createOwner(database, body);
    const result = await login(database, { username: body.username, password: body.password });
    const session = safeSessionResponse(result, secureCookies);
    respondJson(response, 201, { user, csrfToken: result.csrfToken, expiresAt: result.expiresAt }, requestId, { ...headers, ...session.headers });
    return;
  }

  if (path === "/api/v1/auth/login" && method === "POST") {
    enforceRateLimit(`login:${clientAddress(request)}`, 8, 10 * 60 * 1000);
    const result = await login(database, body);
    const session = safeSessionResponse(result, secureCookies);
    respondJson(response, 200, session.body, requestId, { ...headers, ...session.headers });
    return;
  }

  const cookieMap = parseCookies(request.headers.cookie);
  const session = await findSession(database, cookieMap.get("alaina.sid"));

  if (path === "/api/v1/auth/me" && method === "GET") {
    if (!session) throw new HttpError(401, "AUTH_REQUIRED", "Sign in to continue.");
    respondJson(response, 200, { user: session.user }, requestId, headers);
    return;
  }

  if (path === "/api/v1/auth/logout" && method === "POST") {
    requireAuthenticated(session);
    requireCsrf(request, session, cookieMap);
    await destroySession(database, session);
    respondJson(response, 200, { ok: true }, requestId, { ...headers, "Set-Cookie": [clearSessionCookie(secureCookies), `alaina.csrf=; Path=/; SameSite=Strict; Max-Age=0${secureCookies ? "; Secure" : ""}`] });
    return;
  }

  const match = (pattern) => path.match(pattern);
  let matchResult;

  if (path === "/api/v1/public/config" && method === "GET") {
    respondJson(response, 200, publicSettings(await getOutletSettings(database), demoContentMode), requestId, headers);
    return;
  }
  if (path === "/api/v1/public/menu" && method === "GET") {
    respondJson(response, 200, { categories: await getPublicCatalog(database) }, requestId, headers);
    return;
  }
  if ((matchResult = match(/^\/api\/v1\/public\/pages\/([a-z-]+)$/)) && method === "GET") {
    respondJson(response, 200, { page: await getPublicContentPage(database, matchResult[1]) }, requestId, headers);
    return;
  }
  if (path === "/api/v1/public/quote" && method === "POST") {
    if (demoContentMode) throw new HttpError(503, "DEMO_MODE_ACTIVE", "Demo mode is active. Checkout is disabled until the restaurant verifies its menu and settings.");
    enforceRateLimit(`quote:${clientAddress(request)}`, 40, 10 * 60 * 1000);
    respondJson(response, 200, await getOrderQuote(database, body), requestId, headers);
    return;
  }
  if (path === "/api/v1/public/orders" && method === "POST") {
    if (demoContentMode) throw new HttpError(503, "DEMO_MODE_ACTIVE", "Demo mode is active. Online orders are disabled until the restaurant verifies its menu and settings.");
    enforceRateLimit(`order:${clientAddress(request)}`, 10, 10 * 60 * 1000);
    const result = await createWebOrder(database, body, request.headers["idempotency-key"], requestId, request.headers["x-order-token-create"]);
    respondJson(response, result.duplicate ? 200 : 201, {
      duplicate: result.duplicate,
      order: {
        id: result.order.id,
        displayCode: result.order.display_code,
        status: result.order.status,
        paymentStatus: result.order.payment_status,
        totalPaise: result.order.total_paise,
        createdAt: result.order.created_at
      },
      ...(result.duplicate ? {} : { trackingToken: result.trackingToken })
    }, requestId, headers);
    return;
  }
  if ((matchResult = match(/^\/api\/v1\/public\/orders\/([a-f0-9-]{36})\/feedback$/i)) && method === "POST") {
    enforceRateLimit(`order-feedback:${clientAddress(request)}`, 20, 10 * 60 * 1000);
    const result = await submitOrderFeedback(database, matchResult[1], request.headers["x-order-token"], body, requestId);
    respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
    return;
  }
  if (path === "/api/v1/public/reservations" && method === "POST") {
    if (demoContentMode) throw new HttpError(503, "DEMO_MODE_ACTIVE", "Demo mode is active. Reservation requests are disabled until the restaurant confirms its service details.");
    enforceRateLimit(`reservation:${clientAddress(request)}`, 5, 10 * 60 * 1000);
    const result = await createPublicReservation(database, body, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
    return;
  }
  if ((matchResult = match(/^\/api\/v1\/public\/orders\/([a-f0-9-]{36})$/i)) && method === "GET") {
    respondJson(response, 200, await getPublicOrderTracking(database, matchResult[1], request.headers["x-order-token"]), requestId, headers);
    return;
  }
  if ((matchResult = match(/^\/api\/v1\/public\/orders\/lookup\/(AA-[A-F0-9]{8})$/i)) && method === "GET") {
    respondJson(response, 200, await lookupPublicOrderByCode(database, matchResult[1], request.headers["x-order-token"]), requestId, headers);
    return;
  }
  if ((matchResult = match(/^\/api\/v1\/public\/orders\/([a-f0-9-]{36})\/cancel$/i)) && method === "POST") {
    const result = await cancelCustomerOrder(database, matchResult[1], request.headers["x-order-token"]);
    respondJson(response, 200, result, requestId, headers);
    return;
  }

  if (path.startsWith("/api/v1/staff/")) {
    requireAuthenticated(session);
    requireCsrf(request, session, cookieMap);
    await routeStaff({ request, response, requestId, method, path, url, body, database, session, headers });
    return;
  }
  throw new HttpError(404, "API_ROUTE_NOT_FOUND", "API route was not found.");
}

function requireAuthenticated(session) {
  if (!session) throw new HttpError(401, "AUTH_REQUIRED", "Sign in to continue.");
}

function requireCsrf(request, session, cookieMap) {
  const csrfHeader = request.headers["x-csrf-token"];
  const csrfCookieValue = cookieMap.get("alaina.csrf");
  if (!csrfHeader || csrfHeader !== csrfCookieValue || !verifyCsrf(session, csrfHeader)) {
    throw new HttpError(403, "CSRF_REJECTED", "Request could not be verified. Refresh the page and sign in again.");
  }
}

function requirePermission(user, permission) {
  if (!can(user, permission)) throw new HttpError(403, "PERMISSION_DENIED", "Your role is not allowed to perform this action.");
}

async function routeStaff({ request, response, requestId, method, path, url, body, database, session, headers }) {
  const user = session.user;
  let matched;
  if (path === "/api/v1/staff/content/pages" && method === "GET") {
    requirePermission(user, "contentRead");
    respondJson(response, 200, { pages: await listContentPages(database) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/content\/pages\/([a-z-]+)$/)) && method === "PUT") {
    requirePermission(user, "contentWrite");
    const page = await saveContentPage(database, user, matched[1], body, requestId);
    respondJson(response, 200, { page }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/feedback" && method === "GET") {
    requirePermission(user, "feedbackRead");
    respondJson(response, 200, await listOrderFeedback(database), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/reports/sales.csv" && method === "GET") {
    requirePermission(user, "reportsRead");
    const csv = await getSalesReportCsv(database, { from: url.searchParams.get("from"), to: url.searchParams.get("to") });
    respondCsv(response, csv, "al-aina-sales-report.csv", requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/reports/refunds.csv" && method === "GET") {
    requirePermission(user, "refundManage");
    const csv = await getRefundReportCsv(database, { from: url.searchParams.get("from"), to: url.searchParams.get("to") });
    respondCsv(response, csv, "al-aina-refund-register.csv", requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/reports/sales" && method === "GET") {
    requirePermission(user, "reportsRead");
    respondJson(response, 200, await getSalesReport(database, { from: url.searchParams.get("from"), to: url.searchParams.get("to") }), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/expenses.csv" && method === "GET") {
    requirePermission(user, "expensesRead");
    const rows = await listExpensesForExport(database, { from: url.searchParams.get("from"), to: url.searchParams.get("to") });
    const csv = csvDocument(
      ["Entry ID", "Expense date", "Category", "Description", "Amount (INR)", "Payment method", "Reference", "Recorded by", "Recorded at"],
      rows.map((row) => [row.id, row.expense_date, { text: row.category }, { text: row.description }, (Number(row.amount_paise) / 100).toFixed(2), row.payment_method, { text: row.reference || "" }, { text: row.recorded_by }, row.created_at])
    );
    respondCsv(response, csv, "al-aina-expenses.csv", requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/cash-shifts/current" && method === "GET") {
    requirePermission(user, "cashShiftRead");
    respondJson(response, 200, await getCurrentCashShift(database, user), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/cash-shifts" && method === "GET") {
    requirePermission(user, "cashShiftAudit");
    respondJson(response, 200, await listCashShifts(database), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/cash-shifts/open" && method === "POST") {
    requirePermission(user, "cashShiftManage");
    const result = await openCashShift(database, user, body, requestId);
    respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/cash-shifts\/([a-f0-9-]{36})\/(close|movements)$/i)) && method === "POST") {
    requirePermission(user, "cashShiftManage");
    if (matched[2] === "close") {
      respondJson(response, 200, await closeCashShift(database, user, matched[1], body, requestId), requestId, headers);
    } else {
      const result = await recordCashShiftMovement(database, user, matched[1], body, request.headers["idempotency-key"], requestId);
      respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
    }
    return;
  }
  if (path === "/api/v1/staff/expenses" && method === "GET") {
    requirePermission(user, "expensesRead");
    respondJson(response, 200, await listExpenses(database, { from: url.searchParams.get("from"), to: url.searchParams.get("to") }), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/expenses" && method === "POST") {
    requirePermission(user, "expensesRecord");
    const result = await recordExpense(database, user, body, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/inventory" && method === "GET") {
    requirePermission(user, "inventoryRead");
    respondJson(response, 200, await getInventory(database), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/purchase-orders" && method === "GET") {
    requirePermission(user, "inventoryRead");
    respondJson(response, 200, await listPurchaseOrders(database), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/supplier-invoices" && method === "GET") {
    requirePermission(user, "inventoryRead");
    respondJson(response, 200, await listSupplierInvoices(database), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/supplier-invoices" && method === "POST") {
    requirePermission(user, "inventoryManage");
    const result = await createSupplierInvoice(database, user, body, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, { invoice: result }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/supplier-invoices\/([a-f0-9-]{36})\/payments$/i)) && method === "POST") {
    requirePermission(user, "inventoryManage");
    const result = await recordSupplierPayment(database, user, matched[1], body, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, { payment: result }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/purchase-orders" && method === "POST") {
    requirePermission(user, "inventoryManage");
    const result = await createPurchaseOrder(database, user, body, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, { purchaseOrder: result }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/purchase-orders\/([a-f0-9-]{36})\/cancel$/i)) && method === "POST") {
    requirePermission(user, "inventoryManage");
    const result = await cancelPurchaseOrder(database, user, matched[1], requestId);
    respondJson(response, 200, { purchaseOrder: result }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/purchase-orders\/([a-f0-9-]{36})\/receipts$/i)) && method === "POST") {
    requirePermission(user, "inventoryManage");
    const result = await receiveInventory(database, user, { ...body, purchaseOrderId: matched[1] }, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/delivery/zones" && method === "GET") {
    requirePermission(user, "deliveryManage");
    respondJson(response, 200, await listDeliveryZones(database), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/delivery/zones" && method === "POST") {
    requirePermission(user, "deliveryManage");
    respondJson(response, 201, { zone: await createDeliveryZone(database, user, body, requestId) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/delivery\/zones\/([a-f0-9-]{36})$/i)) && method === "PATCH") {
    requirePermission(user, "deliveryManage");
    respondJson(response, 200, { zone: await updateDeliveryZone(database, user, matched[1], body, requestId) }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/delivery/jobs" && method === "GET") {
    requirePermission(user, "deliveryRead");
    respondJson(response, 200, await listDeliveryJobs(database, user), requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/delivery\/jobs\/([a-f0-9-]{36})$/i)) && method === "PATCH") {
    requirePermission(user, "deliveryUpdate");
    respondJson(response, 200, await updateDeliveryJob(database, user, matched[1], body, requestId), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/reservations" && method === "GET") {
    requirePermission(user, "reservationRead");
    respondJson(response, 200, await listReservations(database, url.searchParams.get("status") || "ACTIVE"), requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/reservations\/([a-f0-9-]{36})$/i)) && method === "PATCH") {
    requirePermission(user, "reservationManage");
    respondJson(response, 200, await transitionReservation(database, user, matched[1], body, requestId), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/inventory/items" && method === "POST") {
    requirePermission(user, "inventoryManage");
    respondJson(response, 201, { item: await createInventoryItem(database, user, body, requestId) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/inventory\/items\/([a-f0-9-]{36})$/i)) && method === "PATCH") {
    requirePermission(user, "inventoryManage");
    respondJson(response, 200, { item: await updateInventoryItem(database, user, matched[1], body, requestId) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/inventory\/items\/([a-f0-9-]{36})\/adjust$/i)) && method === "POST") {
    requirePermission(user, "inventoryManage");
    respondJson(response, 200, await adjustInventoryCount(database, user, matched[1], body, requestId), requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/inventory\/items\/([a-f0-9-]{36})\/waste$/i)) && method === "POST") {
    requirePermission(user, "inventoryWaste");
    const result = await recordInventoryWaste(database, user, matched[1], body, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/inventory/suppliers" && method === "POST") {
    requirePermission(user, "inventoryManage");
    respondJson(response, 201, { supplier: await createInventorySupplier(database, user, body, requestId) }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/inventory/receipts" && method === "POST") {
    requirePermission(user, "inventoryManage");
    const result = await receiveInventory(database, user, body, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/inventory\/recipes\/([A-Za-z0-9_-]{1,80})$/)) && method === "PUT") {
    requirePermission(user, "inventoryManage");
    respondJson(response, 200, { recipe: await setInventoryRecipe(database, user, matched[1], body, requestId) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/inventory\/recipes\/([A-Za-z0-9_-]{1,80})$/)) && method === "DELETE") {
    requirePermission(user, "inventoryManage");
    respondJson(response, 200, await deleteInventoryRecipe(database, user, matched[1], requestId), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/tables" && method === "GET") {
    requirePermission(user, "diningRead");
    const [tables, areas] = await Promise.all([listDiningTables(database, user), listDiningAreas(database)]);
    respondJson(response, 200, { tables, areas }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/tables/areas" && method === "POST") {
    requirePermission(user, "diningManage");
    respondJson(response, 201, { area: await createDiningArea(database, user, body, requestId) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/tables\/areas\/([a-f0-9-]{36})$/i)) && method === "PATCH") {
    requirePermission(user, "diningManage");
    respondJson(response, 200, { area: await updateDiningArea(database, user, matched[1], body, requestId) }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/tables" && method === "POST") {
    requirePermission(user, "diningManage");
    respondJson(response, 201, { table: await createDiningTable(database, user, body, requestId) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/tables\/([a-f0-9-]{36})$/i)) && method === "PATCH") {
    requirePermission(user, "diningManage");
    respondJson(response, 200, { table: await updateDiningTable(database, user, matched[1], body, requestId) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/tables\/([a-f0-9-]{36})\/open$/i)) && method === "POST") {
    requirePermission(user, "diningOpen");
    respondJson(response, 201, { session: await openDiningSession(database, user, matched[1], body, requestId) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/table-sessions\/([a-f0-9-]{36})$/i)) && method === "GET") {
    requirePermission(user, "diningRead");
    respondJson(response, 200, { session: await getDiningSession(database, user, matched[1]) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/table-sessions\/([a-f0-9-]{36})\/close$/i)) && method === "POST") {
    requirePermission(user, "diningOpen");
    respondJson(response, 200, await closeDiningSession(database, user, matched[1], requestId), requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/table-sessions\/([a-f0-9-]{36})\/orders$/i)) && method === "POST") {
    requirePermission(user, "waiterOrderCreate");
    const result = await createWaiterOrder(database, user, body, request.headers["idempotency-key"], requestId);
    respondJson(response, result.duplicate ? 200 : 201, {
      duplicate: result.duplicate,
      order: {
        id: result.order.id,
        displayCode: result.order.display_code,
        status: result.order.status,
        paymentStatus: result.order.payment_status,
        totalPaise: result.order.total_paise
      }
    }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/dashboard" && method === "GET") {
    requirePermission(user, "dashboardRead");
    const result = await database.query(
      `SELECT (SELECT COUNT(*)::INTEGER FROM orders WHERE outlet_id = $1 AND status = 'PENDING') AS pending,
              (SELECT COUNT(*)::INTEGER FROM orders WHERE outlet_id = $1 AND status IN ('CONFIRMED','PREPARING')) AS preparing,
              (SELECT COUNT(*)::INTEGER FROM orders WHERE outlet_id = $1 AND status = 'READY') AS ready,
              (SELECT COUNT(*)::INTEGER FROM orders WHERE outlet_id = $1 AND status = 'COMPLETED'
                 AND (created_at AT TIME ZONE 'Asia/Kolkata')::DATE = (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE) AS completed_today,
              COALESCE((SELECT SUM(p.amount_paise) FROM payments p JOIN orders o ON o.id = p.order_id
                 WHERE o.outlet_id = $1 AND (p.created_at AT TIME ZONE 'Asia/Kolkata')::DATE = (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE), 0)
              - COALESCE((SELECT SUM(r.amount_paise) FROM order_refunds r
                 WHERE r.outlet_id = $1 AND (r.created_at AT TIME ZONE 'Asia/Kolkata')::DATE = (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE), 0) AS collected_today_paise`,
      ["outlet-main"]
    );
    const counts = result.rows[0];
    respondJson(response, 200, {
      pending: counts.pending,
      preparing: counts.preparing,
      ready: counts.ready,
      completedToday: counts.completed_today,
      collectedTodayPaise: Number(counts.collected_today_paise)
    }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/menu" && method === "GET") {
    requirePermission(user, "menuRead");
    respondJson(response, 200, await getAdminCatalog(database), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/pos-menu" && method === "GET") {
    requirePermission(user, "ordersRead");
    respondJson(response, 200, { categories: await getPublicCatalog(database) }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/settings" && method === "GET") {
    requirePermission(user, "settingsWrite");
    respondJson(response, 200, await getOutletSettings(database), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/settings" && method === "PUT") {
    requirePermission(user, "settingsWrite");
    respondJson(response, 200, await updateOutletSettings(database, user, body, requestId), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/users" && method === "POST") {
    requirePermission(user, "staffManage");
    const created = await createStaffUser(database, body);
    await database.query(
      `INSERT INTO audit_logs(id, actor_user_id, action, entity_type, entity_id, details, request_id)
       VALUES($1, $2, 'STAFF_USER_CREATED', 'user', $3, $4::JSONB, $5)`,
      [randomUUID(), user.id, created.id, JSON.stringify({ username: created.username, role: created.role }), requestId]
    );
    respondJson(response, 201, { user: created }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/users" && method === "GET") {
    requirePermission(user, "staffManage");
    const result = await database.query("SELECT id, username, display_name, role, active, created_at FROM users ORDER BY created_at");
    respondJson(response, 200, { users: result.rows }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/users\/([a-f0-9-]{36})\/deactivate$/i)) && method === "POST") {
    requirePermission(user, "staffManage");
    if (matched[1] === user.id) throw new HttpError(409, "SELF_DEACTIVATION_BLOCKED", "Create another owner account before deactivating your own account.");
    const result = await database.transaction(async (tx) => {
      const userResult = await tx.query("UPDATE users SET active = FALSE, deactivated_at = NOW() WHERE id = $1 AND role <> 'OWNER' AND active = TRUE RETURNING id, username, role", [matched[1]]);
      if (!userResult.rows[0]) throw new HttpError(404, "STAFF_USER_NOT_FOUND", "Active staff account was not found.");
      await tx.query("DELETE FROM sessions WHERE user_id = $1", [matched[1]]);
      await tx.query(
        `INSERT INTO audit_logs(id, actor_user_id, action, entity_type, entity_id, details, request_id)
         VALUES($1, $2, 'STAFF_USER_DEACTIVATED', 'user', $3, $4::JSONB, $5)`,
        [randomUUID(), user.id, matched[1], JSON.stringify({ username: userResult.rows[0].username, role: userResult.rows[0].role }), requestId]
      );
      return userResult.rows[0];
    });
    respondJson(response, 200, { user: result }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/menu\/categories\/([a-z0-9-]+)$/i)) && method === "PATCH") {
    requirePermission(user, "menuWrite");
    respondJson(response, 200, await updateCategory(database, user, matched[1], body, requestId), requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/menu\/items\/([A-Z0-9-]+)$/i)) && method === "PATCH") {
    requirePermission(user, "menuWrite");
    respondJson(response, 200, await updateMenuItem(database, user, matched[1], body, requestId), requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/menu\/items\/([A-Z0-9-]+)\/variants$/i)) && method === "PUT") {
    requirePermission(user, "menuWrite");
    respondJson(response, 200, { variants: await replaceMenuVariants(database, user, matched[1], body, requestId) }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/orders" && method === "GET") {
    requirePermission(user, "ordersRead");
    respondJson(response, 200, { orders: await listStaffOrders(database, url.searchParams.get("status") || "ACTIVE", user.role) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/orders\/([a-f0-9-]{36})\/receipt-preview$/i)) && method === "GET") {
    requirePermission(user, "receiptPrint");
    respondJson(response, 200, { receipt: await getReceiptPreview(database, matched[1]) }, requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/orders" && method === "POST") {
    requirePermission(user, "posCreate");
    const idempotencyKey = request.headers["idempotency-key"];
    const result = await createPosOrder(database, user, body, idempotencyKey, requestId);
    respondJson(response, result.duplicate ? 200 : 201, {
      duplicate: result.duplicate,
      order: {
        id: result.order.id,
        displayCode: result.order.display_code,
        status: result.order.status,
        paymentStatus: result.order.payment_status,
        totalPaise: result.order.total_paise
      }
    }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/orders\/([a-f0-9-]{36})\/(accept|reject|cash-payment|complete|refunds|receipt-prints)$/i)) && method === "POST") {
    const [, orderId, action] = matched;
    if (action === "accept") {
      requirePermission(user, "ordersAccept");
      respondJson(response, 200, await acceptOrder(database, user, orderId, requestId), requestId, headers);
      return;
    }
    if (action === "reject") {
      requirePermission(user, "ordersAccept");
      respondJson(response, 200, await rejectOrder(database, user, orderId, body.reason, requestId), requestId, headers);
      return;
    }
    if (action === "cash-payment") {
      requirePermission(user, "paymentsReceive");
      respondJson(response, 200, await recordCashPayment(database, user, orderId, body, requestId), requestId, headers);
      return;
    }
    if (action === "complete") {
      requirePermission(user, "ordersManage");
      respondJson(response, 200, await completeOrder(database, user, orderId, requestId), requestId, headers);
      return;
    }
    if (action === "refunds") {
      requirePermission(user, "refundManage");
      const result = await recordCashRefund(database, user, orderId, body, request.headers["idempotency-key"], requestId);
      respondJson(response, result.duplicate ? 200 : 201, result, requestId, headers);
      return;
    }
    if (action === "receipt-prints") {
      requirePermission(user, "receiptPrint");
      const result = await recordReceiptPrintRequest(database, user, orderId, body, requestId);
      respondJson(response, 201, result, requestId, headers);
      return;
    }
  }
  if (path === "/api/v1/staff/kitchen/tickets" && method === "GET") {
    requirePermission(user, "kitchenRead");
    respondJson(response, 200, { tickets: await listKitchenTickets(database) }, requestId, headers);
    return;
  }
  if ((matched = path.match(/^\/api\/v1\/staff\/kitchen\/items\/([a-f0-9-]{36})$/i)) && method === "PATCH") {
    requirePermission(user, "kitchenUpdate");
    respondJson(response, 200, await updateKitchenItem(database, user, matched[1], body.status, requestId), requestId, headers);
    return;
  }
  if (path === "/api/v1/staff/audit" && method === "GET") {
    requirePermission(user, "auditRead");
    const result = await database.query(
      `SELECT id, actor_user_id, action, entity_type, entity_id, details, request_id, created_at
       FROM audit_logs ORDER BY created_at DESC LIMIT 100`
    );
    respondJson(response, 200, { entries: result.rows }, requestId, headers);
    return;
  }
  throw new HttpError(404, "STAFF_API_ROUTE_NOT_FOUND", "Staff API route was not found.");
}
