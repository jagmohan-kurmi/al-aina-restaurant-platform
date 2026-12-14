CREATE TABLE IF NOT EXISTS purchase_orders (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  supplier_id TEXT NOT NULL REFERENCES inventory_suppliers(id),
  status TEXT NOT NULL CHECK (status IN ('SUBMITTED','PARTIALLY_RECEIVED','RECEIVED','CANCELLED')),
  idempotency_key TEXT NOT NULL,
  reference TEXT,
  note TEXT,
  created_by_user_id TEXT NOT NULL REFERENCES users(id),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS purchase_orders_outlet_status_created_idx
  ON purchase_orders(outlet_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
  id TEXT PRIMARY KEY,
  purchase_order_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id),
  ordered_quantity_milli BIGINT NOT NULL CHECK (ordered_quantity_milli > 0),
  received_quantity_milli BIGINT NOT NULL DEFAULT 0 CHECK (received_quantity_milli >= 0 AND received_quantity_milli <= ordered_quantity_milli),
  expected_line_total_paise BIGINT CHECK (expected_line_total_paise IS NULL OR expected_line_total_paise >= 0),
  UNIQUE(purchase_order_id, inventory_item_id)
);

ALTER TABLE inventory_receipts ADD COLUMN IF NOT EXISTS purchase_order_id TEXT REFERENCES purchase_orders(id);
ALTER TABLE inventory_receipt_lines ADD COLUMN IF NOT EXISTS purchase_order_line_id TEXT REFERENCES purchase_order_lines(id);

CREATE INDEX IF NOT EXISTS inventory_receipts_purchase_order_idx ON inventory_receipts(purchase_order_id, received_at DESC);
CREATE INDEX IF NOT EXISTS inventory_receipt_lines_purchase_order_line_idx ON inventory_receipt_lines(purchase_order_line_id);
