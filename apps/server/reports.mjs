import { HttpError } from "./security.mjs";
import { csvDocument } from "./csv.mjs";

const OUTLET_ID = "outlet-main";

function validateRange(input) {
  const from = String(input.from || "");
  const to = String(input.to || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    throw new HttpError(400, "INVALID_REPORT_DATES", "Enter a start and end date in YYYY-MM-DD format.", ["from", "to"]);
  }
  const fromDate = new Date(`${from}T00:00:00Z`);
  const toDate = new Date(`${to}T00:00:00Z`);
  if (!Number.isFinite(fromDate.getTime()) || !Number.isFinite(toDate.getTime())
    || fromDate.toISOString().slice(0, 10) !== from || toDate.toISOString().slice(0, 10) !== to) {
    throw new HttpError(400, "INVALID_REPORT_DATES", "Enter valid calendar dates.", ["from", "to"]);
  }
  const span = (toDate.getTime() - fromDate.getTime()) / 86_400_000;
  if (span < 0 || span > 365) throw new HttpError(400, "INVALID_REPORT_RANGE", "The report period must be between one day and one year.", ["from", "to"]);
  return { from, to };
}

function rangeCondition(alias = "") {
  const createdAt = alias ? `${alias}.created_at` : "created_at";
  return `${createdAt} >= (($1::DATE)::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
    AND ${createdAt} < (((($2::DATE) + INTERVAL '1 day')::TIMESTAMP) AT TIME ZONE 'Asia/Kolkata')`;
}

export async function getSalesReport(database, input) {
  const { from, to } = validateRange(input);
    const [summary, daily, orderTypes, channels, topItems, expenses, collections, refunds, refundRows] = await Promise.all([
    database.query(
      `SELECT COUNT(*) FILTER (WHERE status = 'PENDING')::INTEGER AS pending_orders,
              COUNT(*) FILTER (WHERE status = 'CANCELLED')::INTEGER AS cancelled_orders,
              COUNT(*) FILTER (WHERE status = 'COMPLETED' AND payment_status IN ('PAID','REFUNDED'))::INTEGER AS completed_paid_orders
       FROM orders WHERE outlet_id = $3 AND ${rangeCondition()}`,
      [from, to, OUTLET_ID]
    ),
    database.query(
      `SELECT TO_CHAR(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS business_date,
              COUNT(*)::INTEGER AS orders,
              COUNT(*) FILTER (WHERE status = 'CANCELLED')::INTEGER AS cancelled_orders
       FROM orders WHERE outlet_id = $3 AND ${rangeCondition()}
       GROUP BY 1 ORDER BY 1`,
      [from, to, OUTLET_ID]
    ),
    database.query(
      `SELECT o.order_type, COUNT(DISTINCT o.id)::INTEGER AS paid_orders,
              COALESCE(SUM(p.amount_paise),0)::BIGINT AS collected_paise
       FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE o.outlet_id = $3 AND ${rangeCondition("p")}
       GROUP BY o.order_type ORDER BY o.order_type`,
      [from, to, OUTLET_ID]
    ),
    database.query(
      `SELECT o.source, COUNT(DISTINCT o.id)::INTEGER AS paid_orders,
              COALESCE(SUM(p.amount_paise),0)::BIGINT AS collected_paise
       FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE o.outlet_id = $3 AND ${rangeCondition("p")}
       GROUP BY o.source ORDER BY o.source`,
      [from, to, OUTLET_ID]
    ),
    database.query(
      `SELECT oi.item_sku, oi.item_name_en_snapshot AS name,
              SUM(oi.quantity)::INTEGER AS quantity,
              SUM(oi.line_total_paise)::BIGINT AS item_sales_paise
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.outlet_id = $3 AND o.payment_status IN ('PAID','REFUNDED') AND o.status <> 'CANCELLED'
         AND o.created_at >= (($1::DATE)::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
         AND o.created_at < (((($2::DATE) + INTERVAL '1 day')::TIMESTAMP) AT TIME ZONE 'Asia/Kolkata')
       GROUP BY oi.item_sku, oi.item_name_en_snapshot
       ORDER BY quantity DESC, item_sales_paise DESC, name LIMIT 20`,
      [from, to, OUTLET_ID]
    ),
    database.query(
      `SELECT COALESCE(SUM(amount_paise),0)::BIGINT AS expense_paise
       FROM expenses WHERE outlet_id = $1 AND occurred_on BETWEEN $2::DATE AND $3::DATE`,
      [OUTLET_ID, from, to]
    ),
    database.query(
      `SELECT COALESCE(SUM(p.amount_paise),0)::BIGINT AS collected_paise,
              COUNT(*)::INTEGER AS payment_count
       FROM payments p JOIN orders o ON o.id = p.order_id
       WHERE o.outlet_id = $3 AND ${rangeCondition("p")}`,
      [from, to, OUTLET_ID]
    ),
    database.query(
      `SELECT COALESCE(SUM(r.amount_paise),0)::BIGINT AS refunded_paise,
              COUNT(*)::INTEGER AS refund_count
       FROM order_refunds r WHERE r.outlet_id = $3 AND ${rangeCondition("r")}`,
      [from, to, OUTLET_ID]
    ),
    database.query(
      `SELECT r.id, r.amount_paise, r.reason, r.reference, r.created_at,
              o.display_code, u.display_name AS recorded_by
       FROM order_refunds r JOIN orders o ON o.id = r.order_id
       JOIN users u ON u.id = r.actor_user_id
       WHERE r.outlet_id = $3 AND ${rangeCondition("r")}
       ORDER BY r.created_at DESC, r.id DESC LIMIT 200`,
      [from, to, OUTLET_ID]
    )
  ]);
  const collectedPaise = Number(collections.rows[0].collected_paise);
  const refundedPaise = Number(refunds.rows[0].refunded_paise);
  const netCollectedPaise = collectedPaise - refundedPaise;
  return {
    currency: "INR",
    businessTimezone: "Asia/Kolkata",
    from,
    to,
    summary: {
      pendingOrders: summary.rows[0].pending_orders,
      cancelledOrders: summary.rows[0].cancelled_orders,
      completedPaidOrders: summary.rows[0].completed_paid_orders,
      collectedPaise,
      refundedPaise,
      netCollectedPaise,
      expensePaise: Number(expenses.rows[0].expense_paise),
      collectionsLessExpensesPaise: netCollectedPaise - Number(expenses.rows[0].expense_paise),
      paymentCount: collections.rows[0].payment_count,
      refundCount: refunds.rows[0].refund_count
    },
    daily: daily.rows.map((row) => ({ date: row.business_date, orders: row.orders, cancelledOrders: row.cancelled_orders })),
    orderTypes: orderTypes.rows.map((row) => ({ orderType: row.order_type, paidOrders: row.paid_orders, collectedPaise: Number(row.collected_paise) })),
    channels: channels.rows.map((row) => ({ source: row.source, paidOrders: row.paid_orders, collectedPaise: Number(row.collected_paise) })),
    refunds: refundRows.rows.map((row) => ({
      id: row.id, displayCode: row.display_code, amountPaise: Number(row.amount_paise),
      reason: row.reason, reference: row.reference, recordedBy: row.recorded_by, createdAt: row.created_at
    })),
    topItems: topItems.rows.map((row) => ({ sku: row.item_sku, name: row.name, quantity: row.quantity, salesPaise: Number(row.item_sales_paise) }))
  };
}

export async function getSalesReportCsv(database, input) {
  const report = await getSalesReport(database, input);
  const rows = [
    ["Period", report.from, "From", "", ""],
    ["Period", report.to, "To", "", ""],
    ["Summary", "", "Pending orders", report.summary.pendingOrders, ""],
    ["Summary", "", "Cancelled orders", report.summary.cancelledOrders, ""],
    ["Summary", "", "Completed orders with captured payment", report.summary.completedPaidOrders, ""],
    ["Summary", "", "Payment records", report.summary.paymentCount, ""],
    ["Summary", "", "Gross recorded collections", "", (report.summary.collectedPaise / 100).toFixed(2)],
    ["Summary", "", "Cash refunds recorded", report.summary.refundCount, (report.summary.refundedPaise / 100).toFixed(2)],
    ["Summary", "", "Net collections after refunds", "", (report.summary.netCollectedPaise / 100).toFixed(2)],
    ["Summary", "", "Recorded expenses", "", (report.summary.expensePaise / 100).toFixed(2)],
    ["Summary", "", "Net collections less recorded expenses", "", (report.summary.collectionsLessExpensesPaise / 100).toFixed(2)],
    ...report.daily.map((row) => ["Daily", row.date, "Orders", row.orders, ""]),
    ...report.daily.map((row) => ["Daily", row.date, "Cancelled orders", row.cancelledOrders, ""]),
    ...report.orderTypes.map((row) => ["Order type", "", { text: row.orderType }, row.paidOrders, (row.collectedPaise / 100).toFixed(2)]),
    ...report.channels.map((row) => ["Channel", "", { text: row.source }, row.paidOrders, (row.collectedPaise / 100).toFixed(2)]),
    ...report.topItems.map((row) => ["Top item", "", { text: `${row.sku} — ${row.name}` }, row.quantity, (row.salesPaise / 100).toFixed(2)])
  ];
  return csvDocument(["Section", "Date", "Label", "Count", "Amount (INR)"], rows);
}

export async function getRefundReportCsv(database, input) {
  const { from, to } = validateRange(input);
  const result = await database.query(
    `SELECT r.id, o.display_code, r.created_at, r.amount_paise, r.method,
            r.reason, r.reference, r.cash_shift_id, u.display_name AS recorded_by
     FROM order_refunds r JOIN orders o ON o.id = r.order_id
     JOIN users u ON u.id = r.actor_user_id
     WHERE r.outlet_id = $3 AND ${rangeCondition("r")}
     ORDER BY r.created_at, r.id LIMIT 10001`,
    [from, to, OUTLET_ID]
  );
  if (result.rows.length > 10_000) {
    throw new HttpError(413, "REFUND_EXPORT_TOO_LARGE", "This refund export exceeds 10,000 rows. Choose a shorter date range.");
  }
  const rows = result.rows.map((row) => [
    row.id, row.display_code, row.created_at, row.method, (Number(row.amount_paise) / 100).toFixed(2),
    { text: row.reason }, { text: row.reference || "" }, { text: row.recorded_by }, row.cash_shift_id
  ]);
  return csvDocument(
    ["Refund ID", "Order code", "Refunded at", "Method", "Amount (INR)", "Reason", "Reference", "Recorded by", "Cash shift ID"],
    rows
  );
}
