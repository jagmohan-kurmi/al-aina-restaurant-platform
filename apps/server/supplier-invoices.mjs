import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { optionalText, requiredText, toSafeNumber, writeAudit } from "./common.mjs";

const OUTLET_ID = "outlet-main";
const PAYMENT_METHODS = new Set(["CASH", "UPI", "CARD", "BANK_TRANSFER", "CHEQUE"]);

function idempotencyKey(value, label) {
  if (typeof value !== "string" || value.length < 16 || value.length > 100 || !/^[A-Za-z0-9._:-]+$/.test(value)) {
    throw new HttpError(400, "IDEMPOTENCY_KEY_REQUIRED", `A unique ${label} request key is required.`);
  }
  return value;
}

function dateValue(value, field) {
  const date = String(value || "");
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new HttpError(400, "INVALID_INVOICE_DATE", "Enter a valid date in YYYY-MM-DD format.", [field]);
  }
  return date;
}

function uniqueReceiptIds(value) {
  if (!Array.isArray(value) || !value.length || value.length > 100) throw new HttpError(400, "INVALID_INVOICE_RECEIPTS", "Match the invoice to 1–100 goods receipts.", ["receiptIds"]);
  const ids = value.map((id) => String(id || ""));
  if (ids.some((id) => !id || id.length > 80) || new Set(ids).size !== ids.length) throw new HttpError(400, "INVALID_INVOICE_RECEIPTS", "Receipt references must be valid and unique.", ["receiptIds"]);
  return ids.sort();
}

export async function createSupplierInvoice(database, actor, input, key, requestId) {
  const requestKey = idempotencyKey(key, "supplier invoice");
  const previousInvoice = await database.query("SELECT id, status FROM supplier_invoices WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, requestKey]);
  if (previousInvoice.rows[0]) return { id: previousInvoice.rows[0].id, status: previousInvoice.rows[0].status, duplicate: true };
  const supplierId = String(input.supplierId || "");
  if (!supplierId || supplierId.length > 80) throw new HttpError(400, "INVALID_SUPPLIER", "Choose a supplier.", ["supplierId"]);
  const purchaseOrderId = input.purchaseOrderId ? String(input.purchaseOrderId) : null;
  const invoiceNumber = requiredText(input.invoiceNumber, "invoiceNumber", 100);
  const invoiceDate = dateValue(input.invoiceDate, "invoiceDate");
  const dueDate = input.dueDate ? dateValue(input.dueDate, "dueDate") : null;
  if (dueDate && dueDate < invoiceDate) throw new HttpError(400, "INVALID_INVOICE_DUE_DATE", "Due date cannot be earlier than the invoice date.", ["dueDate"]);
  const totalPaise = toSafeNumber(input.totalPaise);
  if (totalPaise < 1 || totalPaise > 2_000_000_000) throw new HttpError(400, "INVALID_INVOICE_AMOUNT", "Invoice total must be a positive amount under ₹20,000,000.", ["totalPaise"]);
  const note = optionalText(input.note, "note", 500);
  const receiptIds = uniqueReceiptIds(input.receiptIds);
  const id = randomUUID();
  try {
    return await database.transaction(async (tx) => {
      const supplier = await tx.query("SELECT id FROM inventory_suppliers WHERE id = $1 AND outlet_id = $2", [supplierId, OUTLET_ID]);
      if (!supplier.rows[0]) throw new HttpError(400, "INVALID_SUPPLIER", "Choose a known supplier.", ["supplierId"]);
      if (purchaseOrderId) {
        const po = await tx.query("SELECT id, supplier_id FROM purchase_orders WHERE id = $1 AND outlet_id = $2", [purchaseOrderId, OUTLET_ID]);
        if (!po.rows[0] || po.rows[0].supplier_id !== supplierId) throw new HttpError(400, "INVALID_PURCHASE_ORDER", "Choose a purchase order for this supplier.", ["purchaseOrderId"]);
      }
      const receipts = [];
      for (const receiptId of receiptIds) {
        const result = await tx.query(
          `SELECT id, supplier_id, purchase_order_id FROM inventory_receipts
           WHERE id = $1 AND outlet_id = $2 FOR UPDATE`, [receiptId, OUTLET_ID]
        );
        const receipt = result.rows[0];
        if (!receipt || receipt.supplier_id !== supplierId || (purchaseOrderId && receipt.purchase_order_id !== purchaseOrderId)) {
          throw new HttpError(400, "INVALID_INVOICE_RECEIPT", "Every matched goods receipt must belong to the selected supplier and purchase order.", ["receiptIds"]);
        }
        const existingMatch = await tx.query("SELECT id FROM supplier_invoice_receipts WHERE receipt_id = $1", [receipt.id]);
        if (existingMatch.rows[0]) throw new HttpError(409, "RECEIPT_ALREADY_INVOICED", "A selected goods receipt is already matched to a supplier invoice.", ["receiptIds"]);
        receipts.push(receipt);
      }
      await tx.query(
        `INSERT INTO supplier_invoices(id, outlet_id, supplier_id, purchase_order_id, invoice_number, invoice_date, due_date,
                                       total_paise, paid_paise, status, note, idempotency_key, recorded_by_user_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,0,'UNPAID',$9,$10,$11)`,
        [id, OUTLET_ID, supplierId, purchaseOrderId, invoiceNumber, invoiceDate, dueDate, totalPaise, note, requestKey, actor.id]
      );
      for (const receipt of receipts) await tx.query(
        "INSERT INTO supplier_invoice_receipts(id, supplier_invoice_id, receipt_id) VALUES($1,$2,$3)",
        [randomUUID(), id, receipt.id]
      );
      await writeAudit(tx, actor.id, "SUPPLIER_INVOICE_RECORDED", "supplier_invoice", id, { supplierId, purchaseOrderId, invoiceNumber, totalPaise, receiptCount: receipts.length, invoiceDate, dueDate }, requestId);
      return { id, status: "UNPAID", duplicate: false };
    });
  } catch (error) {
    if (error.code === "23505") {
      const prior = await database.query("SELECT id, status FROM supplier_invoices WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, requestKey]);
      if (prior.rows[0]) return { id: prior.rows[0].id, status: prior.rows[0].status, duplicate: true };
      const duplicateNumber = await database.query("SELECT id FROM supplier_invoices WHERE outlet_id = $1 AND supplier_id = $2 AND invoice_number = $3", [OUTLET_ID, supplierId, invoiceNumber]);
      if (duplicateNumber.rows[0]) throw new HttpError(409, "SUPPLIER_INVOICE_EXISTS", "This supplier invoice number is already recorded.");
    }
    throw error;
  }
}

export async function recordSupplierPayment(database, actor, invoiceId, input, key, requestId) {
  const requestKey = idempotencyKey(key, "supplier payment");
  const amountPaise = toSafeNumber(input.amountPaise);
  if (amountPaise < 1 || amountPaise > 2_000_000_000) throw new HttpError(400, "INVALID_SUPPLIER_PAYMENT_AMOUNT", "Payment must be a positive amount under ₹20,000,000.", ["amountPaise"]);
  const paymentMethod = String(input.paymentMethod || "").toUpperCase();
  if (!PAYMENT_METHODS.has(paymentMethod)) throw new HttpError(400, "INVALID_SUPPLIER_PAYMENT_METHOD", "Choose cash, UPI, card, bank transfer or cheque.", ["paymentMethod"]);
  const reference = optionalText(input.reference, "reference", 120);
  const priorPayment = await database.query("SELECT id, supplier_invoice_id FROM supplier_payments WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, requestKey]);
  if (priorPayment.rows[0]) return { id: priorPayment.rows[0].id, invoiceId: priorPayment.rows[0].supplier_invoice_id, duplicate: true };
  const paymentId = randomUUID();
  try {
    return await database.transaction(async (tx) => {
      const invoiceResult = await tx.query(
        `SELECT id, supplier_id, total_paise, paid_paise, status FROM supplier_invoices
         WHERE id = $1 AND outlet_id = $2 FOR UPDATE`, [invoiceId, OUTLET_ID]
      );
      const invoice = invoiceResult.rows[0];
      if (!invoice) throw new HttpError(404, "SUPPLIER_INVOICE_NOT_FOUND", "Supplier invoice was not found.");
      const retry = await tx.query("SELECT id, supplier_invoice_id FROM supplier_payments WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, requestKey]);
      if (retry.rows[0]) return { id: retry.rows[0].id, invoiceId: retry.rows[0].supplier_invoice_id, duplicate: true };
      const outstandingPaise = Number(invoice.total_paise) - Number(invoice.paid_paise);
      if (amountPaise > outstandingPaise) throw new HttpError(409, "SUPPLIER_PAYMENT_EXCEEDS_BALANCE", "Payment cannot exceed the outstanding invoice balance.", ["amountPaise"]);
      const nextPaid = Number(invoice.paid_paise) + amountPaise;
      const status = nextPaid === Number(invoice.total_paise) ? "PAID" : "PARTIALLY_PAID";
      await tx.query(
        `INSERT INTO supplier_payments(id, outlet_id, supplier_id, supplier_invoice_id, idempotency_key, amount_paise, payment_method, reference, recorded_by_user_id)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [paymentId, OUTLET_ID, invoice.supplier_id, invoice.id, requestKey, amountPaise, paymentMethod, reference, actor.id]
      );
      await tx.query("UPDATE supplier_invoices SET paid_paise = $2, status = $3, updated_at = NOW() WHERE id = $1", [invoice.id, nextPaid, status]);
      await writeAudit(tx, actor.id, "SUPPLIER_PAYMENT_RECORDED", "supplier_invoice", invoice.id, { paymentId, amountPaise, paymentMethod, status, outstandingPaise: Number(invoice.total_paise) - nextPaid }, requestId);
      return { id: paymentId, invoiceId: invoice.id, status, paidPaise: nextPaid, outstandingPaise: Number(invoice.total_paise) - nextPaid, duplicate: false };
    });
  } catch (error) {
    if (error.code === "23505") {
      const prior = await database.query("SELECT id, supplier_invoice_id FROM supplier_payments WHERE outlet_id = $1 AND idempotency_key = $2", [OUTLET_ID, requestKey]);
      if (prior.rows[0]) return { id: prior.rows[0].id, invoiceId: prior.rows[0].supplier_invoice_id, duplicate: true };
    }
    throw error;
  }
}

export async function listSupplierInvoices(database) {
  const [invoiceResult, receiptResult, paymentResult, availableResult] = await Promise.all([
    database.query(
      `SELECT si.id, si.supplier_id, s.name AS supplier_name, si.purchase_order_id, po.reference AS purchase_order_reference,
              si.invoice_number, si.invoice_date, si.due_date, si.total_paise, si.paid_paise, si.status, si.note, si.created_at
       FROM supplier_invoices si JOIN inventory_suppliers s ON s.id = si.supplier_id
       LEFT JOIN purchase_orders po ON po.id = si.purchase_order_id
       WHERE si.outlet_id = $1 ORDER BY si.invoice_date DESC, si.created_at DESC LIMIT 200`, [OUTLET_ID]
    ),
    database.query(
      `SELECT sir.supplier_invoice_id, r.id, r.reference, r.received_at, po.reference AS purchase_order_reference
       FROM supplier_invoice_receipts sir JOIN inventory_receipts r ON r.id = sir.receipt_id
       LEFT JOIN purchase_orders po ON po.id = r.purchase_order_id
       JOIN supplier_invoices si ON si.id = sir.supplier_invoice_id
       WHERE si.outlet_id = $1 ORDER BY r.received_at`, [OUTLET_ID]
    ),
    database.query(
      `SELECT id, supplier_invoice_id, amount_paise, payment_method, reference, paid_at
       FROM supplier_payments WHERE outlet_id = $1 ORDER BY paid_at DESC LIMIT 1000`, [OUTLET_ID]
    ),
    database.query(
      `SELECT r.id, r.supplier_id, s.name AS supplier_name, r.purchase_order_id, po.reference AS purchase_order_reference,
              r.reference, r.received_at
       FROM inventory_receipts r JOIN inventory_suppliers s ON s.id = r.supplier_id
       LEFT JOIN purchase_orders po ON po.id = r.purchase_order_id
       WHERE r.outlet_id = $1 AND NOT EXISTS (SELECT 1 FROM supplier_invoice_receipts sir WHERE sir.receipt_id = r.id)
       ORDER BY r.received_at DESC LIMIT 200`, [OUTLET_ID]
    )
  ]);
  const receiptsByInvoice = new Map();
  for (const row of receiptResult.rows) {
    if (!receiptsByInvoice.has(row.supplier_invoice_id)) receiptsByInvoice.set(row.supplier_invoice_id, []);
    receiptsByInvoice.get(row.supplier_invoice_id).push({ id: row.id, reference: row.reference, receivedAt: row.received_at, purchaseOrderReference: row.purchase_order_reference });
  }
  const paymentsByInvoice = new Map();
  for (const row of paymentResult.rows) {
    if (!paymentsByInvoice.has(row.supplier_invoice_id)) paymentsByInvoice.set(row.supplier_invoice_id, []);
    paymentsByInvoice.get(row.supplier_invoice_id).push({ id: row.id, amountPaise: Number(row.amount_paise), paymentMethod: row.payment_method, reference: row.reference, paidAt: row.paid_at });
  }
  return {
    invoices: invoiceResult.rows.map((row) => ({
      id: row.id, supplierId: row.supplier_id, supplierName: row.supplier_name, purchaseOrderId: row.purchase_order_id,
      purchaseOrderReference: row.purchase_order_reference, invoiceNumber: row.invoice_number, invoiceDate: row.invoice_date,
      dueDate: row.due_date, totalPaise: Number(row.total_paise), paidPaise: Number(row.paid_paise),
      outstandingPaise: Number(row.total_paise) - Number(row.paid_paise), status: row.status, note: row.note,
      createdAt: row.created_at, receipts: receiptsByInvoice.get(row.id) || [], payments: paymentsByInvoice.get(row.id) || []
    })),
    availableReceipts: availableResult.rows.map((row) => ({ id: row.id, supplierId: row.supplier_id, supplierName: row.supplier_name, purchaseOrderId: row.purchase_order_id, purchaseOrderReference: row.purchase_order_reference, reference: row.reference, receivedAt: row.received_at }))
  };
}
