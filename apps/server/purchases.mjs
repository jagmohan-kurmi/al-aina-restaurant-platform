import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { optionalText, writeAudit } from "./common.mjs";
import { quantityMilli } from "./inventory.mjs";

const OUTLET_ID = "outlet-main";

function requestKey(value) {
  if (typeof value !== "string" || value.length < 16 || value.length > 100 || !/^[A-Za-z0-9._:-]+$/.test(value)) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique purchase order request key is required.");
  }
  return value;
}

function parseLines(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100) throw new HttpError(400, "INVALID_PURCHASE_ORDER_LINES", "Add 1–100 purchase order lines.", ["lines"]);
  const seen = new Set();
  return lines.map((line, index) => {
    if (!line || typeof line !== "object" || Array.isArray(line)) throw new HttpError(400, "INVALID_PURCHASE_ORDER_LINE", `Line ${index + 1} must be an object.`, ["lines"]);
    const inventoryItemId = String(line.inventoryItemId || "");
    if (!inventoryItemId || inventoryItemId.length > 80 || seen.has(inventoryItemId)) throw new HttpError(400, "INVALID_PURCHASE_ORDER_ITEM", `Line ${index + 1} has a missing or repeated stock item.`, ["lines"]);
    seen.add(inventoryItemId);
    const expectedLineTotalPaise = line.expectedLineTotalPaise === undefined || line.expectedLineTotalPaise === null || line.expectedLineTotalPaise === "" ? null : Number(line.expectedLineTotalPaise);
    if (expectedLineTotalPaise !== null && (!Number.isSafeInteger(expectedLineTotalPaise) || expectedLineTotalPaise < 0 || expectedLineTotalPaise > 1_000_000_000)) {
      throw new HttpError(400, "INVALID_PURCHASE_ORDER_AMOUNT", "Expected line total must be a whole number of paise.", ["lines"]);
    }
    return { inventoryItemId, quantity: line.quantity, expectedLineTotalPaise };
  }).sort((a, b) => a.inventoryItemId.localeCompare(b.inventoryItemId));
}

export async function createPurchaseOrder(database, actor, input, key, requestId) {
  const idempotencyKey = requestKey(key);
  const supplierId = String(input.supplierId || "");
  if (!supplierId || supplierId.length > 80) throw new HttpError(400, "INVALID_SUPPLIER", "Choose a supplier.", ["supplierId"]);
  const reference = optionalText(input.reference, "reference", 120);
  const note = optionalText(input.note, "note", 500);
  const rawLines = parseLines(input.lines);
  const id = randomUUID();
  try {
    return await database.transaction(async (tx) => {
      const supplier = await tx.query("SELECT id FROM inventory_suppliers WHERE id = $1 AND outlet_id = $2 AND active = TRUE", [supplierId, OUTLET_ID]);
      if (!supplier.rows[0]) throw new HttpError(400, "INVALID_SUPPLIER", "Choose an active supplier.", ["supplierId"]);
      const lines = [];
      for (const line of rawLines) {
        const result = await tx.query("SELECT id, base_unit FROM inventory_items WHERE id = $1 AND outlet_id = $2 AND active = TRUE FOR UPDATE", [line.inventoryItemId, OUTLET_ID]);
        const item = result.rows[0];
        if (!item) throw new HttpError(400, "INVALID_INVENTORY_ITEM", "Choose an active stock item for each purchase line.", ["lines"]);
        lines.push({ item, quantity: quantityMilli(line.quantity, "quantity", { unit: item.base_unit }), expectedLineTotalPaise: line.expectedLineTotalPaise });
      }
      await tx.query(
        `INSERT INTO purchase_orders(id, outlet_id, supplier_id, status, idempotency_key, reference, note, created_by_user_id)
         VALUES($1,$2,$3,'SUBMITTED',$4,$5,$6,$7)`, [id, OUTLET_ID, supplierId, idempotencyKey, reference, note, actor.id]
      );
      for (const line of lines) await tx.query(
        `INSERT INTO purchase_order_lines(id, purchase_order_id, inventory_item_id, ordered_quantity_milli, expected_line_total_paise)
         VALUES($1,$2,$3,$4,$5)`, [randomUUID(), id, line.item.id, line.quantity, line.expectedLineTotalPaise]
      );
      await writeAudit(tx, actor.id, "PURCHASE_ORDER_CREATED", "purchase_order", id, { supplierId, lineCount: lines.length, reference }, requestId);
      return { id, status: "SUBMITTED", duplicate: false };
    });
  } catch (error) {
    if (error.code === "23505") {
      const previous = await database.query("SELECT id, status FROM purchase_orders WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, idempotencyKey]);
      if (previous.rows[0]) return { id: previous.rows[0].id, status: previous.rows[0].status, duplicate: true };
    }
    throw error;
  }
}

export async function listPurchaseOrders(database) {
  const result = await database.query(
    `WITH recent_orders AS (
       SELECT * FROM purchase_orders WHERE outlet_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100
     )
     SELECT po.id, po.supplier_id, s.name AS supplier_name, po.status, po.reference, po.note,
            po.submitted_at, po.received_at, po.created_at,
            pol.id AS line_id, pol.inventory_item_id, i.sku, i.name AS item_name, i.base_unit,
            pol.ordered_quantity_milli, pol.received_quantity_milli, pol.expected_line_total_paise
     FROM recent_orders po JOIN inventory_suppliers s ON s.id = po.supplier_id
     LEFT JOIN purchase_order_lines pol ON pol.purchase_order_id = po.id
     LEFT JOIN inventory_items i ON i.id = pol.inventory_item_id
     ORDER BY po.created_at DESC, po.id, i.name`, [OUTLET_ID]
  );
  const orders = new Map();
  for (const row of result.rows) {
    let order = orders.get(row.id);
    if (!order) {
      order = { id: row.id, supplierId: row.supplier_id, supplierName: row.supplier_name, status: row.status, reference: row.reference, note: row.note, submittedAt: row.submitted_at, receivedAt: row.received_at, createdAt: row.created_at, lines: [] };
      orders.set(row.id, order);
    }
    if (row.line_id) order.lines.push({
      id: row.line_id, inventoryItemId: row.inventory_item_id, sku: row.sku, itemName: row.item_name, unit: row.base_unit,
      orderedQuantity: Number(row.ordered_quantity_milli) / 1000, receivedQuantity: Number(row.received_quantity_milli) / 1000,
      outstandingQuantity: (Number(row.ordered_quantity_milli) - Number(row.received_quantity_milli)) / 1000,
      expectedLineTotalPaise: row.expected_line_total_paise === null ? null : Number(row.expected_line_total_paise)
    });
  }
  return { purchaseOrders: [...orders.values()] };
}

export async function cancelPurchaseOrder(database, actor, purchaseOrderId, requestId) {
  return database.transaction(async (tx) => {
    const orderResult = await tx.query(
      "SELECT id, status FROM purchase_orders WHERE id = $1 AND outlet_id = $2 FOR UPDATE",
      [purchaseOrderId, OUTLET_ID]
    );
    const order = orderResult.rows[0];
    if (!order) throw new HttpError(404, "PURCHASE_ORDER_NOT_FOUND", "Purchase order was not found.");
    if (order.status === "CANCELLED") return { id: order.id, status: order.status, duplicate: true };
    if (!["SUBMITTED", "PARTIALLY_RECEIVED"].includes(order.status)) throw new HttpError(409, "PURCHASE_ORDER_CLOSED", "A fully received purchase order cannot be cancelled.");
    const lines = await tx.query(
      `SELECT COALESCE(SUM(ordered_quantity_milli - received_quantity_milli), 0) AS cancelled_quantity_milli
       FROM purchase_order_lines WHERE purchase_order_id = $1`, [order.id]
    );
    await tx.query("UPDATE purchase_orders SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1", [order.id]);
    await writeAudit(tx, actor.id, "PURCHASE_ORDER_CANCELLED", "purchase_order", order.id, { previousStatus: order.status, outstandingQuantityMilli: Number(lines.rows[0].cancelled_quantity_milli) }, requestId);
    return { id: order.id, status: "CANCELLED", duplicate: false };
  });
}
