CREATE TABLE IF NOT EXISTS order_receipt_print_requests (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  paper_width_mm INTEGER NOT NULL CHECK (paper_width_mm IN (58, 80)),
  copy_number INTEGER NOT NULL CHECK (copy_number > 0),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, order_id, copy_number)
);

CREATE INDEX IF NOT EXISTS order_receipt_print_requests_order_idx
  ON order_receipt_print_requests(outlet_id, order_id, requested_at DESC);
