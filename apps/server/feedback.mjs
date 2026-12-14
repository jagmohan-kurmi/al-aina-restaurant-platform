import { randomUUID } from "node:crypto";
import { HttpError, sha256 } from "./security.mjs";
import { optionalText, toSafeNumber, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";

function checkedToken(token) {
  if (typeof token !== "string" || token.length < 30 || token.length > 100) {
    throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
  }
  return sha256(token);
}

function feedbackView(row) {
  return { id: row.id, orderId: row.order_id, displayCode: row.display_code, rating: row.rating, comment: row.comment, createdAt: row.created_at };
}

export async function submitOrderFeedback(database, orderId, trackingToken, input, requestId) {
  const tokenHash = checkedToken(trackingToken);
  const rating = toSafeNumber(input.rating);
  if (rating < 1 || rating > 5) throw new HttpError(400, "INVALID_FEEDBACK_RATING", "Choose a rating from 1 to 5.", ["rating"]);
  const comment = optionalText(input.comment, "comment", 1000) || "";

  return database.transaction(async (tx) => {
    const orderResult = await tx.query(
      "SELECT id, status, payment_status FROM orders WHERE id = $1 AND outlet_id = $2 AND tracking_token_hash = $3 FOR UPDATE",
      [orderId, OUTLET_ID, tokenHash]
    );
    const order = orderResult.rows[0];
    if (!order) throw new HttpError(404, "ORDER_NOT_FOUND", "Order was not found.");
    const existing = await tx.query(
      `SELECT f.id, f.order_id, o.display_code, f.rating, f.comment, f.created_at
       FROM order_feedback f JOIN orders o ON o.id = f.order_id WHERE f.order_id = $1`,
      [order.id]
    );
    if (existing.rows[0]) return { feedback: feedbackView(existing.rows[0]), duplicate: true };
    if (order.status !== "COMPLETED" || order.payment_status !== "PAID") {
      throw new HttpError(409, "ORDER_FEEDBACK_NOT_READY", "Feedback is available after the order is completed and paid.");
    }
    const id = randomUUID();
    await tx.query(
      "INSERT INTO order_feedback(id, outlet_id, order_id, rating, comment) VALUES($1,$2,$3,$4,$5)",
      [id, OUTLET_ID, order.id, rating, comment]
    );
    await writeAudit(tx, null, "CUSTOMER_ORDER_FEEDBACK_SUBMITTED", "order_feedback", id, { orderId: order.id, rating }, requestId);
    const saved = await tx.query(
      "SELECT f.id, f.order_id, o.display_code, f.rating, f.comment, f.created_at FROM order_feedback f JOIN orders o ON o.id = f.order_id WHERE f.id = $1",
      [id]
    );
    return { feedback: feedbackView(saved.rows[0]), duplicate: false };
  });
}

export async function listOrderFeedback(database) {
  const result = await database.query(
    `SELECT f.id, f.order_id, o.display_code, f.rating, f.comment, f.created_at
     FROM order_feedback f JOIN orders o ON o.id = f.order_id
     WHERE f.outlet_id = $1 ORDER BY f.created_at DESC, f.id LIMIT 500`,
    [OUTLET_ID]
  );
  return { feedback: result.rows.map(feedbackView) };
}
