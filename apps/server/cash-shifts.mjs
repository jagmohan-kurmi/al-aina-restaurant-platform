import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { requiredText, toSafeNumber, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";

function amount(value, field) {
  const paise = toSafeNumber(value);
  if (paise < 0 || paise > 2_000_000_000) throw new HttpError(400, "INVALID_CASH_AMOUNT", `${field} must be from ₹0 to ₹20,000,000.`, [field]);
  return paise;
}

function requestKey(value) {
  if (typeof value !== "string" || value.length < 16 || value.length > 100 || !/^[A-Za-z0-9._:-]+$/.test(value)) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique cash movement request key is required.");
  }
  return value;
}

async function shiftSnapshot(tx, shiftId) {
  const result = await tx.query(
    `SELECT cs.id, cs.user_id, u.display_name, cs.status, cs.opening_cash_paise,
            cs.expected_cash_paise, cs.counted_cash_paise, cs.variance_paise, cs.close_note,
            cs.opened_at, cs.closed_at,
            COALESCE(SUM(m.amount_paise),0)::BIGINT AS current_expected_paise,
            COUNT(m.id)::INTEGER AS movement_count,
            COUNT(*) FILTER (WHERE m.movement_type = 'CASH_PAYMENT')::INTEGER AS cash_payment_count
     FROM cash_shifts cs JOIN users u ON u.id = cs.user_id
     LEFT JOIN cash_shift_movements m ON m.cash_shift_id = cs.id
     WHERE cs.id = $1 AND cs.outlet_id = $2
     GROUP BY cs.id, u.display_name`, [shiftId, OUTLET_ID]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    id: row.id, userId: row.user_id, userName: row.display_name, status: row.status,
    openingCashPaise: Number(row.opening_cash_paise),
    expectedCashPaise: row.status === "CLOSED" ? Number(row.expected_cash_paise) : Number(row.current_expected_paise),
    countedCashPaise: row.counted_cash_paise === null ? null : Number(row.counted_cash_paise),
    variancePaise: row.variance_paise === null ? null : Number(row.variance_paise),
    closeNote: row.close_note, openedAt: row.opened_at, closedAt: row.closed_at,
    movementCount: Number(row.movement_count), cashPaymentCount: Number(row.cash_payment_count)
  };
}

export async function getCurrentCashShift(database, actor) {
  const result = await database.query("SELECT id FROM cash_shifts WHERE outlet_id = $1 AND user_id = $2 AND status = 'OPEN'", [OUTLET_ID, actor.id]);
  if (!result.rows[0]) return { shift: null };
  return { shift: await shiftSnapshot(database, result.rows[0].id) };
}

export async function listCashShifts(database, input = {}) {
  const rows = await database.query(
    `SELECT cs.id FROM cash_shifts cs WHERE cs.outlet_id = $1
     ORDER BY (cs.status = 'OPEN') DESC, cs.opened_at DESC LIMIT 200`, [OUTLET_ID]
  );
  const shifts = await Promise.all(rows.rows.map((row) => shiftSnapshot(database, row.id)));
  return { shifts };
}

export async function openCashShift(database, actor, input, requestId) {
  const openingCashPaise = amount(input.openingCashPaise, "openingCashPaise");
  const id = randomUUID();
  try {
    return await database.transaction(async (tx) => {
      const active = await tx.query("SELECT id FROM cash_shifts WHERE outlet_id = $1 AND user_id = $2 AND status = 'OPEN' FOR UPDATE", [OUTLET_ID, actor.id]);
      if (active.rows[0]) return { shift: await shiftSnapshot(tx, active.rows[0].id), duplicate: true };
      await tx.query("INSERT INTO cash_shifts(id, outlet_id, user_id, status, opening_cash_paise) VALUES($1,$2,$3,'OPEN',$4)", [id, OUTLET_ID, actor.id, openingCashPaise]);
      if (openingCashPaise > 0) await tx.query(
        `INSERT INTO cash_shift_movements(id, outlet_id, cash_shift_id, movement_type, amount_paise, note, actor_user_id)
         VALUES($1,$2,$3,'OPENING',$4,'Opening float',$5)`, [randomUUID(), OUTLET_ID, id, openingCashPaise, actor.id]
      );
      await writeAudit(tx, actor.id, "CASH_SHIFT_OPENED", "cash_shift", id, { openingCashPaise }, requestId);
      return { shift: await shiftSnapshot(tx, id), duplicate: false };
    });
  } catch (error) {
    if (error.code === "23505") {
      const active = await database.query("SELECT id FROM cash_shifts WHERE outlet_id = $1 AND user_id = $2 AND status = 'OPEN'", [OUTLET_ID, actor.id]);
      if (active.rows[0]) return { shift: await shiftSnapshot(database, active.rows[0].id), duplicate: true };
    }
    throw error;
  }
}

export async function recordCashShiftMovement(database, actor, shiftId, input, key, requestId) {
  const idempotencyKey = requestKey(key);
  const movementType = String(input.type || "").toUpperCase();
  if (!new Set(["PAID_IN", "PAID_OUT"]).has(movementType)) throw new HttpError(400, "INVALID_CASH_MOVEMENT", "Choose cash paid in or paid out.", ["type"]);
  const amountPaise = amount(input.amountPaise, "amountPaise");
  if (amountPaise < 1) throw new HttpError(400, "INVALID_CASH_AMOUNT", "Cash movement must be greater than zero.", ["amountPaise"]);
  const note = requiredText(input.note, "note", 240);
  const previous = await database.query("SELECT id, cash_shift_id, movement_type, amount_paise FROM cash_shift_movements WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, idempotencyKey]);
  if (previous.rows[0]) return { id: previous.rows[0].id, shiftId: previous.rows[0].cash_shift_id, duplicate: true };
  try {
    return await database.transaction(async (tx) => {
      const result = await tx.query("SELECT id, user_id, status FROM cash_shifts WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [shiftId, OUTLET_ID]);
      const shift = result.rows[0];
      if (!shift) throw new HttpError(404, "CASH_SHIFT_NOT_FOUND", "Cash shift was not found.");
      if (actor.role === "CASHIER" && shift.user_id !== actor.id) throw new HttpError(404, "CASH_SHIFT_NOT_FOUND", "Cash shift was not found.");
      if (shift.status !== "OPEN") throw new HttpError(409, "CASH_SHIFT_CLOSED", "This cash shift is already closed.");
      const movementId = randomUUID();
      const signedAmount = movementType === "PAID_IN" ? amountPaise : -amountPaise;
      await tx.query(
        `INSERT INTO cash_shift_movements(id, outlet_id, cash_shift_id, movement_type, amount_paise, note, idempotency_key, actor_user_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [movementId, OUTLET_ID, shift.id, movementType, signedAmount, note, idempotencyKey, actor.id]
      );
      await writeAudit(tx, actor.id, "CASH_SHIFT_MOVEMENT_RECORDED", "cash_shift", shift.id, { movementId, type: movementType, amountPaise, note }, requestId);
      return { id: movementId, shiftId: shift.id, type: movementType, amountPaise, duplicate: false };
    });
  } catch (error) {
    if (error.code === "23505") {
      const prior = await database.query("SELECT id, cash_shift_id FROM cash_shift_movements WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, idempotencyKey]);
      if (prior.rows[0]) return { id: prior.rows[0].id, shiftId: prior.rows[0].cash_shift_id, duplicate: true };
    }
    throw error;
  }
}

export async function closeCashShift(database, actor, shiftId, input, requestId) {
  const countedCashPaise = amount(input.countedCashPaise, "countedCashPaise");
  const closeNote = input.note ? requiredText(input.note, "note", 240) : null;
  return database.transaction(async (tx) => {
    const result = await tx.query("SELECT id, user_id, status, expected_cash_paise, counted_cash_paise, variance_paise FROM cash_shifts WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [shiftId, OUTLET_ID]);
    const shift = result.rows[0];
    if (!shift) throw new HttpError(404, "CASH_SHIFT_NOT_FOUND", "Cash shift was not found.");
    if (actor.role === "CASHIER" && shift.user_id !== actor.id) throw new HttpError(404, "CASH_SHIFT_NOT_FOUND", "Cash shift was not found.");
    if (shift.status === "CLOSED") return { shift: await shiftSnapshot(tx, shift.id), duplicate: true };
    const unpaid = await tx.query(
      `SELECT id FROM orders WHERE cash_shift_id = $1 AND payment_status = 'UNPAID'
       AND status NOT IN ('CANCELLED','COMPLETED') LIMIT 1`, [shift.id]
    );
    if (unpaid.rows[0]) throw new HttpError(409, "CASH_SHIFT_HAS_UNPAID_ORDERS", "Settle or cancel every unpaid order from this shift before closing it.");
    const totals = await tx.query("SELECT COALESCE(SUM(amount_paise),0)::BIGINT AS expected FROM cash_shift_movements WHERE cash_shift_id = $1", [shift.id]);
    const expectedCashPaise = Number(totals.rows[0].expected);
    const variancePaise = countedCashPaise - expectedCashPaise;
    await tx.query(
      `UPDATE cash_shifts SET status = 'CLOSED', expected_cash_paise = $2, counted_cash_paise = $3,
                              variance_paise = $4, close_note = $5, closed_at = NOW(), updated_at = NOW()
       WHERE id = $1`, [shift.id, expectedCashPaise, countedCashPaise, variancePaise, closeNote]
    );
    await writeAudit(tx, actor.id, "CASH_SHIFT_CLOSED", "cash_shift", shift.id, { expectedCashPaise, countedCashPaise, variancePaise, note: closeNote }, requestId);
    return { shift: await shiftSnapshot(tx, shift.id), duplicate: false };
  });
}
