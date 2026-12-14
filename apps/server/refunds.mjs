import { createHash, randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { optionalText, requiredText, toSafeNumber, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";

function refundView(row) {
  return {
    id: row.id, orderId: row.order_id, displayCode: row.display_code,
    paymentId: row.payment_id, cashShiftId: row.cash_shift_id,
    amountPaise: Number(row.amount_paise), method: row.method,
    reason: row.reason, reference: row.reference,
    createdAt: row.created_at
  };
}

function validateIdempotencyKey(value) {
  if (typeof value !== "string" || value.length < 16 || value.length > 100 || !/^[A-Za-z0-9._:-]+$/.test(value)) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique refund request key is required.");
  }
  return value;
}

export async function recordCashRefund(database, actor, orderId, input, key, requestId) {
  const idempotencyKey = validateIdempotencyKey(key);
  const amountPaise = toSafeNumber(input.amountPaise);
  if (amountPaise < 1 || amountPaise > 2_000_000_000) {
    throw new HttpError(400, "INVALID_REFUND_AMOUNT", "Refund amount must be from ₹0.01 to ₹20,000,000.", ["amountPaise"]);
  }
  const reason = requiredText(input.reason, "reason", 240);
  const reference = optionalText(input.reference, "reference", 120);
  const requestFingerprint = createHash("sha256").update(JSON.stringify({ amountPaise, reason, reference })).digest("hex");

  try {
    return await database.transaction(async (tx) => {
    const orderResult = await tx.query("SELECT id, display_code, outlet_id, status, payment_status, order_type FROM orders WHERE id = $1 FOR UPDATE", [orderId]);
    const order = orderResult.rows[0];
    if (!order || order.outlet_id !== OUTLET_ID) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");

    const prior = await tx.query(
      `SELECT r.id, r.order_id, o.display_code, r.payment_id, r.cash_shift_id,
              r.amount_paise, r.method, r.reason, r.reference, r.request_fingerprint, r.created_at
       FROM order_refunds r JOIN orders o ON o.id = r.order_id
       WHERE r.outlet_id = $1 AND r.idempotency_key = $2`, [OUTLET_ID, idempotencyKey]
    );
    if (prior.rows[0]) {
      if (prior.rows[0].order_id !== order.id) throw new HttpError(409, "IDEMPOTENCY_KEY_CONFLICT", "This refund request key was already used for another order.");
      if (prior.rows[0].request_fingerprint !== requestFingerprint) throw new HttpError(409, "IDEMPOTENCY_KEY_CONFLICT", "Retry the original refund with the same amount, reason and reference.");
      const totals = await tx.query(
        `SELECT COALESCE((SELECT SUM(amount_paise) FROM payments WHERE order_id = $1),0)::BIGINT AS captured_paise,
                COALESCE((SELECT SUM(amount_paise) FROM order_refunds WHERE order_id = $1),0)::BIGINT AS refunded_paise`, [order.id]
      );
      const capturedPaise = Number(totals.rows[0].captured_paise);
      const refundedPaise = Number(totals.rows[0].refunded_paise);
      return {
        refund: refundView(prior.rows[0]), duplicate: true, capturedPaise, refundedPaise,
        refundablePaise: Math.max(0, capturedPaise - refundedPaise), paymentStatus: order.payment_status
      };
    }

    if (!new Set(["COMPLETED", "CANCELLED"]).has(order.status) || !new Set(["PAID", "REFUNDED"]).has(order.payment_status)) {
      throw new HttpError(409, "ORDER_NOT_REFUNDABLE", "Only completed or cancelled orders with a recorded cash payment can be refunded.");
    }
    if (order.order_type === "DELIVERY") {
      throw new HttpError(409, "DELIVERY_REFUND_REQUIRES_HANDOFF", "Delivery cash refunds are unavailable until the driver cash handoff is reconciled.");
    }

    const paymentResult = await tx.query(
      `SELECT id, amount_paise FROM payments
       WHERE order_id = $1 AND method = 'CASH' ORDER BY created_at, id`, [order.id]
    );
    const payment = paymentResult.rows[0];
    if (!payment) throw new HttpError(409, "CASH_PAYMENT_NOT_FOUND", "This order has no recorded cash payment to refund.");
    const capturedPaise = paymentResult.rows.reduce((total, row) => total + Number(row.amount_paise), 0);
    if (!Number.isSafeInteger(capturedPaise)) throw new HttpError(409, "REFUND_BALANCE_UNSAFE", "The captured cash total exceeds the supported refund range.");
    const refundedResult = await tx.query(
      "SELECT COALESCE(SUM(amount_paise),0)::BIGINT AS refunded_paise FROM order_refunds WHERE order_id = $1", [order.id]
    );
    const refundedPaise = Number(refundedResult.rows[0].refunded_paise);
    const refundablePaise = capturedPaise - refundedPaise;
    if (amountPaise > refundablePaise) {
      throw new HttpError(409, "REFUND_EXCEEDS_CAPTURED_AMOUNT", "Refund cannot exceed the remaining recorded cash payment.", ["amountPaise"]);
    }

    const shiftResult = await tx.query(
      "SELECT id FROM cash_shifts WHERE outlet_id = $1 AND user_id = $2 AND status = 'OPEN' FOR UPDATE",
      [OUTLET_ID, actor.id]
    );
    const shift = shiftResult.rows[0];
    if (!shift) throw new HttpError(409, "CASH_SHIFT_REQUIRED", "Open your cash drawer shift before issuing a cash refund.");
    const drawerResult = await tx.query(
      "SELECT COALESCE(SUM(amount_paise),0)::BIGINT AS expected_paise FROM cash_shift_movements WHERE cash_shift_id = $1", [shift.id]
    );
    const drawerCashPaise = Number(drawerResult.rows[0].expected_paise);
    if (amountPaise > drawerCashPaise) {
      throw new HttpError(409, "CASH_DRAWER_INSUFFICIENT", "The open drawer does not have enough recorded cash for this refund.");
    }

    const refundId = randomUUID();
    await tx.query(
      `INSERT INTO order_refunds(id, outlet_id, order_id, payment_id, cash_shift_id, amount_paise, reason, reference, idempotency_key, request_fingerprint, actor_user_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [refundId, OUTLET_ID, order.id, payment.id, shift.id, amountPaise, reason, reference, idempotencyKey, requestFingerprint, actor.id]
    );
    await tx.query(
      `INSERT INTO cash_shift_movements(id, outlet_id, cash_shift_id, movement_type, amount_paise,
         reference_type, reference_id, note, idempotency_key, actor_user_id)
       VALUES($1,$2,$3,'CASH_REFUND',$4,'REFUND',$5,$6,NULL,$7)`,
      [randomUUID(), OUTLET_ID, shift.id, -amountPaise, refundId, reason, actor.id]
    );
    const fullyRefunded = amountPaise === refundablePaise;
    if (fullyRefunded) {
      await tx.query("UPDATE orders SET payment_status = 'REFUNDED', version = version + 1, updated_at = NOW() WHERE id = $1", [order.id]);
    }
    await writeAudit(tx, actor.id, "CASH_REFUND_RECORDED", "order", order.id, {
      refundId, amountPaise, refundedPaise: refundedPaise + amountPaise,
      capturedPaise, cashShiftId: shift.id, reason, reference, fullyRefunded
    }, requestId);
    const saved = await tx.query(
      `SELECT r.id, r.order_id, o.display_code, r.payment_id, r.cash_shift_id,
              r.amount_paise, r.method, r.reason, r.reference, r.request_fingerprint, r.created_at
       FROM order_refunds r JOIN orders o ON o.id = r.order_id WHERE r.id = $1`, [refundId]
    );
    return {
      refund: refundView(saved.rows[0]), duplicate: false,
      capturedPaise,
      refundedPaise: refundedPaise + amountPaise,
      refundablePaise: refundablePaise - amountPaise,
      paymentStatus: fullyRefunded ? "REFUNDED" : "PAID"
    };
    });
  } catch (error) {
    if (error.code !== "23505") throw error;
    const prior = await database.query(
      `SELECT r.id, r.order_id, o.display_code, r.payment_id, r.cash_shift_id,
              r.amount_paise, r.method, r.reason, r.reference, r.request_fingerprint, r.created_at
       FROM order_refunds r JOIN orders o ON o.id = r.order_id
       WHERE r.outlet_id = $1 AND r.idempotency_key = $2`, [OUTLET_ID, idempotencyKey]
    );
    if (!prior.rows[0]) throw error;
    if (prior.rows[0].order_id !== orderId || prior.rows[0].request_fingerprint !== requestFingerprint) {
      throw new HttpError(409, "IDEMPOTENCY_KEY_CONFLICT", "This refund request key was already used with a different order or refund.");
    }
    const [orderResult, totals] = await Promise.all([
      database.query("SELECT payment_status FROM orders WHERE id = $1", [orderId]),
      database.query(
        `SELECT COALESCE((SELECT SUM(amount_paise) FROM payments WHERE order_id = $1),0)::BIGINT AS captured_paise,
                COALESCE((SELECT SUM(amount_paise) FROM order_refunds WHERE order_id = $1),0)::BIGINT AS refunded_paise`, [orderId]
      )
    ]);
    const capturedPaise = Number(totals.rows[0].captured_paise);
    const refundedPaise = Number(totals.rows[0].refunded_paise);
    return {
      refund: refundView(prior.rows[0]), duplicate: true, capturedPaise, refundedPaise,
      refundablePaise: Math.max(0, capturedPaise - refundedPaise), paymentStatus: orderResult.rows[0]?.payment_status || "REFUNDED"
    };
  }
}
