import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { optionalText, requiredText, toSafeNumber, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";
const PAYMENT_METHODS = new Set(["CASH", "UPI", "CARD", "BANK_TRANSFER"]);

function dateValue(value, field) {
  const date = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "INVALID_EXPENSE_DATE", "Enter an expense date in YYYY-MM-DD format.", [field]);
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new HttpError(400, "INVALID_EXPENSE_DATE", "Enter a valid calendar date.", [field]);
  }
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date()).map((part) => [part.type, part.value]));
  const today = `${parts.year}-${parts.month}-${parts.day}`;
  if (date > today) throw new HttpError(400, "FUTURE_EXPENSE_DATE", "Expense date cannot be in the future.", [field]);
  return date;
}

function dateRange(input) {
  const from = dateValue(input.from, "from");
  const to = dateValue(input.to, "to");
  const span = (new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86_400_000;
  if (span < 0 || span > 365) throw new HttpError(400, "INVALID_EXPENSE_RANGE", "Choose a report period up to one year.", ["from", "to"]);
  return { from, to };
}

export async function listExpenses(database, input) {
  const { from, to } = dateRange(input);
  const [result, summary] = await Promise.all([database.query(
    `SELECT e.id, e.category, e.description, e.amount_paise, e.payment_method,
            e.reference, e.occurred_on, e.created_at, u.display_name AS recorded_by
     FROM expenses e JOIN users u ON u.id = e.recorded_by_user_id
     WHERE e.outlet_id = $1 AND e.occurred_on BETWEEN $2::DATE AND $3::DATE
     ORDER BY e.occurred_on DESC, e.created_at DESC LIMIT 500`,
    [OUTLET_ID, from, to]
  ), database.query(
    `SELECT COALESCE(SUM(amount_paise),0)::BIGINT AS total_paise, COUNT(*)::INTEGER AS count
     FROM expenses WHERE outlet_id = $1 AND occurred_on BETWEEN $2::DATE AND $3::DATE`,
    [OUTLET_ID, from, to]
  )]);
  return { from, to, summary: { totalPaise: Number(summary.rows[0].total_paise), count: summary.rows[0].count, truncated: summary.rows[0].count > result.rows.length }, expenses: result.rows.map((row) => ({
    id: row.id, category: row.category, description: row.description,
    amountPaise: row.amount_paise, paymentMethod: row.payment_method,
    reference: row.reference, expenseDate: row.occurred_on,
    recordedAt: row.created_at, recordedBy: row.recorded_by
  })) };
}

export async function listExpensesForExport(database, input) {
  const { from, to } = dateRange(input);
  const result = await database.query(
    `SELECT e.id, e.category, e.description, e.amount_paise, e.payment_method,
            e.reference, e.occurred_on::TEXT AS expense_date, e.created_at,
            u.display_name AS recorded_by
     FROM expenses e JOIN users u ON u.id = e.recorded_by_user_id
     WHERE e.outlet_id = $1 AND e.occurred_on BETWEEN $2::DATE AND $3::DATE
     ORDER BY e.occurred_on ASC, e.created_at ASC LIMIT 10001`,
    [OUTLET_ID, from, to]
  );
  if (result.rows.length > 10000) {
    throw new HttpError(413, "EXPENSE_EXPORT_TOO_LARGE", "Choose a shorter date range to export at most 10,000 expense rows.", ["from", "to"]);
  }
  return result.rows;
}

export async function recordExpense(database, actor, input, idempotencyKey, requestId) {
  if (typeof idempotencyKey !== "string" || idempotencyKey.length < 16 || idempotencyKey.length > 100) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", "A unique expense request key is required.");
  }
  const category = requiredText(input.category, "category", 50);
  const description = requiredText(input.description, "description", 400);
  const amountPaise = toSafeNumber(input.amountPaise);
  if (amountPaise < 1 || amountPaise > 2_000_000_000) throw new HttpError(400, "INVALID_EXPENSE_AMOUNT", "Enter a positive amount under ₹20,000,000.", ["amountPaise"]);
  const paymentMethod = String(input.paymentMethod || "").toUpperCase();
  if (!PAYMENT_METHODS.has(paymentMethod)) throw new HttpError(400, "INVALID_EXPENSE_PAYMENT_METHOD", "Choose cash, UPI, card or bank transfer.", ["paymentMethod"]);
  const expenseDate = dateValue(input.expenseDate, "expenseDate");
  const reference = optionalText(input.reference, "reference", 120);
  const id = randomUUID();
  try {
    await database.transaction(async (tx) => {
      const previous = await tx.query("SELECT id FROM expenses WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, idempotencyKey]);
      if (previous.rows[0]) return;
      await tx.query(
        `INSERT INTO expenses(id, outlet_id, category, description, amount_paise, payment_method,
                              reference, occurred_on, recorded_by_user_id, idempotency_key)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, OUTLET_ID, category, description, amountPaise, paymentMethod, reference, expenseDate, actor.id, idempotencyKey]
      );
      await writeAudit(tx, actor.id, "EXPENSE_RECORDED", "expense", id, { category, amountPaise, paymentMethod, expenseDate }, requestId);
    });
  } catch (error) {
    if (error.code === "23505") {
      const previous = await database.query("SELECT id FROM expenses WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, idempotencyKey]);
      if (previous.rows[0]) return { duplicate: true, id: previous.rows[0].id };
    }
    throw error;
  }
  const saved = await database.query("SELECT id FROM expenses WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, idempotencyKey]);
  if (saved.rows[0]?.id !== id) return { duplicate: true, id: saved.rows[0]?.id };
  return { duplicate: false, id, category, description, amountPaise, paymentMethod, reference, expenseDate };
}
