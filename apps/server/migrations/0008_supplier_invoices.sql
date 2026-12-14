CREATE TABLE IF NOT EXISTS supplier_invoices (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  supplier_id TEXT NOT NULL REFERENCES inventory_suppliers(id),
  purchase_order_id TEXT REFERENCES purchase_orders(id),
  invoice_number TEXT NOT NULL,
  invoice_date DATE NOT NULL,
  due_date DATE,
  total_paise BIGINT NOT NULL CHECK (total_paise > 0),
  paid_paise BIGINT NOT NULL DEFAULT 0 CHECK (paid_paise >= 0 AND paid_paise <= total_paise),
  status TEXT NOT NULL CHECK (status IN ('UNPAID','PARTIALLY_PAID','PAID')),
  note TEXT,
  idempotency_key TEXT NOT NULL,
  recorded_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, idempotency_key),
  UNIQUE(outlet_id, supplier_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS supplier_invoices_outlet_status_date_idx
  ON supplier_invoices(outlet_id, status, invoice_date DESC);

CREATE TABLE IF NOT EXISTS supplier_invoice_receipts (
  id TEXT PRIMARY KEY,
  supplier_invoice_id TEXT NOT NULL REFERENCES supplier_invoices(id) ON DELETE CASCADE,
  receipt_id TEXT NOT NULL UNIQUE REFERENCES inventory_receipts(id),
  matched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(supplier_invoice_id, receipt_id)
);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  supplier_id TEXT NOT NULL REFERENCES inventory_suppliers(id),
  supplier_invoice_id TEXT NOT NULL REFERENCES supplier_invoices(id),
  idempotency_key TEXT NOT NULL,
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH','UPI','CARD','BANK_TRANSFER','CHEQUE')),
  reference TEXT,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recorded_by_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS supplier_payments_invoice_created_idx
  ON supplier_payments(supplier_invoice_id, created_at DESC);
