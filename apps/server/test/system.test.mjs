import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "node:http";
import { createDatabase, seedReferenceMenu } from "../database.mjs";
import { createApiServer } from "../api.mjs";

let database;
let server;
let baseUrl;

before(async () => {
  database = await createDatabase({ memory: true });
  await seedReferenceMenu(database);
  server = createServer((request, response) => { void createHandler(request, response); });
  const handler = createApiServer({ database, secureCookies: false, demoContentMode: false });
  createHandler = handler;
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await database?.close();
});

let createHandler;

function cookieParts(response) {
  return response.headers.getSetCookie().map((value) => value.split(";")[0]);
}

function csrfValue(cookies) {
  const cookie = cookies.find((value) => value.startsWith("alaina.csrf="));
  return cookie?.slice("alaina.csrf=".length) || "";
}

async function request(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    headers["X-AlAina-Request"] = "1";
    headers.Origin = baseUrl;
  }
  const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
  const contentType = response.headers.get("content-type") || "";
  const value = contentType.includes("application/json")
    ? await response.json()
    : contentType.startsWith("text/csv")
      ? new TextDecoder("utf-8", { ignoreBOM: true }).decode(await response.arrayBuffer())
      : await response.text();
  return { response, value, cookies: cookieParts(response) };
}

async function staffRequest(path, { cookies, csrf, ...options } = {}) {
  const headers = {
    Cookie: cookies.join("; "),
    "X-AlAina-Request": "1",
    "X-CSRF-Token": csrf,
    Origin: baseUrl,
    ...(options.headers || {})
  };
  return request(path, { ...options, headers, ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}) });
}

async function login(username, password) {
  const result = await request("/api/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl },
    body: JSON.stringify({ username, password })
  });
  assert.equal(result.response.status, 200, JSON.stringify(result.value));
  return { cookies: result.cookies, csrf: result.value.csrfToken, user: result.value.user };
}

function businessDateToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

test("restaurant system completes a verified web order and a cashier POS sale", async () => {
  const publicPage = await request("/");
  assert.equal(publicPage.response.status, 200);
  assert.match(publicPage.value, /Al Aina Restaurant/);
  assert.match(publicPage.value, /rel="manifest" href="\/manifest\.webmanifest"/);
  const manifest = await request("/manifest.webmanifest");
  assert.equal(manifest.response.status, 200);
  assert.match(manifest.response.headers.get("content-type"), /application\/manifest\+json/);
  assert.match(manifest.value, /"display": "standalone"/);
  const serviceWorker = await request("/service-worker.js");
  assert.equal(serviceWorker.response.status, 200);
  assert.match(serviceWorker.value, /url\.pathname\.startsWith\("\/api\/"\)/);
  const operationsPage = await request("/ops");
  assert.equal(operationsPage.response.status, 200);
  assert.match(operationsPage.value, /Create the <em>owner account\./);
  const receiptPage = await request("/receipt.html");
  assert.equal(receiptPage.response.status, 200);
  assert.match(receiptPage.value, /Print receipt/);
  assert.match(receiptPage.value, /noindex,nofollow/);
  const receiptStyle = await request("/assets/receipt.css");
  assert.equal(receiptStyle.response.status, 200);
  assert.match(receiptStyle.value, /@media print/);
  const receiptScript = await request("/assets/receipt.js");
  assert.equal(receiptScript.response.status, 200);
  assert.match(receiptScript.value, /window\.print\(\)/);
  for (const route of ["story", "offers", "gallery", "catering", "contact", "privacy", "terms", "refund-policy", "delivery-policy", "faq"]) {
    const publicContentRoute = await request(`/${route}`);
    assert.equal(publicContentRoute.response.status, 200, `/${route}`);
    assert.match(publicContentRoute.value, /id="page-sections"/);
  }
  const publicContentScript = await request("/assets/page.js");
  assert.equal(publicContentScript.response.status, 200);
  assert.match(publicContentScript.value, /textElement\("p", "", section\.body\)/);
  assert.doesNotMatch(publicContentScript.value, /innerHTML/);
  const bundledDemoContent = await request("/assets/demo-content.js");
  assert.equal(bundledDemoContent.response.status, 200);
  assert.match(bundledDemoContent.value, /DEMO COPY/);
  assert.match(bundledDemoContent.value, /samplePrice/);

  const health = await request("/health");
  assert.equal(health.response.status, 200);
  assert.equal(health.value.database, "embedded-postgresql-memory");

  const publicStart = await request("/api/v1/public/menu");
  assert.equal(publicStart.response.status, 200);
  assert.deepEqual(publicStart.value.categories, []);
  const setup = await request("/api/v1/setup/status");
  assert.equal(setup.value.needsOwnerSetup, true);

  const ownerCreate = await request("/api/v1/setup/owner", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl },
    body: JSON.stringify({ displayName: "System Owner", username: "system.owner", password: "system-test-password-123" })
  });
  assert.equal(ownerCreate.response.status, 201, JSON.stringify(ownerCreate.value));
  const owner = { cookies: ownerCreate.cookies, csrf: ownerCreate.value.csrfToken, user: ownerCreate.value.user };
  const businessToday = businessDateToday();

  const emptyStory = await request("/api/v1/public/pages/story");
  assert.equal(emptyStory.response.status, 404);
  const unconfirmedImage = await staffRequest("/api/v1/staff/content/pages/gallery", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: { version: 0, title: "The gallery", summary: "Gallery details.", metaDescription: "Restaurant photographs.", sections: [], gallery: [{ src: "/assets/app-icon.svg", alt: "Restaurant mark", caption: "", rightsConfirmed: false }], status: "DRAFT", ownerReviewed: false }
  });
  assert.equal(unconfirmedImage.response.status, 400);
  const contentDraft = await staffRequest("/api/v1/staff/content/pages/story", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: {
      version: 0, title: "Our story", eyebrow: "AL AINA", summary: "Restaurant introduction reviewed by the owner.",
      metaDescription: "A short restaurant description for customers.",
      sections: [{ heading: "The kitchen", body: "<script>alert('not executable')</script>" }],
      gallery: [{ src: "/assets/app-icon.svg", alt: "Al Aina mark", caption: "" , rightsConfirmed: true }],
      status: "DRAFT", ownerReviewed: false
    }
  });
  assert.equal(contentDraft.response.status, 200, JSON.stringify(contentDraft.value));
  assert.equal(contentDraft.value.page.version, 1);
  assert.equal((await request("/api/v1/public/pages/story")).response.status, 404);
  const publishedStory = await staffRequest("/api/v1/staff/content/pages/story", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: { ...contentDraft.value.page, version: 1, status: "PUBLISHED", ownerReviewed: true }
  });
  assert.equal(publishedStory.response.status, 200, JSON.stringify(publishedStory.value));
  const publicStory = await request("/api/v1/public/pages/story");
  assert.equal(publicStory.response.status, 200);
  assert.equal(publicStory.value.page.sections[0].body, "<script>alert('not executable')</script>");
  assert.equal(publicStory.value.page.gallery[0].rightsConfirmed, true);
  const staleContentWrite = await staffRequest("/api/v1/staff/content/pages/story", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: { ...contentDraft.value.page, version: 0, status: "DRAFT", ownerReviewed: false }
  });
  assert.equal(staleContentWrite.response.status, 409);
  const managerCreate = await staffRequest("/api/v1/staff/users", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { displayName: "Content Manager", username: "content.manager", role: "MANAGER", password: "manager-content-password-123" }
  });
  assert.equal(managerCreate.response.status, 201, JSON.stringify(managerCreate.value));
  const manager = await login("content.manager", "manager-content-password-123");
  const managerDraft = await staffRequest("/api/v1/staff/content/pages/offers", {
    cookies: manager.cookies, csrf: manager.csrf, method: "PUT",
    body: { version: 0, title: "Current offers", eyebrow: "THE TABLE", summary: "Owner-approved offer details will be added here.", metaDescription: "Current restaurant offers.", sections: [], gallery: [], status: "DRAFT", ownerReviewed: false }
  });
  assert.equal(managerDraft.response.status, 200, JSON.stringify(managerDraft.value));
  const managerPublish = await staffRequest("/api/v1/staff/content/pages/offers", {
    cookies: manager.cookies, csrf: manager.csrf, method: "PUT",
    body: { ...managerDraft.value.page, version: 1, status: "PUBLISHED", ownerReviewed: true }
  });
  assert.equal(managerPublish.response.status, 403);
  const managerEditPublished = await staffRequest("/api/v1/staff/content/pages/story", {
    cookies: manager.cookies, csrf: manager.csrf, method: "PUT",
    body: { ...publishedStory.value.page, status: "DRAFT", ownerReviewed: false }
  });
  assert.equal(managerEditPublished.response.status, 403);
  assert.equal((await request("/api/v1/public/pages/offers")).response.status, 404);

  const categories = await staffRequest("/api/v1/staff/menu", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(categories.value.categories.length, 7);
  assert.equal(categories.value.items.length, 37);
  assert.equal(categories.value.items.filter((item) => item.published || item.available).length, 0);

  const categoryPublishBeforeHindi = await staffRequest("/api/v1/staff/menu/categories/cat-01", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH",
    body: { nameEn: "ZAIQA-E-MURGH", nameHi: "", sourceVerified: true, published: true }
  });
  assert.equal(categoryPublishBeforeHindi.response.status, 409);

  const categoryUpdate = await staffRequest("/api/v1/staff/menu/categories/cat-01", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH",
    body: { nameEn: "ZAIQA-E-MURGH", nameHi: "परीक्षण श्रेणी", sourceVerified: true, published: true }
  });
  assert.equal(categoryUpdate.response.status, 200, JSON.stringify(categoryUpdate.value));

  const item = categories.value.items.find((row) => row.sku === "AL-M001-01");
  const variant = item.variants[0];
  const variantUpdate = await staffRequest(`/api/v1/staff/menu/items/${item.sku}/variants`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: { variants: [
      { id: variant.id, nameEn: "Test option", nameHi: "परीक्षण विकल्प", pricePaise: 14000, active: true },
      { id: item.variants[1].id, nameEn: "", nameHi: "", pricePaise: 24000, active: false }
    ] }
  });
  assert.equal(variantUpdate.response.status, 200, JSON.stringify(variantUpdate.value));

  const itemPublishBeforeSourceCheck = await staffRequest(`/api/v1/staff/menu/items/${item.sku}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH",
    body: { nameEn: "Chicken Tikka", nameHi: "चिकन टिक्का", dietaryClass: "NON_VEG", kitchenStation: "Tandoor", sourceVerified: false, published: true, available: true }
  });
  assert.equal(itemPublishBeforeSourceCheck.response.status, 409);

  const itemUpdate = await staffRequest(`/api/v1/staff/menu/items/${item.sku}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH",
    body: { nameEn: "Chicken Tikka", nameHi: "चिकन टिक्का", dietaryClass: "NON_VEG", kitchenStation: "Tandoor", sourceVerified: true, published: true, available: true }
  });
  assert.equal(itemUpdate.response.status, 200, JSON.stringify(itemUpdate.value));

  const invalidBooleanSettings = await staffRequest("/api/v1/staff/settings", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: { outletName: "Test outlet", acceptingOrders: "false", enabledOrderTypes: [], confirmTaxConfiguration: false, uniformTax: false, taxBasisPoints: null, taxInclusive: false, confirmPackagingTaxTreatment: false, packagingTaxable: false, minimumOrderPaise: 0, packagingFeePaise: 0 }
  });
  assert.equal(invalidBooleanSettings.response.status, 400);

  const settings = await staffRequest("/api/v1/staff/settings", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: {
      outletName: "Al Aina Test Outlet", address: "", phone: "", acceptingOrders: true,
      enabledOrderTypes: ["PICKUP"], confirmTaxConfiguration: true, uniformTax: true,
      taxBasisPoints: 500, taxInclusive: false, confirmPackagingTaxTreatment: true,
      packagingTaxable: true, minimumOrderPaise: 0, packagingFeePaise: 1000
    }
  });
  assert.equal(settings.response.status, 200, JSON.stringify(settings.value));

  const posMenuForCashier = await request("/api/v1/public/menu");
  assert.equal(posMenuForCashier.value.categories[0].items[0].variants[0].pricePaise, 14000);
  const quote = await request("/api/v1/public/quote", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl },
    body: JSON.stringify({ orderType: "PICKUP", items: [{ variantId: variant.id, quantity: 2, pricePaise: 1 }] })
  });
  assert.equal(quote.response.status, 200, JSON.stringify(quote.value));
  assert.equal(quote.value.subtotalPaise, 28000);
  assert.equal(quote.value.taxPaise, 1450);
  assert.equal(quote.value.totalPaise, 30450);

  const mobileTrackingToken = "ab".repeat(32);
  const webOrder = await request("/api/v1/public/orders", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "web-checkout-test-key-0001", "X-Order-Token-Create": mobileTrackingToken },
    body: JSON.stringify({ customerName: "Test Customer", customerPhone: "+919876543210", orderType: "PICKUP", expectedTotalPaise: quote.value.totalPaise, items: [{ variantId: variant.id, quantity: 2, pricePaise: 1 }] })
  });
  assert.equal(webOrder.response.status, 201, JSON.stringify(webOrder.value));
  assert.equal(webOrder.value.order.totalPaise, 30450);
  assert.equal(webOrder.value.trackingToken, mobileTrackingToken);

  const duplicate = await request("/api/v1/public/orders", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "web-checkout-test-key-0001", "X-Order-Token-Create": mobileTrackingToken },
    body: JSON.stringify({ customerName: "Test Customer", customerPhone: "+919876543210", orderType: "PICKUP", items: [{ variantId: variant.id, quantity: 2 }] })
  });
  assert.equal(duplicate.response.status, 200);
  assert.equal(duplicate.value.duplicate, true);
  assert.equal(duplicate.value.order.id, webOrder.value.order.id);

  const duplicateWithWrongSecret = await request("/api/v1/public/orders", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "web-checkout-test-key-0001", "X-Order-Token-Create": "cd".repeat(32) },
    body: JSON.stringify({ customerName: "Test Customer", customerPhone: "+919876543210", orderType: "PICKUP", items: [{ variantId: variant.id, quantity: 2 }] })
  });
  assert.equal(duplicateWithWrongSecret.response.status, 409);
  assert.equal(duplicateWithWrongSecret.value.error.code, "IDEMPOTENCY_KEY_CONFLICT");

  const staleQuote = await request("/api/v1/public/orders", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "web-stale-quote-test-key", "X-Order-Token-Create": "ef".repeat(32) },
    body: JSON.stringify({ customerName: "Test Customer", customerPhone: "+919876543210", orderType: "PICKUP", expectedTotalPaise: quote.value.totalPaise - 1, items: [{ variantId: variant.id, quantity: 2 }] })
  });
  assert.equal(staleQuote.response.status, 409);
  assert.equal(staleQuote.value.error.code, "QUOTE_CHANGED");

  const tracked = await request(`/api/v1/public/orders/${webOrder.value.order.id}`, { headers: { "X-Order-Token": webOrder.value.trackingToken } });
  assert.equal(tracked.response.status, 200);
  assert.equal(tracked.value.status, "PENDING");
  assert.equal("customerPhone" in tracked.value, false);
  const feedbackBeforeCompletion = await request(`/api/v1/public/orders/${webOrder.value.order.id}/feedback`, {
    method: "POST", headers: { "X-Order-Token": webOrder.value.trackingToken }, body: JSON.stringify({ rating: 5, comment: "Test feedback" })
  });
  assert.equal(feedbackBeforeCompletion.response.status, 409);
  const feedbackWithWrongToken = await request(`/api/v1/public/orders/${webOrder.value.order.id}/feedback`, {
    method: "POST", headers: { "X-Order-Token": "wrong-private-token-that-is-long-enough-to-check" }, body: JSON.stringify({ rating: 5 })
  });
  assert.equal(feedbackWithWrongToken.response.status, 404);

  const accept = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/accept`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(accept.response.status, 200, JSON.stringify(accept.value));
  const kitchen = await staffRequest("/api/v1/staff/kitchen/tickets", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(kitchen.value.tickets.length, 1);
  const kitchenItemId = kitchen.value.tickets[0].items[0].id;
  const startCooking = await staffRequest(`/api/v1/staff/kitchen/items/${kitchenItemId}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "COOKING" }
  });
  assert.equal(startCooking.response.status, 200);
  const markReady = await staffRequest(`/api/v1/staff/kitchen/items/${kitchenItemId}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "READY" }
  });
  assert.equal(markReady.response.status, 200);
  assert.equal(markReady.value.orderStatus, "READY");

  const cashPayment = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/cash-payment`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(cashPayment.response.status, 200);
  assert.equal(cashPayment.value.amountPaise, 30450);
  const complete = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/complete`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(complete.response.status, 200);
  assert.equal(complete.value.status, "COMPLETED");
  const customerFeedback = await request(`/api/v1/public/orders/${webOrder.value.order.id}/feedback`, {
    method: "POST", headers: { "X-Order-Token": webOrder.value.trackingToken }, body: JSON.stringify({ rating: 4, comment: "Good service; please keep the food warm." })
  });
  assert.equal(customerFeedback.response.status, 201, JSON.stringify(customerFeedback.value));
  assert.equal(customerFeedback.value.feedback.rating, 4);
  const duplicateCustomerFeedback = await request(`/api/v1/public/orders/${webOrder.value.order.id}/feedback`, {
    method: "POST", headers: { "X-Order-Token": webOrder.value.trackingToken }, body: JSON.stringify({ rating: 1, comment: "Changed retry body" })
  });
  assert.equal(duplicateCustomerFeedback.response.status, 200);
  assert.equal(duplicateCustomerFeedback.value.duplicate, true);
  assert.equal(duplicateCustomerFeedback.value.feedback.rating, 4);
  assert.equal(duplicateCustomerFeedback.value.feedback.displayCode, webOrder.value.order.displayCode);
  const trackingAfterFeedback = await request(`/api/v1/public/orders/${webOrder.value.order.id}`, { headers: { "X-Order-Token": webOrder.value.trackingToken } });
  assert.equal(trackingAfterFeedback.value.feedbackSubmitted, true);
  const feedbackList = await staffRequest("/api/v1/staff/feedback", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(feedbackList.response.status, 200);
  assert.ok(feedbackList.value.feedback.some((row) => row.id === customerFeedback.value.feedback.id));

  const refundWithoutShift = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/refunds`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "cash-refund-no-shift-001" },
    body: { amountPaise: 10000, reason: "Refund workflow check" }
  });
  assert.equal(refundWithoutShift.response.status, 409);
  assert.equal(refundWithoutShift.value.error.code, "CASH_SHIFT_REQUIRED");
  const refundShift = await staffRequest("/api/v1/staff/cash-shifts/open", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { openingCashPaise: 5000 }
  });
  assert.equal(refundShift.response.status, 201, JSON.stringify(refundShift.value));
  const refundDrawerShort = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/refunds`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "cash-refund-drawer-short-001" },
    body: { amountPaise: 10000, reason: "Insufficient drawer check" }
  });
  assert.equal(refundDrawerShort.response.status, 409);
  assert.equal(refundDrawerShort.value.error.code, "CASH_DRAWER_INSUFFICIENT");
  const refundOverCaptured = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/refunds`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "cash-refund-over-cap-0001" },
    body: { amountPaise: 30451, reason: "Over captured amount" }
  });
  assert.equal(refundOverCaptured.response.status, 409);
  assert.equal(refundOverCaptured.value.error.code, "REFUND_EXCEEDS_CAPTURED_AMOUNT");
  const refundFloat = await staffRequest(`/api/v1/staff/cash-shifts/${refundShift.value.shift.id}/movements`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "refund-float-payment-0001" },
    body: { type: "PAID_IN", amountPaise: 5000, note: "Add float for refund verification" }
  });
  assert.equal(refundFloat.response.status, 201, JSON.stringify(refundFloat.value));
  const partialRefundBody = { amountPaise: 10000, reason: "=HYPERLINK(\"https://example.test\",\"refund\")", reference: "TEST-REFUND-1" };
  const partialRefund = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/refunds`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "cash-refund-partial-0001" }, body: partialRefundBody
  });
  assert.equal(partialRefund.response.status, 201, JSON.stringify(partialRefund.value));
  assert.equal(partialRefund.value.refund.amountPaise, 10000);
  assert.equal(partialRefund.value.refundedPaise, 10000);
  assert.equal(partialRefund.value.refundablePaise, 20450);
  assert.equal(partialRefund.value.paymentStatus, "PAID");
  const duplicatePartialRefund = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/refunds`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "cash-refund-partial-0001" }, body: partialRefundBody
  });
  assert.equal(duplicatePartialRefund.response.status, 200);
  assert.equal(duplicatePartialRefund.value.duplicate, true);
  assert.equal(duplicatePartialRefund.value.refund.id, partialRefund.value.refund.id);
  assert.equal(duplicatePartialRefund.value.refundablePaise, 20450);
  const refundKeyConflict = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/refunds`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "cash-refund-partial-0001" },
    body: { ...partialRefundBody, amountPaise: 10001 }
  });
  assert.equal(refundKeyConflict.response.status, 409);
  assert.equal(refundKeyConflict.value.error.code, "IDEMPOTENCY_KEY_CONFLICT");
  const secondRefundFloat = await staffRequest(`/api/v1/staff/cash-shifts/${refundShift.value.shift.id}/movements`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "refund-float-payment-0002" },
    body: { type: "PAID_IN", amountPaise: 20450, note: "Cash ready for final refund verification" }
  });
  assert.equal(secondRefundFloat.response.status, 201);
  const finalRefund = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/refunds`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "cash-refund-final-000001" },
    body: { amountPaise: 20450, reason: "Refund remaining balance", reference: "TEST-REFUND-2" }
  });
  assert.equal(finalRefund.response.status, 201, JSON.stringify(finalRefund.value));
  assert.equal(finalRefund.value.refundedPaise, 30450);
  assert.equal(finalRefund.value.refundablePaise, 0);
  assert.equal(finalRefund.value.paymentStatus, "REFUNDED");
  const refundedOrder = await staffRequest("/api/v1/staff/orders?status=ALL", { cookies: owner.cookies, csrf: owner.csrf });
  const refundedOrderRow = refundedOrder.value.orders.find((row) => row.id === webOrder.value.order.id);
  assert.equal(refundedOrderRow.paymentStatus, "REFUNDED");
  assert.equal(refundedOrderRow.refundedPaise, 30450);
  assert.equal(refundedOrderRow.refundablePaise, 0);
  const publicRefundTracking = await request(`/api/v1/public/orders/${webOrder.value.order.id}`, {
    headers: { "X-Order-Token": webOrder.value.trackingToken }
  });
  assert.equal(publicRefundTracking.response.status, 200);
  assert.equal(publicRefundTracking.value.paymentStatus, "REFUNDED");
  assert.equal(publicRefundTracking.value.refundedPaise, 30450);
  const receiptPreview = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/receipt-preview`, { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(receiptPreview.response.status, 200, JSON.stringify(receiptPreview.value));
  assert.equal(receiptPreview.value.receipt.order.totalPaise, 30450);
  assert.equal(receiptPreview.value.receipt.capturedPaise, 30450);
  assert.equal(receiptPreview.value.receipt.refundedPaise, 30450);
  assert.equal(receiptPreview.value.receipt.nextCopyNumber, 1);
  assert.equal(receiptPreview.value.receipt.items.length, 1);
  const firstPrintRequest = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/receipt-prints`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { paperWidthMm: 80 }
  });
  assert.equal(firstPrintRequest.response.status, 201, JSON.stringify(firstPrintRequest.value));
  assert.equal(firstPrintRequest.value.copyNumber, 1);
  assert.equal(firstPrintRequest.value.reprint, false);
  const invalidPrintWidth = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/receipt-prints`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { paperWidthMm: 76 }
  });
  assert.equal(invalidPrintWidth.response.status, 400);
  const nextReceiptPreview = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/receipt-preview`, { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(nextReceiptPreview.value.receipt.nextCopyNumber, 2);
  const reprintRequest = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/receipt-prints`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { paperWidthMm: 58 }
  });
  assert.equal(reprintRequest.response.status, 201);
  assert.equal(reprintRequest.value.paperWidthMm, 58);
  assert.equal(reprintRequest.value.copyNumber, 2);
  assert.equal(reprintRequest.value.reprint, true);

  const cashierCreate = await staffRequest("/api/v1/staff/users", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { displayName: "Test Cashier", username: "test.cashier", role: "CASHIER", password: "cashier-test-password-123" }
  });
  assert.equal(cashierCreate.response.status, 201, JSON.stringify(cashierCreate.value));
  const cashier = await login("test.cashier", "cashier-test-password-123");
  const cashierRefundDenied = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/refunds`, {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST",
    headers: { "Idempotency-Key": "cash-refund-cashier-denied" }, body: { amountPaise: 1, reason: "Role test" }
  });
  assert.equal(cashierRefundDenied.response.status, 403);
  const waiterCreate = await staffRequest("/api/v1/staff/users", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { displayName: "Test Waiter", username: "test.waiter", role: "WAITER", password: "waiter-test-password-123" }
  });
  assert.equal(waiterCreate.response.status, 201, JSON.stringify(waiterCreate.value));

  const diningArea = await staffRequest("/api/v1/staff/tables/areas", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { name: "Main Hall", displayOrder: 1 }
  });
  assert.equal(diningArea.response.status, 201, JSON.stringify(diningArea.value));
  const diningTable = await staffRequest("/api/v1/staff/tables", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { tableCode: "T01", name: "Table 1", capacity: 4, areaId: diningArea.value.area.id }
  });
  assert.equal(diningTable.response.status, 201, JSON.stringify(diningTable.value));
  const reservationTable = await staffRequest("/api/v1/staff/tables", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { tableCode: "T02", name: "Table 2", capacity: 4, areaId: diningArea.value.area.id }
  });
  assert.equal(reservationTable.response.status, 201, JSON.stringify(reservationTable.value));
  const reservationTime = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const firstReservationBody = { guestName: "Reservation Guest", guestPhone: "+919876543210", guestCount: 3, requestedAt: reservationTime.toISOString(), guestNote: "Window seat if available" };
  const reservationRequest = await request("/api/v1/public/reservations", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "public-reservation-test-0001" },
    body: JSON.stringify(firstReservationBody)
  });
  assert.equal(reservationRequest.response.status, 201, JSON.stringify(reservationRequest.value));
  assert.equal(reservationRequest.value.reservation.status, "REQUESTED");
  const duplicateReservationRequest = await request("/api/v1/public/reservations", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "public-reservation-test-0001" },
    body: JSON.stringify(firstReservationBody)
  });
  assert.equal(duplicateReservationRequest.response.status, 200);
  assert.equal(duplicateReservationRequest.value.duplicate, true);
  const confirmReservation = await staffRequest(`/api/v1/staff/reservations/${reservationRequest.value.reservation.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH",
    body: { status: "CONFIRMED", tableId: reservationTable.value.table.id, durationMinutes: 90 }
  });
  assert.equal(confirmReservation.response.status, 200, JSON.stringify(confirmReservation.value));
  const overlapReservation = await request("/api/v1/public/reservations", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "public-reservation-test-0002" },
    body: JSON.stringify({ ...firstReservationBody, guestName: "Second Guest", guestCount: 2, requestedAt: new Date(reservationTime.getTime() + 30 * 60 * 1000).toISOString() })
  });
  assert.equal(overlapReservation.response.status, 201);
  const confirmOverlap = await staffRequest(`/api/v1/staff/reservations/${overlapReservation.value.reservation.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH",
    body: { status: "CONFIRMED", tableId: reservationTable.value.table.id, durationMinutes: 60 }
  });
  assert.equal(confirmOverlap.response.status, 409);
  const inventoryItem = await staffRequest("/api/v1/staff/inventory/items", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { sku: "RAW-CHICKEN", name: "Raw chicken", unit: "g", openingQuantity: 200, reorderLevel: 100 }
  });
  assert.equal(inventoryItem.response.status, 201, JSON.stringify(inventoryItem.value));
  const supplier = await staffRequest("/api/v1/staff/inventory/suppliers", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { name: "Test Poultry Supplier", phone: "0000000000", email: "supplier@example.test" }
  });
  assert.equal(supplier.response.status, 201, JSON.stringify(supplier.value));
  const recipe = await staffRequest(`/api/v1/staff/inventory/recipes/${variant.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT", body: { lines: [{ inventoryItemId: inventoryItem.value.item.id, quantity: 150 }] }
  });
  assert.equal(recipe.response.status, 200, JSON.stringify(recipe.value));

  const noOpenCashShift = await staffRequest("/api/v1/staff/cash-shifts/current", { cookies: cashier.cookies, csrf: cashier.csrf });
  assert.equal(noOpenCashShift.response.status, 200);
  assert.equal(noOpenCashShift.value.shift, null);
  const cashierPosWithoutShift = await staffRequest("/api/v1/staff/orders", {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", headers: { "Idempotency-Key": "pos-without-cash-shift-test-001" },
    body: { orderType: "PICKUP", items: [{ variantId: variant.id, quantity: 1 }] }
  });
  assert.equal(cashierPosWithoutShift.response.status, 409);
  const openedCashShift = await staffRequest("/api/v1/staff/cash-shifts/open", {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", body: { openingCashPaise: 10000 }
  });
  assert.equal(openedCashShift.response.status, 201, JSON.stringify(openedCashShift.value));
  const duplicateOpenCashShift = await staffRequest("/api/v1/staff/cash-shifts/open", {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", body: { openingCashPaise: 99999 }
  });
  assert.equal(duplicateOpenCashShift.response.status, 200);
  assert.equal(duplicateOpenCashShift.value.duplicate, true);
  assert.equal(duplicateOpenCashShift.value.shift.openingCashPaise, 10000);
  const cashIn = await staffRequest(`/api/v1/staff/cash-shifts/${openedCashShift.value.shift.id}/movements`, {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", headers: { "Idempotency-Key": "cash-shift-paid-in-test-001" },
    body: { type: "PAID_IN", amountPaise: 5000, note: "Test change float" }
  });
  assert.equal(cashIn.response.status, 201, JSON.stringify(cashIn.value));
  const cashInDuplicate = await staffRequest(`/api/v1/staff/cash-shifts/${openedCashShift.value.shift.id}/movements`, {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", headers: { "Idempotency-Key": "cash-shift-paid-in-test-001" },
    body: { type: "PAID_IN", amountPaise: 5000, note: "Test change float" }
  });
  assert.equal(cashInDuplicate.response.status, 200);
  assert.equal(cashInDuplicate.value.duplicate, true);
  const posMenu = await staffRequest("/api/v1/staff/pos-menu", { cookies: cashier.cookies, csrf: cashier.csrf });
  assert.equal(posMenu.response.status, 200, JSON.stringify(posMenu.value));
  assert.equal(posMenu.value.categories[0].items[0].variants[0].id, variant.id);
  const posOrder = await staffRequest("/api/v1/staff/orders", {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST",
    headers: { "Idempotency-Key": "pos-checkout-test-key-00001" },
    body: { orderType: "PICKUP", items: [{ variantId: variant.id, quantity: 1 }] }
  });
  assert.equal(posOrder.response.status, 201, JSON.stringify(posOrder.value));
  const posPayment = await staffRequest(`/api/v1/staff/orders/${posOrder.value.order.id}/cash-payment`, {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", body: {}
  });
  assert.equal(posPayment.response.status, 200);

  const dineInOrder = await staffRequest("/api/v1/staff/orders", {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST",
    headers: { "Idempotency-Key": "pos-dinein-test-key-00001" },
    body: { orderType: "DINE_IN", customerName: "Private Test Guest", customerPhone: "+919876543210", items: [{ variantId: variant.id, quantity: 1 }] }
  });
  assert.equal(dineInOrder.response.status, 201, JSON.stringify(dineInOrder.value));
  const closeWithUnpaid = await staffRequest(`/api/v1/staff/cash-shifts/${openedCashShift.value.shift.id}/close`, {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", body: { countedCashPaise: 50000 }
  });
  assert.equal(closeWithUnpaid.response.status, 409);
  const dineInCashPayment = await staffRequest(`/api/v1/staff/orders/${dineInOrder.value.order.id}/cash-payment`, {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", body: {}
  });
  assert.equal(dineInCashPayment.response.status, 200);
  const cashOut = await staffRequest(`/api/v1/staff/cash-shifts/${openedCashShift.value.shift.id}/movements`, {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", headers: { "Idempotency-Key": "cash-shift-paid-out-test-01" },
    body: { type: "PAID_OUT", amountPaise: 1000, note: "Test safe drop" }
  });
  assert.equal(cashOut.response.status, 201);
  const currentCashShift = await staffRequest("/api/v1/staff/cash-shifts/current", { cookies: cashier.cookies, csrf: cashier.csrf });
  const expectedShiftCash = 10000 + 5000 + posOrder.value.order.totalPaise + dineInOrder.value.order.totalPaise - 1000;
  assert.equal(currentCashShift.value.shift.expectedCashPaise, expectedShiftCash);
  assert.equal(currentCashShift.value.shift.cashPaymentCount, 2);
  const closedCashShift = await staffRequest(`/api/v1/staff/cash-shifts/${openedCashShift.value.shift.id}/close`, {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", body: { countedCashPaise: expectedShiftCash - 100, note: "Test variance" }
  });
  assert.equal(closedCashShift.response.status, 200, JSON.stringify(closedCashShift.value));
  assert.equal(closedCashShift.value.shift.expectedCashPaise, expectedShiftCash);
  assert.equal(closedCashShift.value.shift.variancePaise, -100);
  const cashShiftHistory = await staffRequest("/api/v1/staff/cash-shifts", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(cashShiftHistory.response.status, 200);
  assert.equal(cashShiftHistory.value.shifts.find((shift) => shift.id === openedCashShift.value.shift.id).variancePaise, -100);
  const cashierCannotReadOtherShiftHistory = await staffRequest("/api/v1/staff/cash-shifts", { cookies: cashier.cookies, csrf: cashier.csrf });
  assert.equal(cashierCannotReadOtherShiftHistory.response.status, 403);
  const cashierPostClosePos = await staffRequest("/api/v1/staff/orders", {
    cookies: cashier.cookies, csrf: cashier.csrf, method: "POST", headers: { "Idempotency-Key": "pos-after-cash-shift-close-01" },
    body: { orderType: "PICKUP", items: [{ variantId: variant.id, quantity: 1 }] }
  });
  assert.equal(cashierPostClosePos.response.status, 409);

  const waiter = await login("test.waiter", "waiter-test-password-123");
  const waiterReceiptDenied = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/receipt-preview`, { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterReceiptDenied.response.status, 403);
  const waiterFeedbackDenied = await staffRequest("/api/v1/staff/feedback", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterFeedbackDenied.response.status, 403);
  const waiterMenu = await staffRequest("/api/v1/staff/pos-menu", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterMenu.response.status, 200);
  const waiterInventoryDenied = await staffRequest("/api/v1/staff/inventory", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterInventoryDenied.response.status, 403);
  const waiterPurchaseOrdersDenied = await staffRequest("/api/v1/staff/purchase-orders", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterPurchaseOrdersDenied.response.status, 403);
  const waiterSupplierInvoicesDenied = await staffRequest("/api/v1/staff/supplier-invoices", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterSupplierInvoicesDenied.response.status, 403);
  const waiterTablesBefore = await staffRequest("/api/v1/staff/tables", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterTablesBefore.response.status, 200);
  assert.equal(waiterTablesBefore.value.tables.find((table) => table.id === diningTable.value.table.id).session, null);
  assert.equal(waiterTablesBefore.value.tables.find((table) => table.id === reservationTable.value.table.id).session, null);
  const seatReservation = await staffRequest(`/api/v1/staff/reservations/${reservationRequest.value.reservation.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "SEATED", assignedWaiterUserId: waiter.user.id }
  });
  assert.equal(seatReservation.response.status, 200, JSON.stringify(seatReservation.value));
  const reservationSessionId = seatReservation.value.reservation.diningSessionId;
  const waiterTablesAfterSeating = await staffRequest("/api/v1/staff/tables", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.ok(waiterTablesAfterSeating.value.tables.find((table) => table.id === reservationTable.value.table.id).session);
  const closeReservationSession = await staffRequest(`/api/v1/staff/table-sessions/${reservationSessionId}/close`, {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST", body: {}
  });
  assert.equal(closeReservationSession.response.status, 200);
  const completedReservation = await staffRequest("/api/v1/staff/reservations?status=ALL", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(completedReservation.value.reservations.find((row) => row.id === reservationRequest.value.reservation.id).status, "COMPLETED");
  const capacityExceeded = await staffRequest(`/api/v1/staff/tables/${diningTable.value.table.id}/open`, {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST", body: { guestCount: 5 }
  });
  assert.equal(capacityExceeded.response.status, 409);
  const waiterOpen = await staffRequest(`/api/v1/staff/tables/${diningTable.value.table.id}/open`, {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST", body: { guestCount: 2 }
  });
  assert.equal(waiterOpen.response.status, 201, JSON.stringify(waiterOpen.value));
  const stockCount = await staffRequest(`/api/v1/staff/inventory/items/${inventoryItem.value.item.id}/adjust`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { countedQuantity: 100, reason: "Test count before service" }
  });
  assert.equal(stockCount.response.status, 200);
  const secondOpen = await staffRequest(`/api/v1/staff/tables/${diningTable.value.table.id}/open`, {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST", body: { guestCount: 2 }
  });
  assert.equal(secondOpen.response.status, 409);
  const waiterSessionId = waiterOpen.value.session.id;
  const waiterOrderBody = { diningSessionId: waiterSessionId, orderType: "DINE_IN", items: [{ variantId: variant.id, quantity: 1, instructions: "No onions" }] };
  const waiterOrder = await staffRequest(`/api/v1/staff/table-sessions/${waiterSessionId}/orders`, {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST", headers: { "Idempotency-Key": "waiter-table-order-test-0001" }, body: waiterOrderBody
  });
  assert.equal(waiterOrder.response.status, 201, JSON.stringify(waiterOrder.value));
  assert.equal(waiterOrder.value.order.status, "CONFIRMED");
  const waiterOrderDuplicate = await staffRequest(`/api/v1/staff/table-sessions/${waiterSessionId}/orders`, {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST", headers: { "Idempotency-Key": "waiter-table-order-test-0001" }, body: waiterOrderBody
  });
  assert.equal(waiterOrderDuplicate.response.status, 200);
  assert.equal(waiterOrderDuplicate.value.duplicate, true);
  assert.equal(waiterOrderDuplicate.value.order.id, waiterOrder.value.order.id);
  const waiterSession = await staffRequest(`/api/v1/staff/table-sessions/${waiterSessionId}`, { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterSession.response.status, 200);
  assert.equal(waiterSession.value.session.orders[0].source, "WAITER");
  assert.equal(waiterSession.value.session.orders[0].paymentStatus, "UNPAID");
  const waiterTickets = await staffRequest("/api/v1/staff/kitchen/tickets", { cookies: owner.cookies, csrf: owner.csrf });
  const waiterTicket = waiterTickets.value.tickets.find((ticket) => ticket.orderCode === waiterOrder.value.order.displayCode);
  assert.ok(waiterTicket, "waiter order should produce a kitchen ticket");
  assert.equal(waiterTicket.items[0].instructions, "No onions");
  const insufficientStock = await staffRequest(`/api/v1/staff/kitchen/items/${waiterTicket.items[0].id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "COOKING" }
  });
  assert.equal(insufficientStock.response.status, 409);
  const receipt = await staffRequest("/api/v1/staff/inventory/receipts", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "inventory-receipt-test-0001" },
    body: { supplierId: supplier.value.supplier.id, reference: "INV-001", lines: [{ inventoryItemId: inventoryItem.value.item.id, quantity: 200, lineTotalPaise: 240000 }] }
  });
  assert.equal(receipt.response.status, 201, JSON.stringify(receipt.value));
  const duplicateReceipt = await staffRequest("/api/v1/staff/inventory/receipts", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "inventory-receipt-test-0001" },
    body: { supplierId: supplier.value.supplier.id, reference: "INV-001", lines: [{ inventoryItemId: inventoryItem.value.item.id, quantity: 200, lineTotalPaise: 240000 }] }
  });
  assert.equal(duplicateReceipt.response.status, 200);
  assert.equal(duplicateReceipt.value.duplicate, true);
  const stockAfterReceipt = await staffRequest("/api/v1/staff/inventory", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(stockAfterReceipt.value.items.find((item) => item.id === inventoryItem.value.item.id).onHand, 300);
  const purchaseOrder = await staffRequest("/api/v1/staff/purchase-orders", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-order-test-request-0001" },
    body: { supplierId: supplier.value.supplier.id, reference: "PO-TEST-001", note: "Partial receipt test", lines: [{ inventoryItemId: inventoryItem.value.item.id, quantity: 300, expectedLineTotalPaise: 360000 }] }
  });
  assert.equal(purchaseOrder.response.status, 201, JSON.stringify(purchaseOrder.value));
  const duplicatePurchaseOrder = await staffRequest("/api/v1/staff/purchase-orders", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-order-test-request-0001" },
    body: { supplierId: supplier.value.supplier.id, reference: "PO-TEST-001", note: "Partial receipt test", lines: [{ inventoryItemId: inventoryItem.value.item.id, quantity: 300, expectedLineTotalPaise: 360000 }] }
  });
  assert.equal(duplicatePurchaseOrder.response.status, 200);
  assert.equal(duplicatePurchaseOrder.value.purchaseOrder.duplicate, true);
  const purchaseOrderList = await staffRequest("/api/v1/staff/purchase-orders", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(purchaseOrderList.response.status, 200);
  const purchaseOrderLine = purchaseOrderList.value.purchaseOrders.find((row) => row.id === purchaseOrder.value.purchaseOrder.id).lines[0];
  assert.equal(purchaseOrderLine.outstandingQuantity, 300);
  const purchaseReceipt = await staffRequest(`/api/v1/staff/purchase-orders/${purchaseOrder.value.purchaseOrder.id}/receipts`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-partial-receipt-0001" },
    body: { reference: "GRN-TEST-001", lines: [{ purchaseOrderLineId: purchaseOrderLine.id, inventoryItemId: inventoryItem.value.item.id, quantity: 100, lineTotalPaise: 120000 }] }
  });
  assert.equal(purchaseReceipt.response.status, 201, JSON.stringify(purchaseReceipt.value));
  const overReceipt = await staffRequest(`/api/v1/staff/purchase-orders/${purchaseOrder.value.purchaseOrder.id}/receipts`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-over-receipt-0001" },
    body: { lines: [{ purchaseOrderLineId: purchaseOrderLine.id, inventoryItemId: inventoryItem.value.item.id, quantity: 201 }] }
  });
  assert.equal(overReceipt.response.status, 409);
  const partialPurchaseOrderList = await staffRequest("/api/v1/staff/purchase-orders", { cookies: owner.cookies, csrf: owner.csrf });
  const partiallyReceivedOrder = partialPurchaseOrderList.value.purchaseOrders.find((row) => row.id === purchaseOrder.value.purchaseOrder.id);
  assert.equal(partiallyReceivedOrder.status, "PARTIALLY_RECEIVED");
  assert.equal(partiallyReceivedOrder.lines[0].receivedQuantity, 100);
  assert.equal(partiallyReceivedOrder.lines[0].outstandingQuantity, 200);
  const finishPurchaseReceipt = await staffRequest(`/api/v1/staff/purchase-orders/${purchaseOrder.value.purchaseOrder.id}/receipts`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-final-receipt-0001" },
    body: { lines: [{ purchaseOrderLineId: purchaseOrderLine.id, inventoryItemId: inventoryItem.value.item.id, quantity: 200, lineTotalPaise: 240000 }] }
  });
  assert.equal(finishPurchaseReceipt.response.status, 201, JSON.stringify(finishPurchaseReceipt.value));
  const receivedPurchaseOrderList = await staffRequest("/api/v1/staff/purchase-orders", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(receivedPurchaseOrderList.value.purchaseOrders.find((row) => row.id === purchaseOrder.value.purchaseOrder.id).status, "RECEIVED");
  const duplicatePurchaseReceipt = await staffRequest(`/api/v1/staff/purchase-orders/${purchaseOrder.value.purchaseOrder.id}/receipts`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-final-receipt-0001" },
    body: { lines: [{ purchaseOrderLineId: purchaseOrderLine.id, inventoryItemId: inventoryItem.value.item.id, quantity: 200, lineTotalPaise: 240000 }] }
  });
  assert.equal(duplicatePurchaseReceipt.response.status, 200);
  assert.equal(duplicatePurchaseReceipt.value.duplicate, true);
  const supplierInvoice = await staffRequest("/api/v1/staff/supplier-invoices", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "supplier-invoice-test-0001" },
    body: { supplierId: supplier.value.supplier.id, purchaseOrderId: purchaseOrder.value.purchaseOrder.id, invoiceNumber: "SUP-INV-001", invoiceDate: businessToday, dueDate: businessToday, totalPaise: 360000, receiptIds: [purchaseReceipt.value.id, finishPurchaseReceipt.value.id] }
  });
  assert.equal(supplierInvoice.response.status, 201, JSON.stringify(supplierInvoice.value));
  const duplicateSupplierInvoice = await staffRequest("/api/v1/staff/supplier-invoices", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "supplier-invoice-test-0001" },
    body: { supplierId: supplier.value.supplier.id, purchaseOrderId: purchaseOrder.value.purchaseOrder.id, invoiceNumber: "SUP-INV-001", invoiceDate: businessToday, dueDate: businessToday, totalPaise: 360000, receiptIds: [purchaseReceipt.value.id, finishPurchaseReceipt.value.id] }
  });
  assert.equal(duplicateSupplierInvoice.response.status, 200);
  assert.equal(duplicateSupplierInvoice.value.invoice.duplicate, true);
  const reusedReceiptInvoice = await staffRequest("/api/v1/staff/supplier-invoices", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "supplier-invoice-second-test-01" },
    body: { supplierId: supplier.value.supplier.id, invoiceNumber: "SUP-INV-002", invoiceDate: businessToday, totalPaise: 120000, receiptIds: [purchaseReceipt.value.id] }
  });
  assert.equal(reusedReceiptInvoice.response.status, 409);
  const invoicesBeforePayment = await staffRequest("/api/v1/staff/supplier-invoices", { cookies: owner.cookies, csrf: owner.csrf });
  const matchedInvoice = invoicesBeforePayment.value.invoices.find((row) => row.id === supplierInvoice.value.invoice.id);
  assert.equal(matchedInvoice.receipts.length, 2);
  assert.equal(matchedInvoice.outstandingPaise, 360000);
  const partialSupplierPayment = await staffRequest(`/api/v1/staff/supplier-invoices/${supplierInvoice.value.invoice.id}/payments`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "supplier-payment-partial-0001" },
    body: { amountPaise: 100000, paymentMethod: "BANK_TRANSFER", reference: "UTR-TEST-001" }
  });
  assert.equal(partialSupplierPayment.response.status, 201, JSON.stringify(partialSupplierPayment.value));
  assert.equal(partialSupplierPayment.value.payment.status, "PARTIALLY_PAID");
  const duplicateSupplierPayment = await staffRequest(`/api/v1/staff/supplier-invoices/${supplierInvoice.value.invoice.id}/payments`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "supplier-payment-partial-0001" },
    body: { amountPaise: 100000, paymentMethod: "BANK_TRANSFER", reference: "UTR-TEST-001" }
  });
  assert.equal(duplicateSupplierPayment.response.status, 200);
  assert.equal(duplicateSupplierPayment.value.payment.duplicate, true);
  const supplierOverpayment = await staffRequest(`/api/v1/staff/supplier-invoices/${supplierInvoice.value.invoice.id}/payments`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "supplier-payment-overpay-001" },
    body: { amountPaise: 260001, paymentMethod: "BANK_TRANSFER" }
  });
  assert.equal(supplierOverpayment.response.status, 409);
  const finalSupplierPayment = await staffRequest(`/api/v1/staff/supplier-invoices/${supplierInvoice.value.invoice.id}/payments`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "supplier-payment-final-0001" },
    body: { amountPaise: 260000, paymentMethod: "BANK_TRANSFER", reference: "UTR-TEST-002" }
  });
  assert.equal(finalSupplierPayment.response.status, 201);
  assert.equal(finalSupplierPayment.value.payment.status, "PAID");
  const paidSupplierInvoices = await staffRequest("/api/v1/staff/supplier-invoices", { cookies: owner.cookies, csrf: owner.csrf });
  const paidInvoice = paidSupplierInvoices.value.invoices.find((row) => row.id === supplierInvoice.value.invoice.id);
  assert.equal(paidInvoice.status, "PAID");
  assert.equal(paidInvoice.outstandingPaise, 0);
  const cancelPurchaseOrderDraft = await staffRequest("/api/v1/staff/purchase-orders", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-order-cancel-test-01" },
    body: { supplierId: supplier.value.supplier.id, reference: "PO-TEST-CANCEL", lines: [{ inventoryItemId: inventoryItem.value.item.id, quantity: 50 }] }
  });
  assert.equal(cancelPurchaseOrderDraft.response.status, 201);
  const cancelOrderLine = (await staffRequest("/api/v1/staff/purchase-orders", { cookies: owner.cookies, csrf: owner.csrf })).value.purchaseOrders.find((row) => row.id === cancelPurchaseOrderDraft.value.purchaseOrder.id).lines[0];
  const cancelOrderPartialReceipt = await staffRequest(`/api/v1/staff/purchase-orders/${cancelPurchaseOrderDraft.value.purchaseOrder.id}/receipts`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-cancel-partial-rcpt-01" },
    body: { lines: [{ purchaseOrderLineId: cancelOrderLine.id, inventoryItemId: inventoryItem.value.item.id, quantity: 10 }] }
  });
  assert.equal(cancelOrderPartialReceipt.response.status, 201);
  const cancelPurchaseOrderResult = await staffRequest(`/api/v1/staff/purchase-orders/${cancelPurchaseOrderDraft.value.purchaseOrder.id}/cancel`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(cancelPurchaseOrderResult.response.status, 200);
  assert.equal(cancelPurchaseOrderResult.value.purchaseOrder.status, "CANCELLED");
  const cancelledOrderReceipt = await staffRequest(`/api/v1/staff/purchase-orders/${cancelPurchaseOrderDraft.value.purchaseOrder.id}/receipts`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "purchase-cancel-late-rcpt-001" },
    body: { lines: [{ purchaseOrderLineId: cancelOrderLine.id, inventoryItemId: inventoryItem.value.item.id, quantity: 40 }] }
  });
  assert.equal(cancelledOrderReceipt.response.status, 409);
  const stockAfterPurchaseReceipts = await staffRequest("/api/v1/staff/inventory", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(stockAfterPurchaseReceipts.value.items.find((item) => item.id === inventoryItem.value.item.id).onHand, 610);
  const waiterCook = await staffRequest(`/api/v1/staff/kitchen/items/${waiterTicket.items[0].id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "COOKING" }
  });
  assert.equal(waiterCook.response.status, 200, JSON.stringify(waiterCook.value));
  assert.equal(waiterCook.value.inventoryConsumption.reason, "RECIPE_CONSUMED");
  const stockAfterCooking = await staffRequest("/api/v1/staff/inventory", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(stockAfterCooking.value.items.find((item) => item.id === inventoryItem.value.item.id).onHand, 460);
  const waiterReady = await staffRequest(`/api/v1/staff/kitchen/items/${waiterTicket.items[0].id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "READY" }
  });
  assert.equal(waiterReady.response.status, 200);
  const waiterPayment = await staffRequest(`/api/v1/staff/orders/${waiterOrder.value.order.id}/cash-payment`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(waiterPayment.response.status, 200);
  const waiterComplete = await staffRequest(`/api/v1/staff/orders/${waiterOrder.value.order.id}/complete`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(waiterComplete.response.status, 200);
  const waste = await staffRequest(`/api/v1/staff/inventory/items/${inventoryItem.value.item.id}/waste`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "inventory-waste-test-0001" },
    body: { quantity: 25, reason: "Test spoilage" }
  });
  assert.equal(waste.response.status, 201);
  const duplicateWaste = await staffRequest(`/api/v1/staff/inventory/items/${inventoryItem.value.item.id}/waste`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "inventory-waste-test-0001" },
    body: { quantity: 25, reason: "Test spoilage" }
  });
  assert.equal(duplicateWaste.response.status, 200);
  assert.equal(duplicateWaste.value.duplicate, true);
  const inventoryCount = await staffRequest(`/api/v1/staff/inventory/items/${inventoryItem.value.item.id}/adjust`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { countedQuantity: 130, reason: "Test final count" }
  });
  assert.equal(inventoryCount.response.status, 200);
  const inventoryFinal = await staffRequest("/api/v1/staff/inventory", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(inventoryFinal.value.items.find((item) => item.id === inventoryItem.value.item.id).onHand, 130);
  assert.equal(inventoryFinal.value.recipes[0].lines[0].quantity, 150);
  assert.ok(inventoryFinal.value.movements.some((movement) => movement.type === "COOKING" && movement.quantity === -150));
  const waiterClose = await staffRequest(`/api/v1/staff/table-sessions/${waiterSessionId}/close`, {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST", body: {}
  });
  assert.equal(waiterClose.response.status, 200);
  assert.equal(waiterClose.value.status, "CLOSED");
  const waiterTablesAfter = await staffRequest("/api/v1/staff/tables", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterTablesAfter.value.tables.find((table) => table.id === diningTable.value.table.id).session, null);
  const waiterCannotConfigureTables = await staffRequest("/api/v1/staff/tables", {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST",
    body: { tableCode: "T02", name: "Table 2", capacity: 2, areaId: diningArea.value.area.id }
  });
  assert.equal(waiterCannotConfigureTables.response.status, 403);
  const waiterDashboard = await staffRequest("/api/v1/staff/dashboard", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterDashboard.response.status, 403);
  const waiterCompleteOtherOrder = await staffRequest(`/api/v1/staff/orders/${webOrder.value.order.id}/complete`, {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST", body: {}
  });
  assert.equal(waiterCompleteOtherOrder.response.status, 404);
  const waiterOrders = await staffRequest("/api/v1/staff/orders?status=ALL", { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterOrders.response.status, 200);
  assert.equal(waiterOrders.value.orders.length, 2);
  assert.ok(waiterOrders.value.orders.every((order) => order.orderType === "DINE_IN"));
  assert.ok(waiterOrders.value.orders.every((order) => order.customerPhone === null && order.customerName === null));
  const waiterPosOrder = await staffRequest("/api/v1/staff/orders", {
    cookies: waiter.cookies, csrf: waiter.csrf, method: "POST",
    headers: { "Idempotency-Key": "waiter-pos-order-test-001" },
    body: { orderType: "DINE_IN", items: [{ variantId: variant.id, quantity: 1 }] }
  });
  assert.equal(waiterPosOrder.response.status, 403);

  const deliveryZone = await staffRequest("/api/v1/staff/delivery/zones", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { name: "Central test area", postalCodes: ["110001", "110002"], deliveryFeePaise: 3000, minimumOrderPaise: 25000, estimatedMinutes: 40 }
  });
  assert.equal(deliveryZone.response.status, 201, JSON.stringify(deliveryZone.value));
  const overlappingZone = await staffRequest("/api/v1/staff/delivery/zones", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { name: "Duplicate test area", postalCodes: ["110002"], deliveryFeePaise: 0, minimumOrderPaise: 0, estimatedMinutes: 30 }
  });
  assert.equal(overlappingZone.response.status, 409);

  const deliverySettingsUnconfirmed = await staffRequest("/api/v1/staff/settings", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: {
      outletName: "Al Aina Test Outlet", address: "", phone: "", acceptingOrders: true,
      enabledOrderTypes: ["PICKUP", "DELIVERY"], confirmTaxConfiguration: true, uniformTax: true,
      taxBasisPoints: 500, taxInclusive: false, confirmPackagingTaxTreatment: true, packagingTaxable: true,
      minimumOrderPaise: 0, packagingFeePaise: 1000, confirmDeliveryTaxTreatment: false, deliveryTaxable: false
    }
  });
  assert.equal(deliverySettingsUnconfirmed.response.status, 409);
  const deliverySettings = await staffRequest("/api/v1/staff/settings", {
    cookies: owner.cookies, csrf: owner.csrf, method: "PUT",
    body: {
      outletName: "Al Aina Test Outlet", address: "", phone: "", acceptingOrders: true,
      enabledOrderTypes: ["PICKUP", "DELIVERY"], confirmTaxConfiguration: true, uniformTax: true,
      taxBasisPoints: 500, taxInclusive: false, confirmPackagingTaxTreatment: true, packagingTaxable: true,
      minimumOrderPaise: 0, packagingFeePaise: 1000, confirmDeliveryTaxTreatment: true, deliveryTaxable: false
    }
  });
  assert.equal(deliverySettings.response.status, 200, JSON.stringify(deliverySettings.value));
  const deliveryQuote = await request("/api/v1/public/quote", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl },
    body: JSON.stringify({ orderType: "DELIVERY", postalCode: "110001", items: [{ variantId: variant.id, quantity: 2 }] })
  });
  assert.equal(deliveryQuote.response.status, 200, JSON.stringify(deliveryQuote.value));
  assert.equal(deliveryQuote.value.deliveryPaise, 3000);
  assert.equal(deliveryQuote.value.totalPaise, 33450);
  assert.equal(deliveryQuote.value.deliveryZoneName, "Central test area");
  const deliveryUnavailable = await request("/api/v1/public/quote", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl },
    body: JSON.stringify({ orderType: "DELIVERY", postalCode: "999999", items: [{ variantId: variant.id, quantity: 2 }] })
  });
  assert.equal(deliveryUnavailable.response.status, 409);
  const belowDeliveryMinimum = await request("/api/v1/public/orders", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "delivery-under-min-test-01" },
    body: JSON.stringify({ customerName: "Delivery Test", customerPhone: "+919876543210", orderType: "DELIVERY", deliveryAddress: "1 Test Street", postalCode: "110001", items: [{ variantId: variant.id, quantity: 1 }] })
  });
  assert.equal(belowDeliveryMinimum.response.status, 409);
  const deliveryOrder = await request("/api/v1/public/orders", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "delivery-order-test-key-01" },
    body: JSON.stringify({ customerName: "Delivery Test", customerPhone: "+919876543210", orderType: "DELIVERY", deliveryAddress: "1 Test Street, Central", postalCode: "110001", items: [{ variantId: variant.id, quantity: 2 }] })
  });
  assert.equal(deliveryOrder.response.status, 201, JSON.stringify(deliveryOrder.value));
  assert.equal(deliveryOrder.value.order.totalPaise, 33450);
  const deliveryAccept = await staffRequest(`/api/v1/staff/orders/${deliveryOrder.value.order.id}/accept`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(deliveryAccept.response.status, 200);
  const deliveryCounterCashDenied = await staffRequest(`/api/v1/staff/orders/${deliveryOrder.value.order.id}/cash-payment`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(deliveryCounterCashDenied.response.status, 409);
  const deliveryManualCompleteDenied = await staffRequest(`/api/v1/staff/orders/${deliveryOrder.value.order.id}/complete`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(deliveryManualCompleteDenied.response.status, 409);
  const cancelDeliveryOrder = await request("/api/v1/public/orders", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl, "Idempotency-Key": "delivery-cancel-test-0001" },
    body: JSON.stringify({ customerName: "Cancel Test", customerPhone: "+919876543211", orderType: "DELIVERY", deliveryAddress: "2 Test Street", postalCode: "110002", items: [{ variantId: variant.id, quantity: 2 }] })
  });
  assert.equal(cancelDeliveryOrder.response.status, 201);
  const cancelDeliveryAccept = await staffRequest(`/api/v1/staff/orders/${cancelDeliveryOrder.value.order.id}/accept`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(cancelDeliveryAccept.response.status, 200);
  const jobsBeforeCancellation = await staffRequest("/api/v1/staff/delivery/jobs", { cookies: owner.cookies, csrf: owner.csrf });
  const cancellableJob = jobsBeforeCancellation.value.jobs.find((job) => job.orderId === cancelDeliveryOrder.value.order.id);
  const cancelledJob = await staffRequest(`/api/v1/staff/delivery/jobs/${cancellableJob.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "CANCELLED", reason: "Guest called to cancel before cooking" }
  });
  assert.equal(cancelledJob.response.status, 200, JSON.stringify(cancelledJob.value));
  const cancelledDeliveryStatus = await staffRequest("/api/v1/staff/orders?status=ALL", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(cancelledDeliveryStatus.value.orders.find((order) => order.id === cancelDeliveryOrder.value.order.id).status, "CANCELLED");
  const deliveryKitchenAfterCancel = await staffRequest("/api/v1/staff/kitchen/tickets", { cookies: owner.cookies, csrf: owner.csrf });
  assert.ok(!deliveryKitchenAfterCancel.value.tickets.some((ticket) => ticket.orderCode === cancelDeliveryOrder.value.order.displayCode));
  const deliveryDriverCreate = await staffRequest("/api/v1/staff/users", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST",
    body: { displayName: "Test Delivery Driver", username: "test.driver", role: "DRIVER", password: "driver-test-password-123" }
  });
  assert.equal(deliveryDriverCreate.response.status, 201, JSON.stringify(deliveryDriverCreate.value));
  const driver = await login("test.driver", "driver-test-password-123");
  const driverZonesDenied = await staffRequest("/api/v1/staff/delivery/zones", { cookies: driver.cookies, csrf: driver.csrf });
  assert.equal(driverZonesDenied.response.status, 403);
  const deliveryJobsBeforeAssign = await staffRequest("/api/v1/staff/delivery/jobs", { cookies: owner.cookies, csrf: owner.csrf });
  const deliveryJob = deliveryJobsBeforeAssign.value.jobs.find((job) => job.orderId === deliveryOrder.value.order.id);
  assert.ok(deliveryJob, "accepted delivery order should create a dispatch job");
  assert.equal(deliveryJob.status, "PENDING");
  const prematurePickup = await staffRequest(`/api/v1/staff/delivery/jobs/${deliveryJob.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "PICKED_UP" }
  });
  assert.equal(prematurePickup.response.status, 409);
  const assignDelivery = await staffRequest(`/api/v1/staff/delivery/jobs/${deliveryJob.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "ASSIGNED", driverUserId: deliveryDriverCreate.value.user.id }
  });
  assert.equal(assignDelivery.response.status, 200, JSON.stringify(assignDelivery.value));
  const driverJobs = await staffRequest("/api/v1/staff/delivery/jobs", { cookies: driver.cookies, csrf: driver.csrf });
  assert.equal(driverJobs.value.jobs.length, 1);
  assert.equal(driverJobs.value.jobs[0].address, "1 Test Street, Central");
  const driverPickupBeforeReady = await staffRequest(`/api/v1/staff/delivery/jobs/${deliveryJob.id}`, {
    cookies: driver.cookies, csrf: driver.csrf, method: "PATCH", body: { status: "PICKED_UP" }
  });
  assert.equal(driverPickupBeforeReady.response.status, 409);
  const stockReadyForDelivery = await staffRequest(`/api/v1/staff/inventory/items/${inventoryItem.value.item.id}/adjust`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: { countedQuantity: 1000, reason: "Delivery system test stock" }
  });
  assert.equal(stockReadyForDelivery.response.status, 200);
  const deliveryTickets = await staffRequest("/api/v1/staff/kitchen/tickets", { cookies: owner.cookies, csrf: owner.csrf });
  const deliveryTicket = deliveryTickets.value.tickets.find((ticket) => ticket.orderCode === deliveryOrder.value.order.displayCode);
  assert.ok(deliveryTicket, "accepted delivery order should create a kitchen ticket");
  const deliveryKitchenItem = deliveryTicket.items[0];
  const deliveryCooking = await staffRequest(`/api/v1/staff/kitchen/items/${deliveryKitchenItem.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "COOKING" }
  });
  assert.equal(deliveryCooking.response.status, 200, JSON.stringify(deliveryCooking.value));
  const cancelAfterKitchenStart = await staffRequest(`/api/v1/staff/delivery/jobs/${deliveryJob.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "CANCELLED", reason: "Too late to cancel" }
  });
  assert.equal(cancelAfterKitchenStart.response.status, 409);
  const deliveryReady = await staffRequest(`/api/v1/staff/kitchen/items/${deliveryKitchenItem.id}`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "PATCH", body: { status: "READY" }
  });
  assert.equal(deliveryReady.response.status, 200);
  const driverPickup = await staffRequest(`/api/v1/staff/delivery/jobs/${deliveryJob.id}`, {
    cookies: driver.cookies, csrf: driver.csrf, method: "PATCH", body: { status: "PICKED_UP" }
  });
  assert.equal(driverPickup.response.status, 200, JSON.stringify(driverPickup.value));
  const incorrectDeliveryCash = await staffRequest(`/api/v1/staff/delivery/jobs/${deliveryJob.id}`, {
    cookies: driver.cookies, csrf: driver.csrf, method: "PATCH", body: { status: "DELIVERED", cashReceivedPaise: 1 }
  });
  assert.equal(incorrectDeliveryCash.response.status, 409);
  const delivered = await staffRequest(`/api/v1/staff/delivery/jobs/${deliveryJob.id}`, {
    cookies: driver.cookies, csrf: driver.csrf, method: "PATCH", body: { status: "DELIVERED", cashReceivedPaise: 33450 }
  });
  assert.equal(delivered.response.status, 200, JSON.stringify(delivered.value));
  const deliveryJobsAfter = await staffRequest("/api/v1/staff/delivery/jobs", { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(deliveryJobsAfter.value.jobs.find((job) => job.id === deliveryJob.id).status, "DELIVERED");
  const deliveredOrder = await staffRequest("/api/v1/staff/orders?status=ALL", { cookies: owner.cookies, csrf: owner.csrf });
  const completedDeliveryOrder = deliveredOrder.value.orders.find((order) => order.id === deliveryOrder.value.order.id);
  assert.equal(completedDeliveryOrder.status, "COMPLETED");
  assert.equal(completedDeliveryOrder.paymentStatus, "PAID");
  const deliveryCashRefundDenied = await staffRequest(`/api/v1/staff/orders/${deliveryOrder.value.order.id}/refunds`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "cash-refund-driver-handoff" },
    body: { amountPaise: 100, reason: "Delivery cash not handed to counter" }
  });
  assert.equal(deliveryCashRefundDenied.response.status, 409);
  assert.equal(deliveryCashRefundDenied.value.error.code, "DELIVERY_REFUND_REQUIRES_HANDOFF");
  const publicDeliveryTracking = await request(`/api/v1/public/orders/${deliveryOrder.value.order.id}`, {
    headers: { "X-Order-Token": deliveryOrder.value.trackingToken }
  });
  assert.equal(publicDeliveryTracking.value.deliveryStatus, "DELIVERED");
  assert.deepEqual(publicDeliveryTracking.value.deliveryTimeline.map((event) => event.status), ["PENDING", "ASSIGNED", "PICKED_UP", "DELIVERED"]);
  const expense = await staffRequest("/api/v1/staff/expenses", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "expense-test-request-0001" },
    body: { category: "Utilities", description: "=HYPERLINK(\"https://example.test\",\"open\")", amountPaise: 5000, paymentMethod: "BANK_TRANSFER", expenseDate: businessToday, reference: "TEST-EXP-1" }
  });
  assert.equal(expense.response.status, 201, JSON.stringify(expense.value));
  const duplicateExpense = await staffRequest("/api/v1/staff/expenses", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "expense-test-request-0001" },
    body: { category: "Utilities", description: "=HYPERLINK(\"https://example.test\",\"open\")", amountPaise: 5000, paymentMethod: "BANK_TRANSFER", expenseDate: businessToday, reference: "TEST-EXP-1" }
  });
  assert.equal(duplicateExpense.response.status, 200);
  assert.equal(duplicateExpense.value.duplicate, true);
  assert.equal(duplicateExpense.value.id, expense.value.id);
  const expenseList = await staffRequest(`/api/v1/staff/expenses?from=${businessToday}&to=${businessToday}`, { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(expenseList.response.status, 200);
  assert.equal(expenseList.value.summary.totalPaise, 5000);
  const expenseCsv = await staffRequest(`/api/v1/staff/expenses.csv?from=${businessToday}&to=${businessToday}`, { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(expenseCsv.response.status, 200);
  assert.match(expenseCsv.response.headers.get("content-type"), /text\/csv; charset=utf-8/);
  assert.match(expenseCsv.response.headers.get("content-disposition"), /attachment; filename="al-aina-expenses\.csv"/);
  assert.ok(expenseCsv.value.startsWith("\uFEFF"));
  assert.ok(expenseCsv.value.includes("'=HYPERLINK("));
  assert.ok(!expenseCsv.value.includes(",=HYPERLINK("), "spreadsheet formulas in expense descriptions must be neutralized");
  const futureExpense = await staffRequest("/api/v1/staff/expenses", {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", headers: { "Idempotency-Key": "expense-future-test-01" },
    body: { category: "Utilities", description: "Future expense", amountPaise: 5000, paymentMethod: "CASH", expenseDate: "2999-01-01" }
  });
  assert.equal(futureExpense.response.status, 400);
  const salesReport = await staffRequest(`/api/v1/staff/reports/sales?from=${businessToday}&to=${businessToday}`, { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(salesReport.response.status, 200, JSON.stringify(salesReport.value));
  assert.ok(salesReport.value.summary.collectedPaise >= 33450);
  assert.equal(salesReport.value.summary.refundedPaise, 30450);
  assert.equal(salesReport.value.summary.netCollectedPaise, salesReport.value.summary.collectedPaise - 30450);
  assert.equal(salesReport.value.refunds.length, 2);
  assert.equal(salesReport.value.refunds.reduce((sum, row) => sum + row.amountPaise, 0), 30450);
  assert.ok(salesReport.value.refunds.every((row) => row.recordedBy === "System Owner"));
  assert.equal(salesReport.value.summary.expensePaise, 5000);
  assert.equal(salesReport.value.summary.collectionsLessExpensesPaise, salesReport.value.summary.netCollectedPaise - 5000);
  assert.equal(salesReport.value.orderTypes.find((row) => row.orderType === "DELIVERY").collectedPaise, 33450);
  const salesCsv = await staffRequest(`/api/v1/staff/reports/sales.csv?from=${businessToday}&to=${businessToday}`, { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(salesCsv.response.status, 200);
  assert.match(salesCsv.response.headers.get("content-disposition"), /attachment; filename="al-aina-sales-report\.csv"/);
  assert.ok(salesCsv.value.includes("Net collections less recorded expenses"));
  assert.ok(salesCsv.value.includes("Cash refunds recorded"));
  assert.ok(salesCsv.value.includes("Net collections after refunds"));
  assert.ok(salesCsv.value.includes("DELIVERY"));
  const refundCsv = await staffRequest(`/api/v1/staff/reports/refunds.csv?from=${businessToday}&to=${businessToday}`, { cookies: owner.cookies, csrf: owner.csrf });
  assert.equal(refundCsv.response.status, 200);
  assert.match(refundCsv.response.headers.get("content-disposition"), /attachment; filename="al-aina-refund-register\.csv"/);
  assert.ok(refundCsv.value.startsWith("\uFEFF"));
  assert.ok(refundCsv.value.includes("'=HYPERLINK("));
  assert.ok(!refundCsv.value.includes(",=HYPERLINK("), "refund reasons must be neutralized in the refund CSV");
  const waiterRefundCsvDenied = await staffRequest(`/api/v1/staff/reports/refunds.csv?from=${businessToday}&to=${businessToday}`, { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterRefundCsvDenied.response.status, 403);
  const waiterReportsDenied = await staffRequest(`/api/v1/staff/reports/sales?from=${businessToday}&to=${businessToday}`, { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterReportsDenied.response.status, 403);
  const driverReportsDenied = await staffRequest(`/api/v1/staff/reports/sales?from=${businessToday}&to=${businessToday}`, { cookies: driver.cookies, csrf: driver.csrf });
  assert.equal(driverReportsDenied.response.status, 403);
  const waiterExpensesDenied = await staffRequest(`/api/v1/staff/expenses?from=${businessToday}&to=${businessToday}`, { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterExpensesDenied.response.status, 403);
  const waiterExpenseCsvDenied = await staffRequest(`/api/v1/staff/expenses.csv?from=${businessToday}&to=${businessToday}`, { cookies: waiter.cookies, csrf: waiter.csrf });
  assert.equal(waiterExpenseCsvDenied.response.status, 403);
  const driverExpensesDenied = await staffRequest(`/api/v1/staff/expenses?from=${businessToday}&to=${businessToday}`, { cookies: driver.cookies, csrf: driver.csrf });
  assert.equal(driverExpensesDenied.response.status, 403);

  const deactivate = await staffRequest(`/api/v1/staff/users/${waiterCreate.value.user.id}/deactivate`, {
    cookies: owner.cookies, csrf: owner.csrf, method: "POST", body: {}
  });
  assert.equal(deactivate.response.status, 200, JSON.stringify(deactivate.value));
  const deactivatedLogin = await request("/api/v1/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: baseUrl },
    body: JSON.stringify({ username: "test.waiter", password: "waiter-test-password-123" })
  });
  assert.equal(deactivatedLogin.response.status, 401);

  const demoHandler = createApiServer({ database, secureCookies: false, demoContentMode: true });
  const demoServer = createServer((request, response) => { void demoHandler(request, response); });
  await new Promise((resolve, reject) => {
    demoServer.once("error", reject);
    demoServer.listen(0, "127.0.0.1", resolve);
  });
  const demoBase = `http://127.0.0.1:${demoServer.address().port}`;
  try {
    const demoConfigResponse = await fetch(`${demoBase}/api/v1/public/config`);
    const demoConfig = await demoConfigResponse.json();
    assert.equal(demoConfig.demoMode, true);
    assert.equal(demoConfig.acceptingOrders, false);
    assert.deepEqual(demoConfig.enabledOrderTypes, []);
    for (const path of ["/api/v1/public/quote", "/api/v1/public/orders", "/api/v1/public/reservations"]) {
      const response = await fetch(`${demoBase}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-AlAina-Request": "1", Origin: demoBase },
        body: JSON.stringify({})
      });
      const value = await response.json();
      assert.equal(response.status, 503, path);
      assert.equal(value.error.code, "DEMO_MODE_ACTIVE", path);
    }
  } finally {
    await new Promise((resolve) => demoServer.close(resolve));
  }
});
