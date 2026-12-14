import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { toSafeNumber, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";

function paperWidth(input) {
  const value = input.paperWidthMm === undefined ? 80 : toSafeNumber(input.paperWidthMm);
  if (![58, 80].includes(value)) throw new HttpError(400, "INVALID_RECEIPT_WIDTH", "Choose a 58 mm or 80 mm receipt layout.", ["paperWidthMm"]);
  return value;
}

async function receiptSnapshot(tx, order) {
  const [outletResult, itemResult, paymentResult, refundResult, printResult] = await Promise.all([
    tx.query(
      `SELECT b.name AS business_name, o.name AS outlet_name, o.address, o.phone, s.currency
       FROM outlets o JOIN businesses b ON b.id = o.business_id
       JOIN outlet_settings s ON s.outlet_id = o.id WHERE o.id = $1`, [OUTLET_ID]
    ),
    tx.query(
      `SELECT item_sku, item_name_en_snapshot, item_name_hi_snapshot,
              variant_name_en_snapshot, variant_name_hi_snapshot, quantity,
              unit_price_paise, line_total_paise, special_instructions
       FROM order_items WHERE order_id = $1 ORDER BY created_at, id`, [order.id]
    ),
    tx.query(
      `SELECT method, amount_paise, reference, created_at
       FROM payments WHERE order_id = $1 ORDER BY created_at, id`, [order.id]
    ),
    tx.query(
      `SELECT amount_paise, created_at FROM order_refunds WHERE order_id = $1 ORDER BY created_at, id`, [order.id]
    ),
    tx.query(
      "SELECT COALESCE(MAX(copy_number),0)::INTEGER AS last_copy FROM order_receipt_print_requests WHERE order_id = $1 AND outlet_id = $2",
      [order.id, OUTLET_ID]
    )
  ]);
  const totals = await tx.query(
    `SELECT COALESCE((SELECT SUM(amount_paise) FROM payments WHERE order_id = $1),0)::BIGINT AS captured_paise,
            COALESCE((SELECT SUM(amount_paise) FROM order_refunds WHERE order_id = $1),0)::BIGINT AS refunded_paise`,
    [order.id]
  );
  const outlet = outletResult.rows[0];
  return {
    outlet: {
      businessName: outlet.business_name, name: outlet.outlet_name,
      address: outlet.address, phone: outlet.phone, currency: outlet.currency
    },
    order: {
      id: order.id, displayCode: order.display_code, source: order.source,
      orderType: order.order_type, status: order.status, paymentStatus: order.payment_status,
      customerName: order.customer_name, customerPhone: order.customer_phone,
      subtotalPaise: Number(order.subtotal_paise), discountPaise: Number(order.discount_paise),
      taxPaise: Number(order.tax_paise), packagingPaise: Number(order.packaging_paise),
      deliveryPaise: Number(order.delivery_paise), totalPaise: Number(order.total_paise),
      createdAt: order.created_at
    },
    items: itemResult.rows.map((row) => ({
      sku: row.item_sku, nameEn: row.item_name_en_snapshot, nameHi: row.item_name_hi_snapshot,
      variantNameEn: row.variant_name_en_snapshot, variantNameHi: row.variant_name_hi_snapshot,
      quantity: Number(row.quantity), unitPricePaise: Number(row.unit_price_paise),
      lineTotalPaise: Number(row.line_total_paise), instructions: row.special_instructions
    })),
    payments: paymentResult.rows.map((row) => ({
      method: row.method, amountPaise: Number(row.amount_paise), reference: row.reference, createdAt: row.created_at
    })),
    refunds: refundResult.rows.map((row) => ({ amountPaise: Number(row.amount_paise), createdAt: row.created_at })),
    capturedPaise: Number(totals.rows[0].captured_paise),
    refundedPaise: Number(totals.rows[0].refunded_paise),
    nextCopyNumber: Number(printResult.rows[0].last_copy) + 1
  };
}

export async function getReceiptPreview(database, orderId) {
  const orderResult = await database.query(
    `SELECT id, display_code, outlet_id, source, order_type, status, payment_status,
            customer_name, customer_phone, subtotal_paise, discount_paise, tax_paise,
            packaging_paise, delivery_paise, total_paise, created_at
     FROM orders WHERE id = $1 AND outlet_id = $2`, [orderId, OUTLET_ID]
  );
  const order = orderResult.rows[0];
  if (!order) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
  return receiptSnapshot(database, order);
}

export async function recordReceiptPrintRequest(database, actor, orderId, input, requestId) {
  const width = paperWidth(input);
  return database.transaction(async (tx) => {
    const orderResult = await tx.query(
      `SELECT id, display_code, outlet_id, source, order_type, status, payment_status,
              customer_name, customer_phone, subtotal_paise, discount_paise, tax_paise,
              packaging_paise, delivery_paise, total_paise, created_at
       FROM orders WHERE id = $1 FOR UPDATE`, [orderId]
    );
    const order = orderResult.rows[0];
    if (!order || order.outlet_id !== OUTLET_ID) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
    const snapshot = await receiptSnapshot(tx, order);
    const copyNumber = snapshot.nextCopyNumber;
    const printRequestId = randomUUID();
    await tx.query(
      `INSERT INTO order_receipt_print_requests(id, outlet_id, order_id, actor_user_id, paper_width_mm, copy_number)
       VALUES($1,$2,$3,$4,$5,$6)`, [printRequestId, OUTLET_ID, order.id, actor.id, width, copyNumber]
    );
    await writeAudit(tx, actor.id, "RECEIPT_PRINT_REQUESTED", "order", order.id, {
      printRequestId, paperWidthMm: width, copyNumber, reprint: copyNumber > 1,
      printingMethod: "BROWSER_PRINT_DIALOG"
    }, requestId);
    return { printRequestId, paperWidthMm: width, copyNumber, reprint: copyNumber > 1 };
  });
}
