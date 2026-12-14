import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { optionalText, requiredText, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";
const UNITS = new Set(["g", "ml", "each"]);

export function quantityMilli(value, field, { allowZero = false, unit = null } = {}) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,9}(?:\.\d{1,3})?$/.test(text)) {
    throw new HttpError(400, "INVALID_INVENTORY_QUANTITY", `${field} must be a non-negative quantity with up to three decimal places.`, [field]);
  }
  const [whole, fraction = ""] = text.split(".");
  const milli = Number(whole) * 1000 + Number(fraction.padEnd(3, "0"));
  if (!Number.isSafeInteger(milli) || milli > 1_000_000_000_000 || (!allowZero && milli < 1)) {
    throw new HttpError(400, "INVALID_INVENTORY_QUANTITY", `${field} is outside the supported quantity range.`, [field]);
  }
  if (unit === "each" && milli % 1000 !== 0) {
    throw new HttpError(400, "WHOLE_ITEM_QUANTITY_REQUIRED", `${field} must be a whole number for each-count items.`, [field]);
  }
  return milli;
}

function quantityValue(milli) {
  return Number(milli || 0) / 1000;
}

function itemCode(value) {
  const code = String(value || "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,23}$/.test(code)) {
    throw new HttpError(400, "INVALID_INVENTORY_SKU", "Use 1–24 letters, numbers, hyphens or underscores for the stock code.", ["sku"]);
  }
  return code;
}

function idempotencyKey(value) {
  if (typeof value !== "string" || value.length < 16 || value.length > 100 || !/^[A-Za-z0-9._:-]+$/.test(value)) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique inventory request key is required.");
  }
  return value;
}

function uniqueLines(lines, field = "lines") {
  if (!Array.isArray(lines) || !lines.length || lines.length > 100) {
    throw new HttpError(400, "INVALID_INVENTORY_LINES", `${field} must include 1–100 ingredient lines.`, [field]);
  }
  const seen = new Set();
  return lines.map((line, index) => {
    if (!line || typeof line !== "object" || Array.isArray(line)) {
      throw new HttpError(400, "INVALID_INVENTORY_ITEM", `Ingredient line ${index + 1} must be an object.`, [field]);
    }
    const inventoryItemId = String(line.inventoryItemId || "");
    if (!inventoryItemId || inventoryItemId.length > 80 || seen.has(inventoryItemId)) {
      throw new HttpError(400, "INVALID_INVENTORY_ITEM", `Ingredient line ${index + 1} is missing or repeated.`, [field]);
    }
    seen.add(inventoryItemId);
    return { inventoryItemId, rawQuantity: line.quantity, lineTotalPaise: line.lineTotalPaise, purchaseOrderLineId: line.purchaseOrderLineId ? String(line.purchaseOrderLineId) : null };
  });
}

export async function getInventory(database) {
  const [items, suppliers, recipes, movements, variants] = await Promise.all([
    database.query(
      `SELECT i.id, i.sku, i.name, i.base_unit, i.on_hand_milli, i.reorder_level_milli, i.active,
              COUNT(DISTINCT r.id)::INTEGER AS recipe_count
       FROM inventory_items i
       LEFT JOIN inventory_recipe_lines rl ON rl.inventory_item_id = i.id
       LEFT JOIN inventory_recipes r ON r.id = rl.recipe_id
       WHERE i.outlet_id = $1
       GROUP BY i.id ORDER BY i.active DESC, i.name` ,
      [OUTLET_ID]
    ),
    database.query(
      `SELECT id, name, phone, email, active FROM inventory_suppliers
       WHERE outlet_id = $1 ORDER BY active DESC, name`, [OUTLET_ID]
    ),
    database.query(
      `SELECT r.id, r.menu_variant_id, mi.sku, mi.name_en AS item_name, mv.name_en AS variant_name,
              rl.inventory_item_id, ii.name AS ingredient_name, ii.base_unit, rl.quantity_milli
       FROM inventory_recipes r JOIN menu_variants mv ON mv.id = r.menu_variant_id
       JOIN menu_items mi ON mi.sku = mv.item_sku
       LEFT JOIN inventory_recipe_lines rl ON rl.recipe_id = r.id
       LEFT JOIN inventory_items ii ON ii.id = rl.inventory_item_id
       WHERE r.outlet_id = $1 ORDER BY mi.display_order, mi.name_en, mv.display_order, ii.name`, [OUTLET_ID]
    ),
    database.query(
      `SELECT m.id, m.inventory_item_id, i.name AS item_name, i.base_unit, m.movement_type,
              m.quantity_milli, m.reference_type, m.reference_id, m.reason, m.created_at,
              u.display_name AS actor_name
       FROM inventory_movements m JOIN inventory_items i ON i.id = m.inventory_item_id
       LEFT JOIN users u ON u.id = m.actor_user_id
       WHERE m.outlet_id = $1 ORDER BY m.created_at DESC, m.id DESC LIMIT 100`, [OUTLET_ID]
    ),
    database.query(
      `SELECT mv.id AS variant_id, mv.name_en AS variant_name, mv.name_hi AS variant_name_hi,
              mv.item_sku, mi.name_en AS item_name, mv.price_paise
       FROM menu_variants mv JOIN menu_items mi ON mi.sku = mv.item_sku
       WHERE mv.active = TRUE ORDER BY mi.display_order, mi.name_en, mv.display_order`, []
    )
  ]);
  const recipesByVariant = new Map();
  for (const row of recipes.rows) {
    let recipe = recipesByVariant.get(row.menu_variant_id);
    if (!recipe) {
      recipe = { id: row.id, variantId: row.menu_variant_id, itemSku: row.sku, itemName: row.item_name, variantName: row.variant_name, lines: [] };
      recipesByVariant.set(row.menu_variant_id, recipe);
    }
    if (row.inventory_item_id) recipe.lines.push({ inventoryItemId: row.inventory_item_id, ingredientName: row.ingredient_name, unit: row.base_unit, quantity: quantityValue(row.quantity_milli) });
  }
  return {
    items: items.rows.map((row) => ({
      id: row.id, sku: row.sku, name: row.name, unit: row.base_unit,
      onHand: quantityValue(row.on_hand_milli), reorderLevel: quantityValue(row.reorder_level_milli),
      lowStock: Number(row.on_hand_milli) <= Number(row.reorder_level_milli), active: row.active, recipeCount: row.recipe_count
    })),
    suppliers: suppliers.rows,
    variants: variants.rows.map((row) => ({ id: row.variant_id, itemSku: row.item_sku, itemName: row.item_name, variantName: row.variant_name, variantNameHi: row.variant_name_hi, pricePaise: row.price_paise })),
    recipes: [...recipesByVariant.values()],
    movements: movements.rows.map((row) => ({
      id: row.id, inventoryItemId: row.inventory_item_id, itemName: row.item_name, unit: row.base_unit,
      type: row.movement_type, quantity: quantityValue(row.quantity_milli), referenceType: row.reference_type,
      reason: row.reason, actorName: row.actor_name, createdAt: row.created_at
    }))
  };
}

export async function createInventoryItem(database, actor, input, requestId) {
  const sku = itemCode(input.sku);
  const name = requiredText(input.name, "name", 100);
  const unit = String(input.unit || "");
  if (!UNITS.has(unit)) throw new HttpError(400, "INVALID_INVENTORY_UNIT", "Choose grams, millilitres or each.", ["unit"]);
  const openingMilli = quantityMilli(input.openingQuantity ?? 0, "openingQuantity", { allowZero: true, unit });
  const reorderMilli = quantityMilli(input.reorderLevel ?? 0, "reorderLevel", { allowZero: true, unit });
  const id = randomUUID();
  try {
    await database.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO inventory_items(id, outlet_id, sku, name, base_unit, on_hand_milli, reorder_level_milli)
         VALUES($1,$2,$3,$4,$5,$6,$7)`, [id, OUTLET_ID, sku, name, unit, openingMilli, reorderMilli]
      );
      if (openingMilli > 0) await tx.query(
        `INSERT INTO inventory_movements(id, outlet_id, inventory_item_id, movement_type, quantity_milli, reason, actor_user_id)
         VALUES($1,$2,$3,'OPENING',$4,'Opening stock', $5)`, [randomUUID(), OUTLET_ID, id, openingMilli, actor.id]
      );
      await writeAudit(tx, actor.id, "INVENTORY_ITEM_CREATED", "inventory_item", id, { sku, unit, openingQuantity: quantityValue(openingMilli) }, requestId);
    });
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "INVENTORY_SKU_EXISTS", "A stock item with that code already exists.");
    throw error;
  }
  return { id, sku, name, unit, onHand: quantityValue(openingMilli), reorderLevel: quantityValue(reorderMilli), active: true };
}

export async function updateInventoryItem(database, actor, itemId, input, requestId) {
  if (typeof input.active !== "boolean") throw new HttpError(400, "INVALID_ACTIVE", "active must be true or false.", ["active"]);
  const reorderMilli = quantityMilli(input.reorderLevel, "reorderLevel", { allowZero: true });
  return database.transaction(async (tx) => {
    const itemResult = await tx.query("SELECT id, base_unit FROM inventory_items WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [itemId, OUTLET_ID]);
    const item = itemResult.rows[0];
    if (!item) throw new HttpError(404, "INVENTORY_ITEM_NOT_FOUND", "Stock item was not found.");
    if (item.base_unit === "each" && reorderMilli % 1000 !== 0) throw new HttpError(400, "WHOLE_ITEM_QUANTITY_REQUIRED", "The reorder level must be a whole number for each-count items.", ["reorderLevel"]);
    if (!input.active) {
      const recipe = await tx.query("SELECT id FROM inventory_recipe_lines WHERE inventory_item_id = $1 LIMIT 1", [itemId]);
      if (recipe.rows[0]) throw new HttpError(409, "INGREDIENT_IN_RECIPE", "Remove this stock item from its recipes before deactivating it.");
    }
    const updated = await tx.query(
      `UPDATE inventory_items SET reorder_level_milli = $2, active = $3, updated_at = NOW()
       WHERE id = $1 RETURNING id, sku, name, base_unit, on_hand_milli, reorder_level_milli, active`,
      [itemId, reorderMilli, input.active]
    );
    await writeAudit(tx, actor.id, "INVENTORY_ITEM_UPDATED", "inventory_item", itemId, { active: input.active, reorderLevel: quantityValue(reorderMilli) }, requestId);
    const row = updated.rows[0];
    return { id: row.id, sku: row.sku, name: row.name, unit: row.base_unit, onHand: quantityValue(row.on_hand_milli), reorderLevel: quantityValue(row.reorder_level_milli), active: row.active };
  });
}

export async function createInventorySupplier(database, actor, input, requestId) {
  const name = requiredText(input.name, "name", 120);
  const phone = optionalText(input.phone, "phone", 40);
  const email = optionalText(input.email, "email", 254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "INVALID_SUPPLIER_EMAIL", "Enter a valid supplier email address.", ["email"]);
  const id = randomUUID();
  try {
    await database.transaction(async (tx) => {
      await tx.query("INSERT INTO inventory_suppliers(id, outlet_id, name, phone, email) VALUES($1,$2,$3,$4,$5)", [id, OUTLET_ID, name, phone, email]);
      await writeAudit(tx, actor.id, "INVENTORY_SUPPLIER_CREATED", "inventory_supplier", id, { name }, requestId);
    });
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "SUPPLIER_EXISTS", "A supplier with that name already exists.");
    throw error;
  }
  return { id, name, phone, email, active: true };
}

export async function receiveInventory(database, actor, input, key, requestId) {
  const requestKey = idempotencyKey(key);
  const purchaseOrderId = input.purchaseOrderId ? String(input.purchaseOrderId) : null;
  let supplierId = input.supplierId ? String(input.supplierId) : null;
  const reference = optionalText(input.reference, "reference", 120);
  const note = optionalText(input.note, "note", 500);
  const rawLines = uniqueLines(input.lines).sort((a, b) => a.inventoryItemId.localeCompare(b.inventoryItemId));
  const receiptId = randomUUID();
  const priorReceipt = await database.query("SELECT id FROM inventory_receipts WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, requestKey]);
  if (priorReceipt.rows[0]) return { id: priorReceipt.rows[0].id, duplicate: true };
  try {
    const receipt = await database.transaction(async (tx) => {
      let purchaseOrder = null;
      if (purchaseOrderId) {
        const poResult = await tx.query(
          "SELECT id, supplier_id, status FROM purchase_orders WHERE id = $1 AND outlet_id = $2 FOR UPDATE",
          [purchaseOrderId, OUTLET_ID]
        );
        purchaseOrder = poResult.rows[0];
        if (!purchaseOrder) throw new HttpError(404, "PURCHASE_ORDER_NOT_FOUND", "Purchase order was not found.");
        if (!["SUBMITTED", "PARTIALLY_RECEIVED"].includes(purchaseOrder.status)) {
          throw new HttpError(409, "PURCHASE_ORDER_CLOSED", "This purchase order cannot receive more stock.");
        }
        if (supplierId && supplierId !== purchaseOrder.supplier_id) throw new HttpError(400, "PURCHASE_ORDER_SUPPLIER_MISMATCH", "The receipt supplier must match the purchase order.", ["supplierId"]);
        supplierId = purchaseOrder.supplier_id;
      } else if (rawLines.some((line) => line.purchaseOrderLineId)) {
        throw new HttpError(400, "PURCHASE_ORDER_REQUIRED", "A purchase order is required for purchase order receipt lines.");
      }
      if (supplierId) {
        const supplier = await tx.query("SELECT id FROM inventory_suppliers WHERE id = $1 AND outlet_id = $2 AND active = TRUE", [supplierId, OUTLET_ID]);
        if (!supplier.rows[0]) throw new HttpError(400, "INVALID_SUPPLIER", "Choose an active supplier.", ["supplierId"]);
      }
      const lines = [];
      for (const line of rawLines) {
        const itemResult = await tx.query("SELECT id, name, base_unit FROM inventory_items WHERE id = $1 AND outlet_id = $2 AND active = TRUE FOR UPDATE", [line.inventoryItemId, OUTLET_ID]);
        const item = itemResult.rows[0];
        if (!item) throw new HttpError(400, "INVALID_INVENTORY_ITEM", "Choose an active stock item.", ["lines"]);
        const quantity = quantityMilli(line.rawQuantity, "quantity", { unit: item.base_unit });
        let purchaseOrderLine = null;
        if (purchaseOrder) {
          if (!line.purchaseOrderLineId) throw new HttpError(400, "PURCHASE_ORDER_LINE_REQUIRED", "Choose a purchase order line for every received item.", ["lines"]);
          const poLineResult = await tx.query(
            `SELECT id, inventory_item_id, ordered_quantity_milli, received_quantity_milli
             FROM purchase_order_lines WHERE id = $1 AND purchase_order_id = $2 FOR UPDATE`,
            [line.purchaseOrderLineId, purchaseOrder.id]
          );
          purchaseOrderLine = poLineResult.rows[0];
          if (!purchaseOrderLine || purchaseOrderLine.inventory_item_id !== item.id) throw new HttpError(400, "INVALID_PURCHASE_ORDER_LINE", "A receipt line must match an item on the selected purchase order.", ["lines"]);
          const outstanding = Number(purchaseOrderLine.ordered_quantity_milli) - Number(purchaseOrderLine.received_quantity_milli);
          if (quantity > outstanding) throw new HttpError(409, "PURCHASE_ORDER_QUANTITY_EXCEEDED", `Received quantity exceeds the outstanding quantity for ${item.name}.`, ["lines"]);
        }
        const lineTotal = line.lineTotalPaise === undefined || line.lineTotalPaise === null || line.lineTotalPaise === "" ? null : Number(line.lineTotalPaise);
        if (lineTotal !== null && (!Number.isSafeInteger(lineTotal) || lineTotal < 0 || lineTotal > 1_000_000_000)) {
          throw new HttpError(400, "INVALID_RECEIPT_AMOUNT", "Line total must be a whole number of paise.", ["lines"]);
        }
        lines.push({ item, quantity, lineTotalPaise: lineTotal, purchaseOrderLine });
      }
      await tx.query(
        `INSERT INTO inventory_receipts(id, outlet_id, supplier_id, idempotency_key, reference, note, received_by_user_id, purchase_order_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [receiptId, OUTLET_ID, supplierId, requestKey, reference, note, actor.id, purchaseOrderId]
      );
      for (const line of lines) {
        const lineId = randomUUID();
        await tx.query("INSERT INTO inventory_receipt_lines(id, receipt_id, inventory_item_id, quantity_milli, line_total_paise, purchase_order_line_id) VALUES($1,$2,$3,$4,$5,$6)", [lineId, receiptId, line.item.id, line.quantity, line.lineTotalPaise, line.purchaseOrderLine?.id || null]);
        await tx.query("UPDATE inventory_items SET on_hand_milli = on_hand_milli + $2, updated_at = NOW() WHERE id = $1", [line.item.id, line.quantity]);
        if (line.purchaseOrderLine) await tx.query(
          "UPDATE purchase_order_lines SET received_quantity_milli = received_quantity_milli + $2 WHERE id = $1",
          [line.purchaseOrderLine.id, line.quantity]
        );
        await tx.query(
          `INSERT INTO inventory_movements(id, outlet_id, inventory_item_id, movement_type, quantity_milli, reference_type, reference_id, reason, actor_user_id, idempotency_key)
           VALUES($1,$2,$3,'RECEIPT',$4,'RECEIPT',$5,$6,$7,$8)`,
          [randomUUID(), OUTLET_ID, line.item.id, line.quantity, receiptId, reference || note || "Supplier stock receipt", actor.id, requestKey]
        );
      }
      if (purchaseOrder) {
        const outstanding = await tx.query(
          "SELECT 1 FROM purchase_order_lines WHERE purchase_order_id = $1 AND received_quantity_milli < ordered_quantity_milli LIMIT 1",
          [purchaseOrder.id]
        );
        const nextStatus = outstanding.rows.length ? "PARTIALLY_RECEIVED" : "RECEIVED";
        await tx.query("UPDATE purchase_orders SET status = $2, received_at = CASE WHEN $2 = 'RECEIVED' THEN NOW() ELSE NULL END, updated_at = NOW() WHERE id = $1", [purchaseOrder.id, nextStatus]);
        await writeAudit(tx, actor.id, "PURCHASE_ORDER_RECEIPT_RECORDED", "purchase_order", purchaseOrder.id, { receiptId, lineCount: lines.length, status: nextStatus }, requestId);
      }
      await writeAudit(tx, actor.id, "INVENTORY_RECEIVED", "inventory_receipt", receiptId, { lineCount: lines.length, supplierId, reference }, requestId);
      return { id: receiptId, duplicate: false, lineCount: lines.length, purchaseOrderId };
    });
    return receipt;
  } catch (error) {
    if (error.code === "23505") {
      const previous = await database.query("SELECT id FROM inventory_receipts WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, requestKey]);
      if (previous.rows[0]) return { id: previous.rows[0].id, duplicate: true };
    }
    throw error;
  }
}

export async function setInventoryRecipe(database, actor, variantId, input, requestId) {
  const rawLines = uniqueLines(input.lines);
  return database.transaction(async (tx) => {
    const variant = await tx.query("SELECT id FROM menu_variants WHERE id = $1 AND active = TRUE", [variantId]);
    if (!variant.rows[0]) throw new HttpError(404, "MENU_VARIANT_NOT_FOUND", "An active menu option was not found.");
    const lines = [];
    for (const line of rawLines) {
      const item = await tx.query("SELECT id, base_unit FROM inventory_items WHERE id = $1 AND outlet_id = $2 AND active = TRUE", [line.inventoryItemId, OUTLET_ID]);
      if (!item.rows[0]) throw new HttpError(400, "INVALID_INVENTORY_ITEM", "Choose an active stock item for each recipe line.", ["lines"]);
      lines.push({ item: item.rows[0], quantity: quantityMilli(line.rawQuantity, "quantity", { unit: item.rows[0].base_unit }) });
    }
    const existing = await tx.query("SELECT id FROM inventory_recipes WHERE outlet_id = $1 AND menu_variant_id = $2 FOR UPDATE", [OUTLET_ID, variantId]);
    const recipeId = existing.rows[0]?.id || randomUUID();
    if (existing.rows[0]) {
      await tx.query("UPDATE inventory_recipes SET updated_by_user_id = $2, updated_at = NOW() WHERE id = $1", [recipeId, actor.id]);
      await tx.query("DELETE FROM inventory_recipe_lines WHERE recipe_id = $1", [recipeId]);
    } else {
      await tx.query("INSERT INTO inventory_recipes(id, outlet_id, menu_variant_id, updated_by_user_id) VALUES($1,$2,$3,$4)", [recipeId, OUTLET_ID, variantId, actor.id]);
    }
    for (const line of lines) await tx.query(
      "INSERT INTO inventory_recipe_lines(id, recipe_id, inventory_item_id, quantity_milli) VALUES($1,$2,$3,$4)",
      [randomUUID(), recipeId, line.item.id, line.quantity]
    );
    await writeAudit(tx, actor.id, "INVENTORY_RECIPE_SAVED", "inventory_recipe", recipeId, { variantId, lineCount: lines.length }, requestId);
    return { id: recipeId, variantId, lines: lines.map((line) => ({ inventoryItemId: line.item.id, quantity: quantityValue(line.quantity), unit: line.item.base_unit })) };
  });
}

export async function deleteInventoryRecipe(database, actor, variantId, requestId) {
  return database.transaction(async (tx) => {
    const recipe = await tx.query("DELETE FROM inventory_recipes WHERE outlet_id = $1 AND menu_variant_id = $2 RETURNING id", [OUTLET_ID, variantId]);
    if (!recipe.rows[0]) throw new HttpError(404, "INVENTORY_RECIPE_NOT_FOUND", "No recipe is saved for this menu option.");
    await writeAudit(tx, actor.id, "INVENTORY_RECIPE_DELETED", "inventory_recipe", recipe.rows[0].id, { variantId }, requestId);
    return { id: recipe.rows[0].id, deleted: true };
  });
}

export async function adjustInventoryCount(database, actor, itemId, input, requestId) {
  const reason = requiredText(input.reason, "reason", 240);
  return database.transaction(async (tx) => {
    const result = await tx.query("SELECT id, name, base_unit, on_hand_milli FROM inventory_items WHERE id = $1 AND outlet_id = $2 AND active = TRUE FOR UPDATE", [itemId, OUTLET_ID]);
    const item = result.rows[0];
    if (!item) throw new HttpError(404, "INVENTORY_ITEM_NOT_FOUND", "Active stock item was not found.");
    const counted = quantityMilli(input.countedQuantity, "countedQuantity", { allowZero: true, unit: item.base_unit });
    const delta = counted - Number(item.on_hand_milli);
    if (delta === 0) return { id: item.id, onHand: quantityValue(counted), changed: false };
    await tx.query("UPDATE inventory_items SET on_hand_milli = $2, updated_at = NOW() WHERE id = $1", [item.id, counted]);
    await tx.query(
      `INSERT INTO inventory_movements(id, outlet_id, inventory_item_id, movement_type, quantity_milli, reference_type, reference_id, reason, actor_user_id)
       VALUES($1,$2,$3,'ADJUSTMENT',$4,'STOCK_COUNT',$3,$5,$6)`,
      [randomUUID(), OUTLET_ID, item.id, delta, reason, actor.id]
    );
    await writeAudit(tx, actor.id, "INVENTORY_COUNT_ADJUSTED", "inventory_item", item.id, { previous: quantityValue(item.on_hand_milli), counted: quantityValue(counted), delta: quantityValue(delta), reason }, requestId);
    return { id: item.id, onHand: quantityValue(counted), changed: true };
  });
}

export async function recordInventoryWaste(database, actor, itemId, input, key, requestId) {
  const requestKey = idempotencyKey(key);
  const reason = requiredText(input.reason, "reason", 240);
  try {
    return await database.transaction(async (tx) => {
      const prior = await tx.query(
        `SELECT i.on_hand_milli FROM inventory_movements m JOIN inventory_items i ON i.id = m.inventory_item_id
         WHERE m.outlet_id = $1 AND m.idempotency_key = $2 AND m.inventory_item_id = $3 AND m.movement_type = 'WASTAGE'`,
        [OUTLET_ID, requestKey, itemId]
      );
      if (prior.rows[0]) return { id: itemId, onHand: quantityValue(prior.rows[0].on_hand_milli), duplicate: true };
      const result = await tx.query("SELECT id, name, base_unit, on_hand_milli FROM inventory_items WHERE id = $1 AND outlet_id = $2 AND active = TRUE FOR UPDATE", [itemId, OUTLET_ID]);
      const item = result.rows[0];
      if (!item) throw new HttpError(404, "INVENTORY_ITEM_NOT_FOUND", "Active stock item was not found.");
      const afterLock = await tx.query(
        "SELECT id FROM inventory_movements WHERE outlet_id = $1 AND idempotency_key = $2 AND inventory_item_id = $3 AND movement_type = 'WASTAGE'",
        [OUTLET_ID, requestKey, itemId]
      );
      if (afterLock.rows[0]) return { id: itemId, onHand: quantityValue(item.on_hand_milli), duplicate: true };
      const quantity = quantityMilli(input.quantity, "quantity", { unit: item.base_unit });
      if (quantity > Number(item.on_hand_milli)) throw new HttpError(409, "INSUFFICIENT_INVENTORY", `${item.name} has only ${quantityValue(item.on_hand_milli)} ${item.base_unit} available.`);
      await tx.query("UPDATE inventory_items SET on_hand_milli = on_hand_milli - $2, updated_at = NOW() WHERE id = $1", [item.id, quantity]);
      await tx.query(
        `INSERT INTO inventory_movements(id, outlet_id, inventory_item_id, movement_type, quantity_milli, reference_type, reference_id, reason, actor_user_id, idempotency_key)
         VALUES($1,$2,$3,'WASTAGE',$4,'WASTAGE',$3,$5,$6,$7)`,
        [randomUUID(), OUTLET_ID, item.id, -quantity, reason, actor.id, requestKey]
      );
      await writeAudit(tx, actor.id, "INVENTORY_WASTAGE_RECORDED", "inventory_item", item.id, { quantity: quantityValue(quantity), unit: item.base_unit, reason }, requestId);
      return { id: item.id, onHand: quantityValue(Number(item.on_hand_milli) - quantity), duplicate: false };
    });
  } catch (error) {
    if (error.code === "23505") {
      const previous = await database.query(
        "SELECT id, inventory_item_id, quantity_milli FROM inventory_movements WHERE outlet_id = $1 AND idempotency_key = $2 AND inventory_item_id = $3 AND movement_type = 'WASTAGE'",
        [OUTLET_ID, requestKey, itemId]
      );
      if (previous.rows[0]) {
        const stock = await database.query("SELECT on_hand_milli FROM inventory_items WHERE id = $1", [itemId]);
        return { id: itemId, onHand: quantityValue(stock.rows[0]?.on_hand_milli), duplicate: true };
      }
    }
    throw error;
  }
}

export async function consumeKitchenRecipe(tx, actor, kitchenItem) {
  const recipeResult = await tx.query(
    `SELECT r.id AS recipe_id FROM order_items oi
     JOIN inventory_recipes r ON r.menu_variant_id = oi.variant_id AND r.outlet_id = $2
     WHERE oi.id = $1`, [kitchenItem.order_item_id, OUTLET_ID]
  );
  if (!recipeResult.rows[0]) return { consumed: false, reason: "RECIPE_NOT_CONFIGURED" };
  const linesResult = await tx.query(
    `SELECT ii.id, ii.name, ii.base_unit, ii.on_hand_milli, rl.quantity_milli
     FROM inventory_recipe_lines rl JOIN inventory_items ii ON ii.id = rl.inventory_item_id
     WHERE rl.recipe_id = $1 AND ii.active = TRUE ORDER BY ii.id FOR UPDATE OF ii`, [recipeResult.rows[0].recipe_id]
  );
  const orderQuantity = Number(kitchenItem.quantity);
  const required = linesResult.rows.map((line) => ({ ...line, consumeMilli: Number(line.quantity_milli) * orderQuantity }));
  for (const line of required) {
    if (Number(line.on_hand_milli) < line.consumeMilli) {
      throw new HttpError(409, "INSUFFICIENT_INVENTORY", `Not enough ${line.name}: ${quantityValue(line.on_hand_milli)} ${line.base_unit} on hand; ${quantityValue(line.consumeMilli)} ${line.base_unit} is needed for this kitchen item.`);
    }
  }
  for (const line of required) {
    await tx.query("UPDATE inventory_items SET on_hand_milli = on_hand_milli - $2, updated_at = NOW() WHERE id = $1", [line.id, line.consumeMilli]);
    await tx.query(
      `INSERT INTO inventory_movements(id, outlet_id, inventory_item_id, movement_type, quantity_milli, reference_type, reference_id, reason, actor_user_id)
       VALUES($1,$2,$3,'COOKING',$4,'KITCHEN_ITEM',$5,$6,$7)`,
      [randomUUID(), OUTLET_ID, line.id, -line.consumeMilli, kitchenItem.id, `Recipe consumption for ${kitchenItem.item_name_en_snapshot} × ${orderQuantity}`, actor.id]
    );
  }
  return { consumed: required.length > 0, reason: required.length ? "RECIPE_CONSUMED" : "RECIPE_EMPTY" };
}
