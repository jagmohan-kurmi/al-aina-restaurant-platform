CREATE TABLE IF NOT EXISTS order_refunds (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  cash_shift_id TEXT NOT NULL REFERENCES cash_shifts(id),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  method TEXT NOT NULL DEFAULT 'CASH' CHECK (method = 'CASH'),
  reason TEXT NOT NULL,
  reference TEXT,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS order_refunds_order_created_idx ON order_refunds(order_id, created_at DESC);
CREATE INDEX IF NOT EXISTS order_refunds_outlet_created_idx ON order_refunds(outlet_id, created_at DESC);

ALTER TABLE cash_shift_movements DROP CONSTRAINT IF EXISTS cash_shift_movements_movement_type_check;
ALTER TABLE cash_shift_movements ADD CONSTRAINT cash_shift_movements_movement_type_check
  CHECK (movement_type IN ('OPENING','CASH_PAYMENT','CASH_REFUND','PAID_IN','PAID_OUT'));
