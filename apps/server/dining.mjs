import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { booleanValue, optionalText, requiredText, toSafeNumber, writeAudit } from "./common.mjs";

function tableCode(value) {
  const code = String(value || "").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{0,15}$/.test(code)) {
    throw new HttpError(400, "INVALID_TABLE_CODE", "Use 1–16 letters, numbers or hyphens for the table code.", ["tableCode"]);
  }
  return code;
}

async function ensureArea(database, areaId) {
  if (!areaId) return null;
  const result = await database.query(
    "SELECT id FROM dining_areas WHERE id = $1 AND outlet_id = $2 AND active = TRUE",
    [areaId, "outlet-main"]
  );
  if (!result.rows[0]) throw new HttpError(400, "INVALID_DINING_AREA", "Choose an active dining area.", ["areaId"]);
  return result.rows[0].id;
}

export async function listDiningTables(database, actor) {
  const result = await database.query(
    `SELECT t.id, t.table_code, t.name, t.capacity, t.area_id, t.active,
            a.name AS area_name, s.id AS session_id, s.assigned_waiter_user_id,
            s.guest_count, s.opened_at, s.opened_by_user_id,
            (SELECT COUNT(*)::INTEGER FROM orders o WHERE o.dining_session_id = s.id) AS order_count,
            (SELECT COUNT(*)::INTEGER FROM orders o WHERE o.dining_session_id = s.id
              AND o.status NOT IN ('COMPLETED','CANCELLED')) AS active_order_count,
            (SELECT COALESCE(SUM(o.total_paise),0)::BIGINT FROM orders o WHERE o.dining_session_id = s.id
              AND o.payment_status = 'UNPAID' AND o.status <> 'CANCELLED') AS unpaid_total_paise
     FROM dining_tables t
     LEFT JOIN dining_areas a ON a.id = t.area_id
     LEFT JOIN dining_sessions s ON s.table_id = t.id AND s.status = 'OPEN'
     WHERE t.outlet_id = $1
     ORDER BY COALESCE(a.display_order, 999), t.table_code` ,
    ["outlet-main"]
  );
  const waiter = actor.role === "WAITER";
  return result.rows.map((row) => {
    const occupiedByOther = waiter && row.session_id && row.assigned_waiter_user_id && row.assigned_waiter_user_id !== actor.id;
    return {
      id: row.id,
      code: row.table_code,
      name: row.name,
      capacity: row.capacity,
      areaId: row.area_id,
      areaName: row.area_name,
      active: row.active,
      occupiedByOther: Boolean(occupiedByOther),
      session: row.session_id && !occupiedByOther ? {
        id: row.session_id,
        guestCount: row.guest_count,
        openedAt: row.opened_at,
        orderCount: row.order_count,
        activeOrderCount: row.active_order_count,
        unpaidTotalPaise: Number(row.unpaid_total_paise)
      } : null
    };
  });
}

export async function listDiningAreas(database) {
  const result = await database.query(
    `SELECT a.id, a.name, a.display_order, a.active,
            COUNT(t.id)::INTEGER AS table_count
     FROM dining_areas a LEFT JOIN dining_tables t ON t.area_id = a.id
     WHERE a.outlet_id = $1 GROUP BY a.id ORDER BY a.display_order, a.name`,
    ["outlet-main"]
  );
  return result.rows;
}

export async function createDiningArea(database, actor, input, requestId) {
  const name = requiredText(input.name, "name", 80);
  const id = randomUUID();
  try {
    await database.query(
      "INSERT INTO dining_areas(id, outlet_id, name, display_order) VALUES($1,$2,$3,$4)",
      [id, "outlet-main", name, toSafeNumber(input.displayOrder ?? 0)]
    );
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "DINING_AREA_EXISTS", "A dining area with this name already exists.");
    throw error;
  }
  await database.query(
    `INSERT INTO audit_logs(id, actor_user_id, action, entity_type, entity_id, details, request_id)
     VALUES($1,$2,'DINING_AREA_CREATED','dining_area',$3,$4::JSONB,$5)`,
    [randomUUID(), actor.id, id, JSON.stringify({ name }), requestId]
  );
  return { id, name, displayOrder: toSafeNumber(input.displayOrder ?? 0), active: true };
}

export async function updateDiningArea(database, actor, areaId, input, requestId) {
  const name = requiredText(input.name, "name", 80);
  const active = booleanValue(input.active, "active");
  return database.transaction(async (tx) => {
    const area = await tx.query("SELECT id FROM dining_areas WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [areaId, "outlet-main"]);
    if (!area.rows[0]) throw new HttpError(404, "DINING_AREA_NOT_FOUND", "Dining area was not found.");
    if (!active) {
      const openSessions = await tx.query(
        `SELECT COUNT(*)::INTEGER AS count FROM dining_tables t
         JOIN dining_sessions s ON s.table_id = t.id AND s.status = 'OPEN'
         WHERE t.area_id = $1`,
        [areaId]
      );
      if (openSessions.rows[0].count > 0) throw new HttpError(409, "DINING_AREA_IN_USE", "Close its active table sessions before deactivating this area.");
    }
    const result = await tx.query(
      `UPDATE dining_areas SET name = $2, active = $3, display_order = $4, updated_at = NOW()
       WHERE id = $1 RETURNING id, name, display_order, active`,
      [areaId, name, active, toSafeNumber(input.displayOrder ?? 0)]
    );
    await writeAudit(tx, actor.id, "DINING_AREA_UPDATED", "dining_area", areaId, { name, active }, requestId);
    return result.rows[0];
  });
}

export async function createDiningTable(database, actor, input, requestId) {
  const code = tableCode(input.tableCode);
  const name = requiredText(input.name, "name", 80);
  const capacity = toSafeNumber(input.capacity);
  if (capacity < 1 || capacity > 50) throw new HttpError(400, "INVALID_TABLE_CAPACITY", "Table capacity must be from 1 to 50.", ["capacity"]);
  const areaId = await ensureArea(database, input.areaId || null);
  const id = randomUUID();
  try {
    await database.query(
      `INSERT INTO dining_tables(id, outlet_id, area_id, table_code, name, capacity)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [id, "outlet-main", areaId, code, name, capacity]
    );
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "DINING_TABLE_EXISTS", "A table with that code already exists.");
    throw error;
  }
  await database.query(
    `INSERT INTO audit_logs(id, actor_user_id, action, entity_type, entity_id, details, request_id)
     VALUES($1,$2,'DINING_TABLE_CREATED','dining_table',$3,$4::JSONB,$5)`,
    [randomUUID(), actor.id, id, JSON.stringify({ code, capacity, areaId }), requestId]
  );
  return { id, code, name, capacity, areaId, active: true };
}

export async function updateDiningTable(database, actor, tableId, input, requestId) {
  const code = tableCode(input.tableCode);
  const name = requiredText(input.name, "name", 80);
  const capacity = toSafeNumber(input.capacity);
  const active = booleanValue(input.active, "active");
  if (capacity < 1 || capacity > 50) throw new HttpError(400, "INVALID_TABLE_CAPACITY", "Table capacity must be from 1 to 50.", ["capacity"]);
  const areaId = await ensureArea(database, input.areaId || null);
  return database.transaction(async (tx) => {
    const existing = await tx.query("SELECT id FROM dining_tables WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [tableId, "outlet-main"]);
    if (!existing.rows[0]) throw new HttpError(404, "DINING_TABLE_NOT_FOUND", "Dining table was not found.");
    if (!active) {
      const session = await tx.query("SELECT id FROM dining_sessions WHERE table_id = $1 AND status = 'OPEN'", [tableId]);
      if (session.rows[0]) throw new HttpError(409, "DINING_TABLE_IN_USE", "Close the active table session before deactivating this table.");
    }
    const result = await tx.query(
      `UPDATE dining_tables SET area_id = $2, table_code = $3, name = $4, capacity = $5, active = $6, updated_at = NOW()
       WHERE id = $1 RETURNING id, table_code, name, capacity, area_id, active`,
      [tableId, areaId, code, name, capacity, active]
    );
    await writeAudit(tx, actor.id, "DINING_TABLE_UPDATED", "dining_table", tableId, { code, capacity, active, areaId }, requestId);
    const row = result.rows[0];
    return { id: row.id, code: row.table_code, name: row.name, capacity: row.capacity, areaId: row.area_id, active: row.active };
  });
}

export async function openDiningSession(database, actor, tableId, input, requestId) {
  const guestCount = toSafeNumber(input.guestCount);
  if (guestCount < 1 || guestCount > 50) throw new HttpError(400, "INVALID_GUEST_COUNT", "Guest count must be from 1 to 50.", ["guestCount"]);
  const assignedWaiterUserId = actor.role === "WAITER" ? actor.id : optionalText(input.assignedWaiterUserId, "assignedWaiterUserId", 80);
  return database.transaction(async (tx) => {
    const tableResult = await tx.query("SELECT * FROM dining_tables WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [tableId, "outlet-main"]);
    const table = tableResult.rows[0];
    if (!table || !table.active) throw new HttpError(404, "DINING_TABLE_NOT_FOUND", "Active dining table was not found.");
    if (guestCount > table.capacity) throw new HttpError(409, "TABLE_CAPACITY_EXCEEDED", "Guest count exceeds this table's configured capacity.");
    if (assignedWaiterUserId) {
      const waiter = await tx.query("SELECT id FROM users WHERE id = $1 AND role = 'WAITER' AND active = TRUE", [assignedWaiterUserId]);
      if (!waiter.rows[0]) throw new HttpError(400, "INVALID_WAITER", "Choose an active waiter account.", ["assignedWaiterUserId"]);
    }
    const dueReservation = await tx.query(
      `SELECT id FROM reservations WHERE assigned_table_id = $1 AND status = 'CONFIRMED'
       AND requested_at <= NOW() AND requested_at + (duration_minutes * INTERVAL '1 minute') > NOW()
       LIMIT 1`, [tableId]
    );
    if (dueReservation.rows[0]) throw new HttpError(409, "TABLE_RESERVED_NOW", "This table is currently reserved. Use the reservation seating action.");
    const existing = await tx.query("SELECT id FROM dining_sessions WHERE table_id = $1 AND status = 'OPEN' FOR UPDATE", [tableId]);
    if (existing.rows[0]) throw new HttpError(409, "TABLE_ALREADY_OPEN", "This table already has an open session.");
    const id = randomUUID();
    await tx.query(
      `INSERT INTO dining_sessions(id, outlet_id, table_id, assigned_waiter_user_id, guest_count, opened_by_user_id)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [id, "outlet-main", tableId, assignedWaiterUserId, guestCount, actor.id]
    );
    await writeAudit(tx, actor.id, "DINING_SESSION_OPENED", "dining_session", id, { tableCode: table.table_code, guestCount, assignedWaiterUserId }, requestId);
    return { id, tableId, tableCode: table.table_code, guestCount, assignedWaiterUserId, status: "OPEN" };
  });
}

export async function getDiningSession(database, actor, sessionId) {
  const result = await database.query(
    `SELECT s.*, t.table_code, t.name AS table_name, t.capacity, a.name AS area_name
     FROM dining_sessions s JOIN dining_tables t ON t.id = s.table_id
     LEFT JOIN dining_areas a ON a.id = t.area_id
     WHERE s.id = $1 AND s.outlet_id = $2`,
    [sessionId, "outlet-main"]
  );
  const session = result.rows[0];
  if (!session || (actor.role === "WAITER" && session.assigned_waiter_user_id && session.assigned_waiter_user_id !== actor.id)) {
    throw new HttpError(404, "DINING_SESSION_NOT_FOUND", "Dining session was not found.");
  }
  const orders = await database.query(
    `SELECT id, display_code, source, status, payment_status, total_paise, created_at
     FROM orders WHERE dining_session_id = $1 ORDER BY created_at`,
    [sessionId]
  );
  return {
    id: session.id,
    tableId: session.table_id,
    tableCode: session.table_code,
    tableName: session.table_name,
    areaName: session.area_name,
    capacity: session.capacity,
    guestCount: session.guest_count,
    assignedWaiterUserId: session.assigned_waiter_user_id,
    status: session.status,
    openedAt: session.opened_at,
    orders: orders.rows.map((order) => ({
      id: order.id,
      displayCode: order.display_code,
      source: order.source,
      status: order.status,
      paymentStatus: order.payment_status,
      totalPaise: order.total_paise,
      createdAt: order.created_at
    }))
  };
}

export async function closeDiningSession(database, actor, sessionId, requestId) {
  return database.transaction(async (tx) => {
    const result = await tx.query(
      `SELECT s.*, t.table_code FROM dining_sessions s JOIN dining_tables t ON t.id = s.table_id
       WHERE s.id = $1 AND s.outlet_id = $2 FOR UPDATE OF s`,
      [sessionId, "outlet-main"]
    );
    const session = result.rows[0];
    if (!session || (actor.role === "WAITER" && session.assigned_waiter_user_id && session.assigned_waiter_user_id !== actor.id)) {
      throw new HttpError(404, "DINING_SESSION_NOT_FOUND", "Dining session was not found.");
    }
    if (session.status !== "OPEN") throw new HttpError(409, "DINING_SESSION_ALREADY_CLOSED", "This dining session is already closed.");
    const unsettled = await tx.query(
      `SELECT COUNT(*)::INTEGER AS count FROM orders
       WHERE dining_session_id = $1 AND NOT (status = 'COMPLETED' OR (status = 'CANCELLED' AND payment_status = 'UNPAID'))`,
      [sessionId]
    );
    if (unsettled.rows[0].count > 0) throw new HttpError(409, "TABLE_HAS_OPEN_ORDERS", "Complete or cancel all table orders before closing the session.");
    await tx.query("UPDATE dining_sessions SET status = 'CLOSED', closed_by_user_id = $2, closed_at = NOW() WHERE id = $1", [sessionId, actor.id]);
    const completedReservation = await tx.query(
      `UPDATE reservations SET status = 'COMPLETED', closed_at = NOW(), updated_at = NOW()
       WHERE dining_session_id = $1 AND status = 'SEATED' RETURNING id`, [sessionId]
    );
    for (const reservation of completedReservation.rows) {
      await writeAudit(tx, actor.id, "RESERVATION_COMPLETED", "reservation", reservation.id, { diningSessionId: sessionId }, requestId);
    }
    await writeAudit(tx, actor.id, "DINING_SESSION_CLOSED", "dining_session", sessionId, { tableCode: session.table_code }, requestId);
    return { id: sessionId, status: "CLOSED" };
  });
}
