import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";

export const KITCHEN_STATIONS = Object.freeze(["Tandoor", "Biryani", "Main Course", "Indian Breads", "Fry Section", "Packing"]);

export function requiredText(value, field, maxLength) {
  const text = String(value ?? "").trim();
  if (!text || text.length > maxLength) {
    throw new HttpError(400, `INVALID_${field.toUpperCase()}`, `Enter ${field} using 1–${maxLength} characters.`, [field]);
  }
  return text;
}

export function optionalText(value, field, maxLength) {
  const text = String(value ?? "").trim();
  if (text.length > maxLength) {
    throw new HttpError(400, `INVALID_${field.toUpperCase()}`, `${field} must be ${maxLength} characters or fewer.`, [field]);
  }
  return text || null;
}

export function booleanValue(value, field) {
  if (typeof value !== "boolean") {
    throw new HttpError(400, `INVALID_${field.toUpperCase()}`, `${field} must be true or false.`, [field]);
  }
  return value;
}

export async function writeAudit(tx, actorUserId, action, entityType, entityId, details = {}, requestId = null) {
  await tx.query(
    `INSERT INTO audit_logs(id, actor_user_id, action, entity_type, entity_id, details, request_id)
     VALUES($1, $2, $3, $4, $5, $6::JSONB, $7)`,
    [randomUUID(), actorUserId, action, entityType, entityId, JSON.stringify(details), requestId]
  );
}

export function toSafeNumber(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new HttpError(400, "INVALID_AMOUNT", "Amount is outside the supported range.");
  return number;
}
