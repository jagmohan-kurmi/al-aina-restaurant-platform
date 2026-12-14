import { randomBytes, randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { optionalText, requiredText, toSafeNumber, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";
const RESERVATION_STATUSES = new Set(["REQUESTED", "CONFIRMED", "DECLINED", "SEATED", "COMPLETED", "CANCELLED"]);

function validIdempotencyKey(value) {
  if (typeof value !== "string" || value.length < 16 || value.length > 100 || !/^[A-Za-z0-9._:-]+$/.test(value)) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique reservation request key is required.");
  }
  return value;
}

function requestedDate(value) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
    throw new HttpError(400, "INVALID_RESERVATION_TIME", "Choose a future date and time for the reservation.", ["requestedAt"]);
  }
  return new Date(timestamp).toISOString();
}

function cleanReservation(row) {
  return {
    id: row.id,
    reservationCode: row.reservation_code,
    guestName: row.guest_name,
    guestPhone: row.guest_phone,
    guestCount: row.guest_count,
    requestedAt: row.requested_at,
    guestNote: row.guest_note,
    status: row.status,
    tableId: row.assigned_table_id,
    tableCode: row.table_code,
    tableName: row.table_name,
    durationMinutes: row.duration_minutes,
    diningSessionId: row.dining_session_id,
    declineReason: row.decline_reason,
    createdAt: row.created_at
  };
}

export async function createPublicReservation(database, input, key, requestId) {
  const requestKey = validIdempotencyKey(key);
  const guestName = requiredText(input.guestName, "guestName", 120);
  const guestPhone = String(input.guestPhone || "").trim();
  const digits = guestPhone.replace(/\D/g, "");
  if (guestPhone.length > 40 || digits.length < 7 || digits.length > 15) {
    throw new HttpError(400, "INVALID_RESERVATION_PHONE", "Enter a contact number with 7–15 digits.", ["guestPhone"]);
  }
  const guestCount = toSafeNumber(input.guestCount);
  if (guestCount < 1 || guestCount > 50) throw new HttpError(400, "INVALID_GUEST_COUNT", "Guest count must be from 1 to 50.", ["guestCount"]);
  const startAt = requestedDate(input.requestedAt);
  const guestNote = optionalText(input.guestNote, "guestNote", 500);
  const id = randomUUID();
  const reservationCode = `AR-${randomBytes(8).toString("hex").toUpperCase()}`;
  try {
    await database.transaction(async (tx) => {
      await tx.query(
        `INSERT INTO reservations(id, outlet_id, reservation_code, idempotency_key, guest_name, guest_phone, guest_count, requested_at, guest_note)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, OUTLET_ID, reservationCode, requestKey, guestName, guestPhone, guestCount, startAt, guestNote]
      );
      await writeAudit(tx, null, "PUBLIC_RESERVATION_REQUESTED", "reservation", id, { reservationCode, guestCount, requestedAt: startAt }, requestId);
    });
    return { duplicate: false, reservation: { id, reservationCode, status: "REQUESTED", requestedAt: startAt } };
  } catch (error) {
    if (error.code === "23505") {
      const previous = await database.query(
        `SELECT id, reservation_code, status, requested_at FROM reservations WHERE outlet_id = $1 AND idempotency_key = $2`,
        [OUTLET_ID, requestKey]
      );
      if (previous.rows[0]) return {
        duplicate: true,
        reservation: { id: previous.rows[0].id, reservationCode: previous.rows[0].reservation_code, status: previous.rows[0].status, requestedAt: previous.rows[0].requested_at }
      };
    }
    throw error;
  }
}

export async function listReservations(database, statusFilter = "ACTIVE") {
  const status = String(statusFilter || "ACTIVE").toUpperCase();
  if (status !== "ACTIVE" && status !== "ALL" && !RESERVATION_STATUSES.has(status)) {
    throw new HttpError(400, "INVALID_RESERVATION_FILTER", "Choose a valid reservation status.");
  }
  const where = status === "ACTIVE" ? "r.status IN ('REQUESTED','CONFIRMED','SEATED')" : status === "ALL" ? "TRUE" : "r.status = $2";
  const values = status === "ACTIVE" || status === "ALL" ? [OUTLET_ID] : [OUTLET_ID, status];
  const result = await database.query(
    `SELECT r.*, t.table_code, t.name AS table_name FROM reservations r
     LEFT JOIN dining_tables t ON t.id = r.assigned_table_id
     WHERE r.outlet_id = $1 AND ${where}
     ORDER BY CASE r.status WHEN 'REQUESTED' THEN 0 WHEN 'CONFIRMED' THEN 1 WHEN 'SEATED' THEN 2 ELSE 3 END,
              r.requested_at, r.created_at DESC LIMIT 250`, values
  );
  return { reservations: result.rows.map(cleanReservation) };
}

export async function transitionReservation(database, actor, reservationId, input, requestId) {
  const nextStatus = String(input.status || "").toUpperCase();
  if (!RESERVATION_STATUSES.has(nextStatus) || nextStatus === "REQUESTED") {
    throw new HttpError(400, "INVALID_RESERVATION_STATUS", "Choose a supported staff reservation action.", ["status"]);
  }
  const reason = optionalText(input.reason, "reason", 240);
  return database.transaction(async (tx) => {
    const result = await tx.query("SELECT * FROM reservations WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [reservationId, OUTLET_ID]);
    const reservation = result.rows[0];
    if (!reservation) throw new HttpError(404, "RESERVATION_NOT_FOUND", "Reservation was not found.");
    let tableId = reservation.assigned_table_id;
    let durationMinutes = reservation.duration_minutes;
    let sessionId = reservation.dining_session_id;

    if (nextStatus === "CONFIRMED") {
      if (reservation.status !== "REQUESTED") throw new HttpError(409, "RESERVATION_STATE_CONFLICT", "Only a new reservation request can be confirmed.");
      tableId = String(input.tableId || "");
      durationMinutes = toSafeNumber(input.durationMinutes);
      if (!tableId) throw new HttpError(400, "RESERVATION_TABLE_REQUIRED", "Assign a table to confirm this reservation.", ["tableId"]);
      if (durationMinutes < 15 || durationMinutes > 360) throw new HttpError(400, "INVALID_RESERVATION_DURATION", "Reservation duration must be from 15 to 360 minutes.", ["durationMinutes"]);
      if (new Date(reservation.requested_at).getTime() <= Date.now()) throw new HttpError(409, "RESERVATION_TIME_PASSED", "This requested time has already passed.");
      const tableResult = await tx.query("SELECT id, table_code, capacity FROM dining_tables WHERE id = $1 AND outlet_id = $2 AND active = TRUE FOR UPDATE", [tableId, OUTLET_ID]);
      const table = tableResult.rows[0];
      if (!table) throw new HttpError(400, "INVALID_RESERVATION_TABLE", "Choose an active table.", ["tableId"]);
      if (reservation.guest_count > table.capacity) throw new HttpError(409, "TABLE_CAPACITY_EXCEEDED", "The chosen table does not have enough seats for this reservation.");
      const conflict = await tx.query(
        `SELECT id FROM reservations WHERE assigned_table_id = $1 AND status IN ('CONFIRMED','SEATED')
         AND requested_at < ($3::TIMESTAMPTZ + ($4::INTEGER * INTERVAL '1 minute'))
         AND (requested_at + (duration_minutes * INTERVAL '1 minute')) > $2::TIMESTAMPTZ
         LIMIT 1`, [tableId, reservation.requested_at, reservation.requested_at, durationMinutes]
      );
      if (conflict.rows[0]) throw new HttpError(409, "RESERVATION_TABLE_CONFLICT", "This table is already reserved during the requested time.");
    } else if (nextStatus === "DECLINED") {
      if (reservation.status !== "REQUESTED") throw new HttpError(409, "RESERVATION_STATE_CONFLICT", "Only a new request can be declined.");
      if (!reason) throw new HttpError(400, "DECLINE_REASON_REQUIRED", "Add a reason before declining this reservation.", ["reason"]);
    } else if (nextStatus === "CANCELLED") {
      if (!["REQUESTED", "CONFIRMED"].includes(reservation.status)) throw new HttpError(409, "RESERVATION_STATE_CONFLICT", "Only a requested or confirmed reservation can be cancelled.");
      if (!reason) throw new HttpError(400, "CANCELLATION_REASON_REQUIRED", "Add a cancellation reason.", ["reason"]);
    } else if (nextStatus === "SEATED") {
      if (reservation.status !== "CONFIRMED" || !reservation.assigned_table_id) throw new HttpError(409, "RESERVATION_STATE_CONFLICT", "Only a confirmed reservation with an assigned table can be seated.");
      const tableResult = await tx.query("SELECT * FROM dining_tables WHERE id = $1 AND outlet_id = $2 AND active = TRUE FOR UPDATE", [reservation.assigned_table_id, OUTLET_ID]);
      const table = tableResult.rows[0];
      if (!table || reservation.guest_count > table.capacity) throw new HttpError(409, "RESERVATION_TABLE_UNAVAILABLE", "The assigned table is unavailable or too small.");
      const openSession = await tx.query("SELECT id FROM dining_sessions WHERE table_id = $1 AND status = 'OPEN' FOR UPDATE", [table.id]);
      if (openSession.rows[0]) throw new HttpError(409, "TABLE_ALREADY_OPEN", "Close the current table session before seating this reservation.");
      const assignedWaiter = input.assignedWaiterUserId ? String(input.assignedWaiterUserId) : null;
      if (assignedWaiter) {
        const waiter = await tx.query("SELECT id FROM users WHERE id = $1 AND role = 'WAITER' AND active = TRUE", [assignedWaiter]);
        if (!waiter.rows[0]) throw new HttpError(400, "INVALID_WAITER", "Choose an active waiter account.", ["assignedWaiterUserId"]);
      }
      sessionId = randomUUID();
      await tx.query(
        `INSERT INTO dining_sessions(id, outlet_id, table_id, assigned_waiter_user_id, guest_count, opened_by_user_id)
         VALUES($1,$2,$3,$4,$5,$6)`, [sessionId, OUTLET_ID, table.id, assignedWaiter, reservation.guest_count, actor.id]
      );
    } else if (nextStatus === "COMPLETED") {
      if (reservation.status !== "SEATED" || !reservation.dining_session_id) throw new HttpError(409, "RESERVATION_STATE_CONFLICT", "Only a seated reservation can be completed.");
      const session = await tx.query("SELECT status FROM dining_sessions WHERE id = $1", [reservation.dining_session_id]);
      if (session.rows[0]?.status !== "CLOSED") throw new HttpError(409, "RESERVATION_SESSION_OPEN", "Close the linked dining table session before completing this reservation.");
      sessionId = reservation.dining_session_id;
    }

    const updated = await tx.query(
      `UPDATE reservations SET status = $2, assigned_table_id = $3, duration_minutes = $4,
         dining_session_id = $5, decline_reason = $6,
         confirmed_by_user_id = CASE WHEN $2 = 'CONFIRMED' THEN $7 ELSE confirmed_by_user_id END,
         confirmed_at = CASE WHEN $2 = 'CONFIRMED' THEN NOW() ELSE confirmed_at END,
         closed_at = CASE WHEN $2 IN ('COMPLETED','CANCELLED','DECLINED') THEN NOW() ELSE closed_at END,
         updated_at = NOW() WHERE id = $1
       RETURNING *`,
      [reservationId, nextStatus, tableId, durationMinutes, sessionId, nextStatus === "DECLINED" || nextStatus === "CANCELLED" ? reason : null, actor.id]
    );
    await writeAudit(tx, actor.id, `RESERVATION_${nextStatus}`, "reservation", reservationId, { from: reservation.status, to: nextStatus, tableId, durationMinutes, reason }, requestId);
    return { reservation: cleanReservation(updated.rows[0]) };
  });
}
