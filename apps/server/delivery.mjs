import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { booleanValue, requiredText, toSafeNumber, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";
const MANAGEMENT_ROLES = new Set(["OWNER", "ADMIN", "MANAGER"]);

function zoneInput(input) {
  const name = requiredText(input.name, "name", 80);
  const postalSource = Array.isArray(input.postalCodes) ? input.postalCodes : String(input.postalCodes || "").split(/[\s,;]+/);
  const postalCodes = [...new Set(postalSource.map((code) => String(code).trim()).filter(Boolean))];
  if (!postalCodes.length || postalCodes.length > 500 || postalCodes.some((code) => !/^\d{6}$/.test(code))) {
    throw new HttpError(400, "INVALID_DELIVERY_POSTAL_CODES", "Enter 1–500 valid six-digit postal codes.", ["postalCodes"]);
  }
  const deliveryFeePaise = toSafeNumber(input.deliveryFeePaise);
  const minimumOrderPaise = toSafeNumber(input.minimumOrderPaise ?? 0);
  const estimatedMinutes = toSafeNumber(input.estimatedMinutes);
  if (deliveryFeePaise < 0 || minimumOrderPaise < 0) throw new HttpError(400, "INVALID_DELIVERY_AMOUNT", "Delivery fee and minimum cannot be negative.");
  if (estimatedMinutes < 5 || estimatedMinutes > 360) throw new HttpError(400, "INVALID_DELIVERY_ESTIMATE", "Estimated delivery time must be between 5 and 360 minutes.");
  const active = input.active === undefined ? true : booleanValue(input.active, "active");
  return { name, postalCodes, deliveryFeePaise, minimumOrderPaise, estimatedMinutes, active };
}

export async function resolveDeliveryZone(database, postalCode) {
  const code = String(postalCode || "").trim();
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, "INVALID_POSTAL_CODE", "Enter a valid six-digit delivery postal code.", ["postalCode"]);
  const result = await database.query(
    "SELECT id, name, postal_codes, delivery_fee_paise, minimum_order_paise, estimated_minutes FROM delivery_zones WHERE outlet_id = $1 AND active = TRUE AND $2 = ANY(postal_codes)",
    [OUTLET_ID, code]
  );
  if (result.rows.length === 0) throw new HttpError(409, "DELIVERY_NOT_AVAILABLE", "Delivery is not configured for this postal code.", ["postalCode"]);
  if (result.rows.length > 1) throw new HttpError(409, "DELIVERY_ZONE_AMBIGUOUS", "The delivery area needs staff configuration before this order can be placed.");
  return result.rows[0];
}

export async function listDeliveryZones(database) {
  const result = await database.query("SELECT id, name, postal_codes, delivery_fee_paise, minimum_order_paise, estimated_minutes, active FROM delivery_zones WHERE outlet_id = $1 ORDER BY active DESC, name", [OUTLET_ID]);
  return { zones: result.rows.map((row) => ({
    id: row.id, name: row.name, postalCodes: row.postal_codes,
    deliveryFeePaise: row.delivery_fee_paise, minimumOrderPaise: row.minimum_order_paise,
    estimatedMinutes: row.estimated_minutes, active: row.active
  })) };
}

export async function createDeliveryZone(database, actor, input, requestId) {
  const zone = zoneInput(input);
  const id = randomUUID();
  try {
    await database.transaction(async (tx) => {
      await tx.query("SELECT id FROM outlets WHERE id = $1 FOR UPDATE", [OUTLET_ID]);
      const overlap = await tx.query("SELECT name FROM delivery_zones WHERE outlet_id = $1 AND active = TRUE AND postal_codes && $2::TEXT[] LIMIT 1", [OUTLET_ID, zone.postalCodes]);
      if (zone.active && overlap.rows[0]) throw new HttpError(409, "POSTAL_CODE_ALREADY_ASSIGNED", `One or more postal codes are already assigned to ${overlap.rows[0].name}.`);
      await tx.query(
        `INSERT INTO delivery_zones(id, outlet_id, name, postal_codes, delivery_fee_paise, minimum_order_paise, estimated_minutes, active)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, OUTLET_ID, zone.name, zone.postalCodes, zone.deliveryFeePaise, zone.minimumOrderPaise, zone.estimatedMinutes, zone.active]
      );
      await writeAudit(tx, actor.id, "DELIVERY_ZONE_CREATED", "delivery_zone", id, { name: zone.name, postalCodeCount: zone.postalCodes.length }, requestId);
    });
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "DELIVERY_ZONE_EXISTS", "A delivery zone with that name already exists.");
    throw error;
  }
  return { id, ...zone };
}

export async function updateDeliveryZone(database, actor, zoneId, input, requestId) {
  const zone = zoneInput(input);
  return database.transaction(async (tx) => {
    await tx.query("SELECT id FROM outlets WHERE id = $1 FOR UPDATE", [OUTLET_ID]);
    const existing = await tx.query("SELECT id FROM delivery_zones WHERE id = $1 AND outlet_id = $2 FOR UPDATE", [zoneId, OUTLET_ID]);
    if (!existing.rows[0]) throw new HttpError(404, "DELIVERY_ZONE_NOT_FOUND", "Delivery zone was not found.");
    if (zone.active) {
      const overlap = await tx.query("SELECT name FROM delivery_zones WHERE outlet_id = $1 AND id <> $2 AND active = TRUE AND postal_codes && $3::TEXT[] LIMIT 1", [OUTLET_ID, zoneId, zone.postalCodes]);
      if (overlap.rows[0]) throw new HttpError(409, "POSTAL_CODE_ALREADY_ASSIGNED", `One or more postal codes are already assigned to ${overlap.rows[0].name}.`);
    }
    const updated = await tx.query(
      `UPDATE delivery_zones SET name = $2, postal_codes = $3, delivery_fee_paise = $4,
       minimum_order_paise = $5, estimated_minutes = $6, active = $7, updated_at = NOW()
       WHERE id = $1 RETURNING id`,
      [zoneId, zone.name, zone.postalCodes, zone.deliveryFeePaise, zone.minimumOrderPaise, zone.estimatedMinutes, zone.active]
    );
    await writeAudit(tx, actor.id, "DELIVERY_ZONE_UPDATED", "delivery_zone", zoneId, { name: zone.name, postalCodeCount: zone.postalCodes.length, active: zone.active }, requestId);
    return { id: updated.rows[0].id, ...zone };
  });
}

export async function createDeliveryJob(tx, order, actor, requestId) {
  const id = randomUUID();
  await tx.query("INSERT INTO delivery_jobs(id, outlet_id, order_id) VALUES($1,$2,$3)", [id, OUTLET_ID, order.id]);
  await tx.query("INSERT INTO delivery_job_events(id, delivery_job_id, from_status, to_status, actor_user_id) VALUES($1,$2,NULL,'PENDING',$3)", [randomUUID(), id, actor.id]);
  await writeAudit(tx, actor.id, "DELIVERY_JOB_CREATED", "delivery_job", id, { orderId: order.id }, requestId);
  return id;
}

export async function listDeliveryJobs(database, actor) {
  const driverFilter = actor.role === "DRIVER" ? " AND j.driver_user_id = $2" : "";
  const params = actor.role === "DRIVER" ? [OUTLET_ID, actor.id] : [OUTLET_ID];
  const result = await database.query(
    `SELECT j.id, j.status, j.driver_user_id, j.assigned_at, j.picked_up_at, j.delivered_at, j.failure_reason,
            o.id AS order_id, o.display_code, o.status AS order_status, o.payment_status, o.total_paise,
            o.customer_name, o.customer_phone, o.delivery_address, o.delivery_postal_code,
            z.name AS zone_name, u.display_name AS driver_name
     FROM delivery_jobs j JOIN orders o ON o.id = j.order_id
     LEFT JOIN delivery_zones z ON z.id = o.delivery_zone_id
     LEFT JOIN users u ON u.id = j.driver_user_id
     WHERE j.outlet_id = $1${driverFilter}
     ORDER BY CASE j.status WHEN 'PENDING' THEN 0 WHEN 'ASSIGNED' THEN 1 WHEN 'PICKED_UP' THEN 2 ELSE 3 END, j.created_at DESC LIMIT 200`, params
  );
  const drivers = MANAGEMENT_ROLES.has(actor.role)
    ? (await database.query("SELECT id, display_name FROM users WHERE role = 'DRIVER' AND active = TRUE ORDER BY display_name")).rows.map((row) => ({ id: row.id, name: row.display_name }))
    : [];
  return { drivers, jobs: result.rows.map((row) => ({
    id: row.id, orderId: row.order_id, orderCode: row.display_code, status: row.status, orderStatus: row.order_status,
    paymentStatus: row.payment_status, totalPaise: row.total_paise, customerName: row.customer_name,
    customerPhone: row.customer_phone, address: row.delivery_address, postalCode: row.delivery_postal_code,
    zoneName: row.zone_name, driverUserId: row.driver_user_id, driverName: row.driver_name,
    assignedAt: row.assigned_at, pickedUpAt: row.picked_up_at, deliveredAt: row.delivered_at, failureReason: row.failure_reason
  })) };
}

export async function updateDeliveryJob(database, actor, jobId, input, requestId) {
  const nextStatus = String(input.status || "").toUpperCase();
  return database.transaction(async (tx) => {
    const result = await tx.query(
      `SELECT j.*, o.display_code, o.status AS order_status, o.payment_status, o.total_paise
       FROM delivery_jobs j JOIN orders o ON o.id = j.order_id
       WHERE j.id = $1 AND j.outlet_id = $2 FOR UPDATE OF j, o`, [jobId, OUTLET_ID]
    );
    const job = result.rows[0];
    if (!job) throw new HttpError(404, "DELIVERY_JOB_NOT_FOUND", "Delivery job was not found.");
    const manager = MANAGEMENT_ROLES.has(actor.role);
    let driverId = job.driver_user_id;
    let failureReason = null;
    if (nextStatus === "ASSIGNED") {
      if (!manager) throw new HttpError(403, "PERMISSION_DENIED", "Only a manager can assign a delivery driver.");
      if (!["PENDING", "ASSIGNED", "FAILED"].includes(job.status)) throw new HttpError(409, "DELIVERY_STATE_CONFLICT", "A driver cannot be reassigned after pickup.");
      driverId = String(input.driverUserId || "");
      const driver = await tx.query("SELECT id FROM users WHERE id = $1 AND role = 'DRIVER' AND active = TRUE", [driverId]);
      if (!driver.rows[0]) throw new HttpError(400, "INVALID_DELIVERY_DRIVER", "Choose an active delivery driver.", ["driverUserId"]);
    } else if (nextStatus === "CANCELLED") {
      if (!manager) throw new HttpError(403, "PERMISSION_DENIED", "Only a manager can cancel a delivery job.");
      if (!["PENDING", "ASSIGNED", "FAILED"].includes(job.status)) throw new HttpError(409, "DELIVERY_STATE_CONFLICT", "A job cannot be cancelled after pickup.");
      if (job.order_status !== "CONFIRMED" || job.payment_status !== "UNPAID") throw new HttpError(409, "DELIVERY_ORDER_ALREADY_STARTED", "An accepted delivery can be cancelled only before kitchen preparation starts and before payment.");
      failureReason = requiredText(input.reason, "reason", 240);
      const kitchen = await tx.query(
        `SELECT kt.id FROM kitchen_tickets kt
         WHERE kt.order_id = $1 AND kt.status = 'NEW'
           AND NOT EXISTS (SELECT 1 FROM kitchen_ticket_items kti WHERE kti.ticket_id = kt.id AND kti.status <> 'NEW')
         FOR UPDATE`, [job.order_id]
      );
      if (!kitchen.rows[0]) throw new HttpError(409, "DELIVERY_ORDER_ALREADY_STARTED", "Kitchen preparation has started; resolve the order with the manager before cancelling delivery.");
      await tx.query("UPDATE orders SET status = 'CANCELLED', version = version + 1, updated_at = NOW() WHERE id = $1", [job.order_id]);
      await tx.query(
        `INSERT INTO order_status_events(id, order_id, from_status, to_status, actor_user_id, reason, source)
         VALUES($1,$2,$3,'CANCELLED',$4,$5,'DELIVERY')`,
        [randomUUID(), job.order_id, job.order_status, actor.id, failureReason]
      );
      await tx.query("UPDATE kitchen_ticket_items SET status = 'CANCELLED', updated_at = NOW() WHERE ticket_id = $1", [kitchen.rows[0].id]);
      await tx.query("UPDATE kitchen_tickets SET status = 'CANCELLED', updated_at = NOW() WHERE id = $1", [kitchen.rows[0].id]);
    } else if (["PICKED_UP", "DELIVERED", "FAILED"].includes(nextStatus)) {
      if (!manager && (actor.role !== "DRIVER" || job.driver_user_id !== actor.id)) throw new HttpError(404, "DELIVERY_JOB_NOT_FOUND", "Delivery job was not found.");
      if (nextStatus === "PICKED_UP") {
        if (job.status !== "ASSIGNED" || job.order_status !== "READY") throw new HttpError(409, "DELIVERY_ORDER_NOT_READY", "An assigned driver can pick up only a kitchen-ready order.");
      } else if (nextStatus === "DELIVERED") {
        if (job.status !== "PICKED_UP" || job.order_status !== "READY") throw new HttpError(409, "DELIVERY_STATE_CONFLICT", "Mark the assigned job picked up and the order kitchen-ready before delivery.");
        if (job.payment_status === "UNPAID" && Number(input.cashReceivedPaise) !== Number(job.total_paise)) {
          throw new HttpError(409, "DELIVERY_CASH_CONFIRMATION_REQUIRED", "Enter the exact cash-on-delivery amount shown for this order.");
        }
        if (job.payment_status === "UNPAID") {
          await tx.query("INSERT INTO payments(id, order_id, method, amount_paise, received_by, reference) VALUES($1,$2,'CASH',$3,$4,$5)", [randomUUID(), job.order_id, job.total_paise, actor.id, `Delivery cash ${job.display_code}`]);
          await tx.query("UPDATE orders SET payment_status = 'PAID', status = 'COMPLETED', version = version + 1, updated_at = NOW() WHERE id = $1", [job.order_id]);
        } else {
          await tx.query("UPDATE orders SET status = 'COMPLETED', version = version + 1, updated_at = NOW() WHERE id = $1", [job.order_id]);
        }
        await tx.query("INSERT INTO order_status_events(id, order_id, from_status, to_status, actor_user_id, source) VALUES($1,$2,'READY','COMPLETED',$3,'DELIVERY')", [randomUUID(), job.order_id, actor.id]);
      } else {
        if (!["ASSIGNED", "PICKED_UP"].includes(job.status)) throw new HttpError(409, "DELIVERY_STATE_CONFLICT", "This delivery job cannot be marked failed in its current state.");
        failureReason = requiredText(input.reason, "reason", 240);
      }
    } else {
      throw new HttpError(400, "INVALID_DELIVERY_STATUS", "Choose an available delivery action.", ["status"]);
    }
    const updated = await tx.query(
      `UPDATE delivery_jobs SET status = $2, driver_user_id = $3,
       assigned_by_user_id = CASE WHEN $2 = 'ASSIGNED' THEN $4 ELSE assigned_by_user_id END,
       assigned_at = CASE WHEN $2 = 'ASSIGNED' THEN NOW() ELSE assigned_at END,
       picked_up_at = CASE WHEN $2 = 'PICKED_UP' THEN NOW() ELSE picked_up_at END,
       delivered_at = CASE WHEN $2 = 'DELIVERED' THEN NOW() ELSE delivered_at END,
       failure_reason = $5, updated_at = NOW() WHERE id = $1 RETURNING status`,
      [jobId, nextStatus, driverId, actor.id, failureReason]
    );
    const eventDetails = { driverUserId: driverId, reason: failureReason, cashReceivedPaise: nextStatus === "DELIVERED" && job.payment_status === "UNPAID" ? Number(job.total_paise) : null };
    await tx.query("INSERT INTO delivery_job_events(id, delivery_job_id, from_status, to_status, actor_user_id, details) VALUES($1,$2,$3,$4,$5,$6::JSONB)", [randomUUID(), jobId, job.status, nextStatus, actor.id, JSON.stringify(eventDetails)]);
    await writeAudit(tx, actor.id, `DELIVERY_JOB_${nextStatus}`, "delivery_job", jobId, eventDetails, requestId);
    return { id: jobId, status: updated.rows[0].status, orderId: job.order_id };
  });
}
