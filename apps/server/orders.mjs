import { randomBytes, randomUUID } from "node:crypto";
import { HttpError, sha256 } from "./security.mjs";
import { optionalText, requiredText, writeAudit } from "./common.mjs";
import { consumeKitchenRecipe } from "./inventory.mjs";
import { createDeliveryJob, resolveDeliveryZone } from "./delivery.mjs";

const ALLOWED_ORDER_TYPES = new Set(["PICKUP", "DINE_IN", "DELIVERY"]);
const ALLOWED_STATUSES = new Set(["PENDING", "CONFIRMED", "PREPARING", "READY", "COMPLETED", "CANCELLED"]);

function newTrackingToken() {
  return randomBytes(32).toString("base64url");
}

function validateCustomerTrackingToken(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length < 43 || value.length > 100 || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new HttpError(400, "INVALID_TRACKING_TOKEN", "The private tracking token is invalid.");
  }
  return value;
}

function checkDuplicateTrackingToken(order, trackingToken) {
  if (trackingToken && order.tracking_token_hash !== sha256(trackingToken)) {
    throw new HttpError(409, "IDEMPOTENCY_KEY_CONFLICT", "This checkout request key is already linked to a different private tracking token.");
  }
}

function newDisplayCode() {
  return `AA-${randomBytes(4).toString("hex").toUpperCase()}`;
}

function validatePhone(value) {
  const phone = String(value || "").trim();
  const digits = phone.replace(/\D/g, "");
  if (phone.length > 40 || digits.length < 8 || digits.length > 15 || !/^[+\d ().-]+$/.test(phone)) {
    throw new HttpError(400, "INVALID_PHONE", "Enter a valid contact number.", ["customerPhone"]);
  }
  return phone;
}

function validateRequestItems(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 30) {
    throw new HttpError(400, "INVALID_ORDER_ITEMS", "Choose between 1 and 30 menu variants.", ["items"]);
  }
  const seen = new Set();
  return items.map((entry, index) => {
    const variantId = String(entry.variantId || "");
    const quantity = Number(entry.quantity);
    if (!variantId || variantId.length > 120 || seen.has(variantId)) {
      throw new HttpError(400, "INVALID_ORDER_VARIANT", "Each selected menu variant must appear once.", [`items.${index}.variantId`]);
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) {
      throw new HttpError(400, "INVALID_ORDER_QUANTITY", "Quantity must be between 1 and 50.", [`items.${index}.quantity`]);
    }
    seen.add(variantId);
    return {
      variantId,
      quantity,
      instructions: optionalText(entry.instructions, `items.${index}.instructions`, 240)
    };
  });
}

async function getSellableLines(tx, requestedItems) {
  const lines = [];
  for (const requested of requestedItems) {
    const result = await tx.query(
      `SELECT i.sku, i.name_en, i.name_hi, i.kitchen_station, i.dietary_class,
              i.published AS item_published, i.source_verified AS item_source_verified, i.available AS item_available,
              i.requires_clarification, v.active AS variant_active,
              v.id AS variant_id, v.name_en AS variant_name_en, v.name_hi AS variant_name_hi,
              v.price_paise, c.published AS category_published, c.source_verified AS category_source_verified
       FROM menu_variants v JOIN menu_items i ON i.sku = v.item_sku
       JOIN menu_categories c ON c.id = i.category_id
       WHERE v.id = $1 FOR UPDATE OF v, i`,
      [requested.variantId]
    );
    const row = result.rows[0];
    if (!row || !row.category_published || !row.category_source_verified || !row.item_published || !row.item_source_verified || !row.item_available || !row.variant_active || row.requires_clarification) {
      throw new HttpError(409, "MENU_ITEM_UNAVAILABLE", "One or more selected items are unavailable. Refresh the menu and try again.");
    }
    if (row.dietary_class === "UNKNOWN" || !row.kitchen_station || !row.variant_name_en) {
      throw new HttpError(409, "MENU_ITEM_NOT_CONFIGURED", "One or more selected items are not fully configured for sale.");
    }
    const lineTotal = row.price_paise * requested.quantity;
    if (!Number.isSafeInteger(lineTotal)) throw new HttpError(400, "ORDER_TOTAL_TOO_LARGE", "Order amount is outside the supported range.");
    lines.push({
      itemSku: row.sku,
      variantId: row.variant_id,
      itemNameEn: row.name_en,
      itemNameHi: row.name_hi,
      variantNameEn: row.variant_name_en,
      variantNameHi: row.variant_name_hi,
      unitPricePaise: row.price_paise,
      quantity: requested.quantity,
      lineTotalPaise: lineTotal,
      instructions: requested.instructions,
      kitchenStation: row.kitchen_station
    });
  }
  return lines;
}

function calculateTotals(lines, settings, deliveryPaise = 0) {
  const subtotalPaise = lines.reduce((sum, line) => sum + line.lineTotalPaise, 0);
  if (!Number.isSafeInteger(subtotalPaise)) throw new HttpError(400, "ORDER_TOTAL_TOO_LARGE", "Order amount is outside the supported range.");
  if (subtotalPaise < settings.minimum_order_paise) {
    throw new HttpError(409, "MINIMUM_ORDER_NOT_MET", "The order does not meet the configured minimum amount.");
  }
  if (!settings.tax_configured || !settings.uniform_tax_confirmed || settings.tax_basis_points == null || typeof settings.tax_inclusive !== "boolean") {
    throw new HttpError(409, "TAX_CONFIGURATION_REQUIRED", "Order tax settings have not been confirmed by the restaurant.");
  }
  if (settings.packaging_fee_paise > 0 && !settings.packaging_tax_configured) {
    throw new HttpError(409, "PACKAGING_TAX_CONFIGURATION_REQUIRED", "Packaging fee tax treatment has not been confirmed.");
  }
  if (deliveryPaise > 0 && !settings.delivery_tax_configured) {
    throw new HttpError(409, "DELIVERY_TAX_CONFIGURATION_REQUIRED", "Delivery fee tax treatment has not been confirmed.");
  }
  const roundRate = (amountPaise, denominatorValue) => {
    const numerator = BigInt(amountPaise) * BigInt(settings.tax_basis_points);
    const denominator = BigInt(denominatorValue);
    const rounded = (numerator + denominator / 2n) / denominator;
    if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new HttpError(400, "ORDER_TOTAL_TOO_LARGE", "Order amount is outside the supported range.");
    return Number(rounded);
  };
  for (const line of lines) {
    line.taxPaise = roundRate(line.lineTotalPaise, settings.tax_inclusive ? 10000 + settings.tax_basis_points : 10000);
    line.taxBasisPointsSnapshot = settings.tax_basis_points;
    line.taxInclusiveSnapshot = settings.tax_inclusive;
  }
  const itemTaxPaise = lines.reduce((sum, line) => sum + line.taxPaise, 0);
  const packagingPaise = settings.packaging_fee_paise;
  const packagingTaxPaise = settings.packaging_taxable ? roundRate(packagingPaise, 10000) : 0;
  const deliveryTaxPaise = deliveryPaise > 0 && settings.delivery_taxable
    ? roundRate(deliveryPaise, settings.tax_inclusive ? 10000 + settings.tax_basis_points : 10000) : 0;
  const taxPaise = itemTaxPaise + packagingTaxPaise + deliveryTaxPaise;
  const totalPaise = subtotalPaise + packagingPaise + deliveryPaise + (settings.tax_inclusive ? 0 : itemTaxPaise) + packagingTaxPaise + (settings.tax_inclusive ? 0 : deliveryTaxPaise);
  if (!Number.isSafeInteger(totalPaise)) throw new HttpError(400, "ORDER_TOTAL_TOO_LARGE", "Order amount is outside the supported range.");
  return { subtotalPaise, discountPaise: 0, taxPaise, packagingPaise, deliveryPaise, totalPaise };
}

async function createOrderInTransaction(tx, input, options) {
  const orderType = String(input.orderType || "").toUpperCase();
  if (!ALLOWED_ORDER_TYPES.has(orderType)) throw new HttpError(400, "INVALID_ORDER_TYPE", "Choose pickup, dine-in or delivery.", ["orderType"]);
  if (orderType === "DELIVERY" && options.source !== "WEB") throw new HttpError(400, "DELIVERY_WEB_ONLY", "Delivery orders must use the configured website checkout.");
  const requestedItems = validateRequestItems(input.items);
  const idempotencyKey = options.idempotencyKey;
  if (idempotencyKey) {
    const previous = await tx.query(
      `SELECT id, display_code, status, payment_status, total_paise, created_at, tracking_token_hash
       FROM orders WHERE source = $1 AND idempotency_key = $2`,
      [options.source, idempotencyKey]
    );
    if (previous.rows[0]) {
      checkDuplicateTrackingToken(previous.rows[0], options.trackingToken);
      return { duplicate: true, order: previous.rows[0] };
    }
  }

  const settingsResult = await tx.query(
    `SELECT accepting_orders, enabled_order_types, tax_configured, uniform_tax_confirmed, tax_basis_points,
            tax_inclusive, packaging_tax_configured, packaging_taxable, minimum_order_paise, packaging_fee_paise,
            delivery_tax_configured, delivery_taxable
     FROM outlet_settings WHERE outlet_id = $1`,
    ["outlet-main"]
  );
  const settings = settingsResult.rows[0];
  if (!settings) throw new HttpError(500, "OUTLET_CONFIGURATION_MISSING", "Outlet configuration is missing.");
  if (options.source === "WEB") {
    if (!settings.accepting_orders) throw new HttpError(409, "ONLINE_ORDERS_CLOSED", "The restaurant is not currently accepting online orders.");
    if (!settings.enabled_order_types.includes(orderType)) throw new HttpError(409, "ORDER_TYPE_DISABLED", "This order type is not currently available.");
  }
  let diningTableId = null;
  let diningSessionId = null;
  let deliveryZone = null;
  let deliveryAddress = null;
  let deliveryPostalCode = null;
  if (options.source === "WAITER") {
    if (orderType !== "DINE_IN") throw new HttpError(400, "WAITER_ORDER_MUST_BE_DINE_IN", "Waiter orders must be dine-in.", ["orderType"]);
    diningSessionId = String(input.diningSessionId || "");
    if (!diningSessionId || diningSessionId.length > 80) throw new HttpError(400, "DINING_SESSION_REQUIRED", "Choose an open table session.", ["diningSessionId"]);
    const sessionResult = await tx.query(
      `SELECT s.id, s.table_id, s.status, s.assigned_waiter_user_id, t.active AS table_active
       FROM dining_sessions s JOIN dining_tables t ON t.id = s.table_id
       WHERE s.id = $1 AND s.outlet_id = $2 FOR UPDATE OF s, t`,
      [diningSessionId, "outlet-main"]
    );
    const session = sessionResult.rows[0];
    if (!session || session.status !== "OPEN" || !session.table_active) {
      throw new HttpError(409, "DINING_SESSION_UNAVAILABLE", "That table is no longer open. Refresh the table list.");
    }
    if (session.assigned_waiter_user_id && session.assigned_waiter_user_id !== options.actorUserId) {
      throw new HttpError(404, "DINING_SESSION_NOT_FOUND", "Dining session was not found.");
    }
    diningTableId = session.table_id;
  }
  const lines = await getSellableLines(tx, requestedItems);
  if (orderType === "DELIVERY") {
    await tx.query("SELECT id FROM outlets WHERE id = $1 FOR SHARE", ["outlet-main"]);
    deliveryAddress = requiredText(input.deliveryAddress, "deliveryAddress", 500);
    deliveryPostalCode = String(input.postalCode || "").trim();
    deliveryZone = await resolveDeliveryZone(tx, deliveryPostalCode);
  }
  const totals = calculateTotals(lines, settings, deliveryZone ? Number(deliveryZone.delivery_fee_paise) : 0);
  if (options.source === "WEB" && input.expectedTotalPaise !== undefined) {
    const expectedTotalPaise = Number(input.expectedTotalPaise);
    if (!Number.isSafeInteger(expectedTotalPaise) || expectedTotalPaise < 0) {
      throw new HttpError(400, "INVALID_EXPECTED_TOTAL", "The confirmed order total is invalid.", ["expectedTotalPaise"]);
    }
    if (expectedTotalPaise !== totals.totalPaise) {
      throw new HttpError(409, "QUOTE_CHANGED", "The order total changed. Review the latest quote before placing it again.", ["expectedTotalPaise"]);
    }
  }
  if (deliveryZone && totals.subtotalPaise < Number(deliveryZone.minimum_order_paise)) {
    throw new HttpError(409, "DELIVERY_MINIMUM_NOT_MET", "The order does not meet this delivery area's minimum amount.");
  }
  const customerName = options.source === "WEB" ? requiredText(input.customerName, "customerName", 120) : optionalText(input.customerName, "customerName", 120);
  const customerPhone = options.source === "WEB" ? validatePhone(input.customerPhone) : optionalText(input.customerPhone, "customerPhone", 40);
  const customerNote = optionalText(input.customerNote, "customerNote", 500);
  const id = randomUUID();
  const displayCode = newDisplayCode();
  const trackingToken = options.source === "WEB" ? (options.trackingToken || newTrackingToken()) : null;
  const initialStatus = options.source === "WEB" ? "PENDING" : "CONFIRMED";
  const paymentMethod = options.source === "POS" || orderType === "DELIVERY" ? "CASH" : "PAY_AT_COUNTER";

  await tx.query(
    `INSERT INTO orders(id, display_code, outlet_id, source, order_type, status, payment_status,
       payment_method, idempotency_key, tracking_token_hash, customer_name, customer_phone, customer_note,
       subtotal_paise, discount_paise, tax_paise, packaging_paise, delivery_paise, total_paise,
       dining_table_id, dining_session_id, delivery_zone_id, delivery_address, delivery_postal_code, cash_shift_id)
     VALUES($1, $2, $3, $4, $5, $6, 'UNPAID', $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)`,
    [id, displayCode, "outlet-main", options.source, orderType, initialStatus, paymentMethod,
      idempotencyKey || null, trackingToken ? sha256(trackingToken) : null, customerName, customerPhone, customerNote,
      totals.subtotalPaise, totals.discountPaise, totals.taxPaise, totals.packagingPaise, totals.deliveryPaise, totals.totalPaise,
      diningTableId, diningSessionId, deliveryZone?.id || null, deliveryAddress, deliveryPostalCode, options.cashShiftId || null]
  );

  for (const line of lines) {
    await tx.query(
      `INSERT INTO order_items(id, order_id, item_sku, variant_id, item_name_en_snapshot, item_name_hi_snapshot,
       variant_name_en_snapshot, variant_name_hi_snapshot, unit_price_paise, tax_paise, tax_basis_points_snapshot,
       tax_inclusive_snapshot, quantity, line_total_paise, special_instructions, kitchen_station_snapshot)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [randomUUID(), id, line.itemSku, line.variantId, line.itemNameEn, line.itemNameHi, line.variantNameEn,
        line.variantNameHi, line.unitPricePaise, line.taxPaise, line.taxBasisPointsSnapshot,
        line.taxInclusiveSnapshot, line.quantity, line.lineTotalPaise, line.instructions, line.kitchenStation]
    );
  }

  await tx.query(
    `INSERT INTO order_status_events(id, order_id, from_status, to_status, actor_user_id, source)
     VALUES($1, $2, NULL, $3, $4, $5)`,
    [randomUUID(), id, initialStatus, options.actorUserId || null, options.source]
  );
  await writeAudit(tx, options.actorUserId || null, "ORDER_CREATED", "order", id, { source: options.source, orderType, itemCount: lines.length }, options.requestId);

  if (["POS", "WAITER"].includes(options.source)) {
    await createKitchenTicket(tx, id);
  }

  return {
    duplicate: false,
    trackingToken,
    order: {
      id,
      display_code: displayCode,
      status: initialStatus,
      payment_status: "UNPAID",
      total_paise: totals.totalPaise,
      created_at: new Date().toISOString()
    },
    totals
  };
}

export async function getOrderQuote(database, input) {
  const orderType = String(input.orderType || "").toUpperCase();
  if (!ALLOWED_ORDER_TYPES.has(orderType)) throw new HttpError(400, "INVALID_ORDER_TYPE", "Choose pickup, dine-in or delivery.", ["orderType"]);
  const requestedItems = validateRequestItems(input.items);
  const settingsResult = await database.query(
    `SELECT accepting_orders, enabled_order_types, tax_configured, uniform_tax_confirmed, tax_basis_points,
            tax_inclusive, packaging_tax_configured, packaging_taxable, minimum_order_paise, packaging_fee_paise,
            delivery_tax_configured, delivery_taxable
     FROM outlet_settings WHERE outlet_id = $1`,
    ["outlet-main"]
  );
  const settings = settingsResult.rows[0];
  if (!settings?.accepting_orders) throw new HttpError(409, "ONLINE_ORDERS_CLOSED", "The restaurant is not currently accepting online orders.");
  if (!settings.enabled_order_types.includes(orderType)) throw new HttpError(409, "ORDER_TYPE_DISABLED", "This order type is not currently available.");
  const deliveryZone = orderType === "DELIVERY" ? await resolveDeliveryZone(database, input.postalCode) : null;
  const lines = await getSellableLines(database, requestedItems);
  const totals = calculateTotals(lines, settings, deliveryZone ? Number(deliveryZone.delivery_fee_paise) : 0);
  if (deliveryZone && totals.subtotalPaise < Number(deliveryZone.minimum_order_paise)) {
    throw new HttpError(409, "DELIVERY_MINIMUM_NOT_MET", "The order does not meet this delivery area's minimum amount.");
  }
  return {
    currency: "INR",
    lines: lines.map((line) => ({
      itemSku: line.itemSku,
      variantId: line.variantId,
      nameEn: line.itemNameEn,
      nameHi: line.itemNameHi,
      variantNameEn: line.variantNameEn,
      variantNameHi: line.variantNameHi,
      quantity: line.quantity,
      unitPricePaise: line.unitPricePaise,
      lineTotalPaise: line.lineTotalPaise,
      taxPaise: line.taxPaise,
      taxBasisPoints: line.taxBasisPointsSnapshot,
      taxInclusive: line.taxInclusiveSnapshot
    })),
    ...totals,
    taxInclusive: settings.tax_inclusive,
    ...(deliveryZone ? { deliveryZoneName: deliveryZone.name, estimatedMinutes: deliveryZone.estimated_minutes } : {})
  };
}

export async function createWebOrder(database, input, idempotencyKey, requestId, requestedTrackingToken) {
  if (typeof idempotencyKey !== "string" || idempotencyKey.length < 16 || idempotencyKey.length > 100) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique checkout request key is required.");
  }
  const trackingToken = validateCustomerTrackingToken(requestedTrackingToken);
  try {
    return await database.transaction((tx) => createOrderInTransaction(tx, input, { source: "WEB", idempotencyKey, requestId, trackingToken }));
  } catch (error) {
    if (error.code === "23505") {
      const previous = await database.query(
        `SELECT id, display_code, status, payment_status, total_paise, created_at, tracking_token_hash
         FROM orders WHERE source = 'WEB' AND idempotency_key = $1`,
        [idempotencyKey]
      );
      if (previous.rows[0]) {
        checkDuplicateTrackingToken(previous.rows[0], trackingToken);
        return { duplicate: true, order: previous.rows[0] };
      }
    }
    throw error;
  }
}

export async function createPosOrder(database, actor, input, idempotencyKey, requestId) {
  if (typeof idempotencyKey !== "string" || idempotencyKey.length < 16 || idempotencyKey.length > 100) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique POS transaction key is required.");
  }
  try {
    return await database.transaction(async (tx) => {
      const previous = await tx.query("SELECT id, display_code, status, payment_status, total_paise, created_at FROM orders WHERE source = 'POS' AND idempotency_key = $1", [idempotencyKey]);
      if (previous.rows[0]) return { duplicate: true, order: previous.rows[0] };
      const shiftResult = await tx.query("SELECT id FROM cash_shifts WHERE outlet_id = $1 AND user_id = $2 AND status = 'OPEN' FOR UPDATE", ["outlet-main", actor.id]);
      const cashShiftId = shiftResult.rows[0]?.id || null;
      if (actor.role === "CASHIER" && !cashShiftId) throw new HttpError(409, "CASH_SHIFT_REQUIRED", "Open a cash shift before creating POS orders.");
      return createOrderInTransaction(tx, input, { source: "POS", idempotencyKey, requestId, actorUserId: actor.id, cashShiftId });
    });
  } catch (error) {
    if (error.code === "23505") {
      const previous = await database.query(
        `SELECT id, display_code, status, payment_status, total_paise, created_at
         FROM orders WHERE source = 'POS' AND idempotency_key = $1`,
        [idempotencyKey]
      );
      if (previous.rows[0]) return { duplicate: true, order: previous.rows[0] };
    }
    throw error;
  }
}

export async function createWaiterOrder(database, actor, input, idempotencyKey, requestId) {
  if (typeof idempotencyKey !== "string" || idempotencyKey.length < 16 || idempotencyKey.length > 100) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique waiter order key is required.");
  }
  try {
    return await database.transaction((tx) => createOrderInTransaction(tx, input, {
      source: "WAITER", idempotencyKey, requestId, actorUserId: actor.id, actorRole: actor.role
    }));
  } catch (error) {
    if (error.code === "23505") {
      const previous = await database.query(
        `SELECT id, display_code, status, payment_status, total_paise, created_at
         FROM orders WHERE source = 'WAITER' AND idempotency_key = $1`,
        [idempotencyKey]
      );
      if (previous.rows[0]) return { duplicate: true, order: previous.rows[0] };
    }
    throw error;
  }
}

async function createKitchenTicket(tx, orderId) {
  const ticketId = randomUUID();
  await tx.query("INSERT INTO kitchen_tickets(id, order_id) VALUES($1, $2)", [ticketId, orderId]);
  const items = await tx.query("SELECT * FROM order_items WHERE order_id = $1 ORDER BY created_at, id", [orderId]);
  for (const item of items.rows) {
    await tx.query(
      `INSERT INTO kitchen_ticket_items(id, ticket_id, order_item_id, station, item_name_en_snapshot,
       item_name_hi_snapshot, variant_name_en_snapshot, variant_name_hi_snapshot, quantity, instructions)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [randomUUID(), ticketId, item.id, item.kitchen_station_snapshot, item.item_name_en_snapshot,
        item.item_name_hi_snapshot, item.variant_name_en_snapshot, item.variant_name_hi_snapshot,
        item.quantity, item.special_instructions]
    );
  }
  return ticketId;
}

export async function listStaffOrders(database, status = "ACTIVE", role = null) {
  const validStatus = status.toUpperCase();
  if (validStatus !== "ACTIVE" && validStatus !== "ALL" && !ALLOWED_STATUSES.has(validStatus)) {
    throw new HttpError(400, "INVALID_ORDER_FILTER", "Choose a supported order status filter.");
  }
  const waiterScope = role === "WAITER" ? " AND order_type = 'DINE_IN' AND source IN ('POS','WAITER','QR')" : "";
  const result = validStatus === "ACTIVE"
    ? await database.query(
      `SELECT o.*,
              COALESCE((SELECT SUM(r.amount_paise) FROM order_refunds r WHERE r.order_id = o.id),0)::BIGINT AS refunded_paise,
              GREATEST(COALESCE((SELECT SUM(p.amount_paise) FROM payments p WHERE p.order_id = o.id),0)
                - COALESCE((SELECT SUM(r.amount_paise) FROM order_refunds r WHERE r.order_id = o.id),0),0)::BIGINT AS refundable_paise
       FROM orders o WHERE o.outlet_id = $1${waiterScope} AND o.status IN ('PENDING','CONFIRMED','PREPARING','READY')
       ORDER BY CASE status WHEN 'PENDING' THEN 0 WHEN 'CONFIRMED' THEN 1 WHEN 'PREPARING' THEN 2 ELSE 3 END, created_at`,
      ["outlet-main"]
    )
    : validStatus === "ALL"
      ? await database.query(
        `SELECT o.*,
                COALESCE((SELECT SUM(r.amount_paise) FROM order_refunds r WHERE r.order_id = o.id),0)::BIGINT AS refunded_paise,
                GREATEST(COALESCE((SELECT SUM(p.amount_paise) FROM payments p WHERE p.order_id = o.id),0)
                  - COALESCE((SELECT SUM(r.amount_paise) FROM order_refunds r WHERE r.order_id = o.id),0),0)::BIGINT AS refundable_paise
         FROM orders o WHERE o.outlet_id = $1${waiterScope} ORDER BY o.created_at DESC LIMIT 200`, ["outlet-main"])
      : await database.query(
        `SELECT o.*,
                COALESCE((SELECT SUM(r.amount_paise) FROM order_refunds r WHERE r.order_id = o.id),0)::BIGINT AS refunded_paise,
                GREATEST(COALESCE((SELECT SUM(p.amount_paise) FROM payments p WHERE p.order_id = o.id),0)
                  - COALESCE((SELECT SUM(r.amount_paise) FROM order_refunds r WHERE r.order_id = o.id),0),0)::BIGINT AS refundable_paise
         FROM orders o WHERE o.outlet_id = $1${waiterScope} AND o.status = $2 ORDER BY o.created_at DESC LIMIT 200`, ["outlet-main", validStatus]);

  const orders = [];
  for (const row of result.rows) {
    const itemResult = await database.query(
      `SELECT id, item_sku, item_name_en_snapshot, item_name_hi_snapshot, variant_name_en_snapshot,
       variant_name_hi_snapshot, unit_price_paise, quantity, line_total_paise, special_instructions,
       kitchen_station_snapshot FROM order_items WHERE order_id = $1 ORDER BY created_at, id`,
      [row.id]
    );
    orders.push({
      id: row.id,
      displayCode: row.display_code,
      source: row.source,
      orderType: row.order_type,
      status: row.status,
      paymentStatus: row.payment_status,
      refundedPaise: Number(row.refunded_paise || 0),
      refundablePaise: Number(row.refundable_paise || 0),
      paymentMethod: row.payment_method,
      customerName: role === "WAITER" ? null : row.customer_name,
      customerPhone: role === "WAITER" ? null : row.customer_phone,
      customerNote: role === "WAITER" ? null : row.customer_note,
      subtotalPaise: row.subtotal_paise,
      taxPaise: row.tax_paise,
      packagingPaise: row.packaging_paise,
      deliveryPaise: row.delivery_paise,
      deliveryAddress: role === "WAITER" ? null : row.delivery_address,
      deliveryPostalCode: role === "WAITER" ? null : row.delivery_postal_code,
      totalPaise: row.total_paise,
      createdAt: row.created_at,
      version: row.version,
      items: itemResult.rows.map((item) => ({
        sku: item.item_sku,
        nameEn: item.item_name_en_snapshot,
        nameHi: item.item_name_hi_snapshot,
        variantNameEn: item.variant_name_en_snapshot,
        variantNameHi: item.variant_name_hi_snapshot,
        unitPricePaise: item.unit_price_paise,
        quantity: item.quantity,
        lineTotalPaise: item.line_total_paise,
        instructions: item.special_instructions,
        station: item.kitchen_station_snapshot
      }))
    });
  }
  return orders;
}

export async function acceptOrder(database, actor, orderId, requestId) {
  return database.transaction(async (tx) => {
    const result = await tx.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const order = result.rows[0];
    if (!order) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
    if (order.status !== "PENDING") throw new HttpError(409, "ORDER_STATE_CONFLICT", "Only pending web orders can be accepted.");
    await tx.query("UPDATE orders SET status = 'CONFIRMED', version = version + 1, updated_at = NOW() WHERE id = $1", [orderId]);
    await createKitchenTicket(tx, orderId);
    if (order.order_type === "DELIVERY") await createDeliveryJob(tx, order, actor, requestId);
    await tx.query(
      `INSERT INTO order_status_events(id, order_id, from_status, to_status, actor_user_id, source)
       VALUES($1, $2, 'PENDING', 'CONFIRMED', $3, 'STAFF')`,
      [randomUUID(), orderId, actor.id]
    );
    await writeAudit(tx, actor.id, "ORDER_ACCEPTED", "order", orderId, {}, requestId);
    return { id: orderId, status: "CONFIRMED" };
  });
}

export async function rejectOrder(database, actor, orderId, reason, requestId) {
  const rejectionReason = requiredText(reason, "reason", 300);
  return database.transaction(async (tx) => {
    const result = await tx.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const order = result.rows[0];
    if (!order) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
    if (order.status !== "PENDING" || order.payment_status !== "UNPAID") {
      throw new HttpError(409, "ORDER_STATE_CONFLICT", "Only unpaid pending orders can be rejected.");
    }
    await tx.query("UPDATE orders SET status = 'CANCELLED', version = version + 1, updated_at = NOW() WHERE id = $1", [orderId]);
    await tx.query(
      `INSERT INTO order_status_events(id, order_id, from_status, to_status, actor_user_id, reason, source)
       VALUES($1, $2, 'PENDING', 'CANCELLED', $3, $4, 'STAFF')`,
      [randomUUID(), orderId, actor.id, rejectionReason]
    );
    await writeAudit(tx, actor.id, "ORDER_REJECTED", "order", orderId, { reason: rejectionReason }, requestId);
    return { id: orderId, status: "CANCELLED" };
  });
}

export async function cancelCustomerOrder(database, orderId, trackingToken) {
  if (typeof trackingToken !== "string" || trackingToken.length < 30 || trackingToken.length > 100) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
  }
  return database.transaction(async (tx) => {
    const result = await tx.query("SELECT id, status, payment_status FROM orders WHERE id = $1 AND tracking_token_hash = $2 FOR UPDATE", [orderId, sha256(trackingToken)]);
    const order = result.rows[0];
    if (!order) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
    if (order.status !== "PENDING" || order.payment_status !== "UNPAID") throw new HttpError(409, "ORDER_CANNOT_BE_CANCELLED", "This order can no longer be cancelled online.");
    await tx.query("UPDATE orders SET status = 'CANCELLED', version = version + 1, updated_at = NOW() WHERE id = $1", [orderId]);
    await tx.query(
      `INSERT INTO order_status_events(id, order_id, from_status, to_status, source, reason)
       VALUES($1, $2, 'PENDING', 'CANCELLED', 'CUSTOMER', 'Customer cancellation request')`,
      [randomUUID(), orderId]
    );
    return { id: orderId, status: "CANCELLED" };
  });
}

export async function recordCashPayment(database, actor, orderId, input, requestId) {
  const reference = optionalText(input.reference, "reference", 120);
  return database.transaction(async (tx) => {
    const result = await tx.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const order = result.rows[0];
    if (!order) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
    if (order.order_type === "DELIVERY") throw new HttpError(409, "DELIVERY_PAYMENT_ON_COMPLETION", "Delivery COD is recorded only when the assigned delivery job is completed.");
    if (order.status === "CANCELLED" || order.status === "COMPLETED" || order.payment_status !== "UNPAID") {
      throw new HttpError(409, "PAYMENT_STATE_CONFLICT", "This order is not awaiting a cash payment.");
    }
    const activeShiftResult = await tx.query("SELECT id FROM cash_shifts WHERE outlet_id = $1 AND user_id = $2 AND status = 'OPEN' FOR UPDATE", ["outlet-main", actor.id]);
    const activeShiftId = activeShiftResult.rows[0]?.id || null;
    if (actor.role === "CASHIER" && !activeShiftId) throw new HttpError(409, "CASH_SHIFT_REQUIRED", "Open a cash shift before recording cash payments.");
    if (actor.role === "CASHIER" && order.cash_shift_id && order.cash_shift_id !== activeShiftId) throw new HttpError(409, "CASH_SHIFT_ORDER_MISMATCH", "This POS order belongs to a different cash shift.");
    const cashShiftId = order.cash_shift_id || activeShiftId;
    if (cashShiftId) {
      const shift = await tx.query("SELECT status FROM cash_shifts WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [cashShiftId, "outlet-main"]);
      if (!shift.rows[0] || shift.rows[0].status !== "OPEN") throw new HttpError(409, "CASH_SHIFT_CLOSED", "Cash cannot be recorded to a closed shift.");
    }
    await tx.query(
      `INSERT INTO payments(id, order_id, method, amount_paise, received_by, reference, cash_shift_id)
       VALUES($1, $2, 'CASH', $3, $4, $5, $6)`,
      [randomUUID(), orderId, order.total_paise, actor.id, reference, cashShiftId]
    );
    await tx.query("UPDATE orders SET payment_status = 'PAID', cash_shift_id = COALESCE(cash_shift_id, $2), version = version + 1, updated_at = NOW() WHERE id = $1", [orderId, cashShiftId]);
    if (cashShiftId) await tx.query(
      `INSERT INTO cash_shift_movements(id, outlet_id, cash_shift_id, movement_type, amount_paise, reference_type, reference_id, note, actor_user_id)
       VALUES($1,$2,$3,'CASH_PAYMENT',$4,'ORDER',$5,$6,$7)`,
      [randomUUID(), "outlet-main", cashShiftId, order.total_paise, orderId, reference || "Counter cash payment", actor.id]
    );
    await writeAudit(tx, actor.id, "CASH_PAYMENT_RECEIVED", "order", orderId, { amountPaise: order.total_paise, reference }, requestId);
    return { id: orderId, paymentStatus: "PAID", amountPaise: order.total_paise, cashShiftId };
  });
}

export async function completeOrder(database, actor, orderId, requestId) {
  return database.transaction(async (tx) => {
    const result = await tx.query("SELECT * FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const order = result.rows[0];
    if (!order) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
    if (order.order_type === "DELIVERY") throw new HttpError(409, "DELIVERY_COMPLETION_REQUIRED", "Complete a delivery order from its delivery job after the recipient receives it.");
    if (actor.role === "WAITER" && (order.order_type !== "DINE_IN" || !["POS", "WAITER", "QR"].includes(order.source))) {
      throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
    }
    if (order.status !== "READY" || order.payment_status !== "PAID") {
      throw new HttpError(409, "ORDER_NOT_READY", "An order must be ready and paid before it can be completed.");
    }
    await tx.query("UPDATE orders SET status = 'COMPLETED', version = version + 1, updated_at = NOW() WHERE id = $1", [orderId]);
    await tx.query(
      `INSERT INTO order_status_events(id, order_id, from_status, to_status, actor_user_id, source)
       VALUES($1, $2, 'READY', 'COMPLETED', $3, 'STAFF')`,
      [randomUUID(), orderId, actor.id]
    );
    await writeAudit(tx, actor.id, "ORDER_COMPLETED", "order", orderId, {}, requestId);
    return { id: orderId, status: "COMPLETED" };
  });
}

export async function listKitchenTickets(database) {
  const tickets = await database.query(
    `SELECT kt.id AS ticket_id, kt.status AS ticket_status, kt.created_at, o.display_code, o.order_type
     FROM kitchen_tickets kt JOIN orders o ON o.id = kt.order_id
     WHERE kt.status IN ('NEW','PREPARING') AND o.status <> 'CANCELLED'
     ORDER BY kt.created_at`
  );
  const result = [];
  for (const ticket of tickets.rows) {
    const items = await database.query(
      `SELECT id, station, item_name_en_snapshot, item_name_hi_snapshot,
       variant_name_en_snapshot, variant_name_hi_snapshot, quantity, instructions, status, created_at
       FROM kitchen_ticket_items WHERE ticket_id = $1 AND status <> 'READY' ORDER BY station, created_at`,
      [ticket.ticket_id]
    );
    if (items.rows.length) result.push({
      id: ticket.ticket_id,
      orderCode: ticket.display_code,
      orderType: ticket.order_type,
      status: ticket.ticket_status,
      createdAt: ticket.created_at,
      items: items.rows.map((item) => ({
        id: item.id,
        station: item.station,
        nameEn: item.item_name_en_snapshot,
        nameHi: item.item_name_hi_snapshot,
        variantNameEn: item.variant_name_en_snapshot,
        variantNameHi: item.variant_name_hi_snapshot,
        quantity: item.quantity,
        instructions: item.instructions,
        status: item.status,
        createdAt: item.created_at
      }))
    });
  }
  return result;
}

export async function updateKitchenItem(database, actor, ticketItemId, nextStatus, requestId) {
  const requestedStatus = String(nextStatus || "").toUpperCase();
  if (!["COOKING", "READY"].includes(requestedStatus)) throw new HttpError(400, "INVALID_KITCHEN_STATUS", "Choose cooking or ready.");
  return database.transaction(async (tx) => {
    const currentResult = await tx.query(
      `SELECT kti.*, kt.id AS ticket_id, kt.order_id, o.status AS order_status
       FROM kitchen_ticket_items kti JOIN kitchen_tickets kt ON kt.id = kti.ticket_id
       JOIN orders o ON o.id = kt.order_id WHERE kti.id = $1 FOR UPDATE OF kti, kt, o`,
      [ticketItemId]
    );
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, "KITCHEN_ITEM_NOT_FOUND", "Kitchen ticket item was not found.");
    const allowed = current.status === "NEW" && requestedStatus === "COOKING"
      || current.status === "COOKING" && requestedStatus === "READY";
    if (!allowed) throw new HttpError(409, "KITCHEN_STATE_CONFLICT", "Kitchen item can only move from new to cooking, then to ready.");
    const inventoryConsumption = requestedStatus === "COOKING" ? await consumeKitchenRecipe(tx, actor, current) : null;
    await tx.query("UPDATE kitchen_ticket_items SET status = $2, updated_at = NOW() WHERE id = $1", [ticketItemId, requestedStatus]);
    const remaining = await tx.query("SELECT COUNT(*)::INTEGER AS count FROM kitchen_ticket_items WHERE ticket_id = $1 AND status <> 'READY'", [current.ticket_id]);
    const cooking = await tx.query("SELECT COUNT(*)::INTEGER AS count FROM kitchen_ticket_items WHERE ticket_id = $1 AND status = 'COOKING'", [current.ticket_id]);
    const ticketStatus = remaining.rows[0].count === 0 ? "READY" : cooking.rows[0].count > 0 ? "PREPARING" : "NEW";
    await tx.query("UPDATE kitchen_tickets SET status = $2, updated_at = NOW() WHERE id = $1", [current.ticket_id, ticketStatus]);

    let orderStatus = current.order_status;
    if (requestedStatus === "COOKING" && orderStatus === "CONFIRMED") orderStatus = "PREPARING";
    if (ticketStatus === "READY" && ["CONFIRMED", "PREPARING"].includes(orderStatus)) orderStatus = "READY";
    if (orderStatus !== current.order_status) {
      await tx.query("UPDATE orders SET status = $2, version = version + 1, updated_at = NOW() WHERE id = $1", [current.order_id, orderStatus]);
      await tx.query(
        `INSERT INTO order_status_events(id, order_id, from_status, to_status, actor_user_id, source)
         VALUES($1, $2, $3, $4, $5, 'KITCHEN')`,
        [randomUUID(), current.order_id, current.order_status, orderStatus, actor.id]
      );
    }
    await writeAudit(tx, actor.id, "KITCHEN_ITEM_STATUS_UPDATED", "kitchen_ticket_item", ticketItemId, { status: requestedStatus }, requestId);
    return { ticketId: current.ticket_id, ticketStatus, orderId: current.order_id, orderStatus, inventoryConsumption };
  });
}

export async function getPublicOrderTracking(database, orderId, trackingToken) {
  if (typeof trackingToken !== "string" || trackingToken.length < 30 || trackingToken.length > 100) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
  }
  const result = await database.query(
    `SELECT o.id, o.display_code, o.order_type, o.status, o.payment_status, o.total_paise, o.created_at,
            COALESCE((SELECT SUM(r.amount_paise) FROM order_refunds r WHERE r.order_id = o.id),0)::BIGINT AS refunded_paise,
            EXISTS(SELECT 1 FROM order_feedback f WHERE f.order_id = o.id) AS feedback_submitted,
            (SELECT status FROM delivery_jobs j WHERE j.order_id = o.id) AS delivery_status
     FROM orders o WHERE o.id = $1 AND o.tracking_token_hash = $2`,
    [orderId, sha256(trackingToken)]
  );
  const order = result.rows[0];
  if (!order) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
  const items = await database.query(
    `SELECT item_name_en_snapshot, item_name_hi_snapshot, variant_name_en_snapshot,
            variant_name_hi_snapshot, quantity FROM order_items WHERE order_id = $1 ORDER BY created_at, id`,
    [orderId]
  );
  const events = await database.query(
    `SELECT to_status, created_at FROM order_status_events WHERE order_id = $1 ORDER BY created_at, id`,
    [orderId]
  );
  const deliveryEvents = order.order_type === "DELIVERY"
    ? await database.query(
      `SELECT e.to_status, e.created_at FROM delivery_job_events e
       JOIN delivery_jobs j ON j.id = e.delivery_job_id WHERE j.order_id = $1 ORDER BY e.created_at, e.id`,
      [orderId]
    )
    : { rows: [] };
  return {
    id: order.id,
    displayCode: order.display_code,
    orderType: order.order_type,
    status: order.status,
    paymentStatus: order.payment_status,
    refundedPaise: Number(order.refunded_paise || 0),
    deliveryStatus: order.delivery_status,
    totalPaise: order.total_paise,
    createdAt: order.created_at,
    feedbackSubmitted: order.feedback_submitted,
    items: items.rows.map((item) => ({
      nameEn: item.item_name_en_snapshot,
      nameHi: item.item_name_hi_snapshot,
      variantNameEn: item.variant_name_en_snapshot,
      variantNameHi: item.variant_name_hi_snapshot,
      quantity: item.quantity
    })),
    timeline: events.rows.map((event) => ({ status: event.to_status, at: event.created_at })),
    deliveryTimeline: deliveryEvents.rows.map((event) => ({ status: event.to_status, at: event.created_at }))
  };
}

export async function lookupPublicOrderByCode(database, displayCode, trackingToken) {
  const code = String(displayCode || "").trim().toUpperCase();
  if (!/^AA-[A-F0-9]{8}$/.test(code) || typeof trackingToken !== "string" || trackingToken.length < 30 || trackingToken.length > 100) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
  }
  const result = await database.query(
    "SELECT id FROM orders WHERE display_code = $1 AND tracking_token_hash = $2",
    [code, sha256(trackingToken)]
  );
  if (!result.rows[0]) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
  return { id: result.rows[0].id };
}
