CREATE TABLE IF NOT EXISTS cash_shifts (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('OPEN','CLOSED')),
  opening_cash_paise BIGINT NOT NULL CHECK (opening_cash_paise >= 0),
  expected_cash_paise BIGINT,
  counted_cash_paise BIGINT CHECK (counted_cash_paise IS NULL OR counted_cash_paise >= 0),
  variance_paise BIGINT,
  close_note TEXT,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((status = 'OPEN' AND closed_at IS NULL AND counted_cash_paise IS NULL) OR (status = 'CLOSED' AND closed_at IS NOT NULL AND counted_cash_paise IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS cash_shifts_one_open_per_user_idx ON cash_shifts(outlet_id, user_id) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS cash_shifts_outlet_opened_idx ON cash_shifts(outlet_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS cash_shift_movements (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  cash_shift_id TEXT NOT NULL REFERENCES cash_shifts(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('OPENING','CASH_PAYMENT','PAID_IN','PAID_OUT')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise <> 0),
  reference_type TEXT,
  reference_id TEXT,
  note TEXT,
  idempotency_key TEXT,
  actor_user_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS cash_shift_movement_action_once_idx
  ON cash_shift_movements(outlet_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS cash_shift_movements_shift_created_idx ON cash_shift_movements(cash_shift_id, created_at, id);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS cash_shift_id TEXT REFERENCES cash_shifts(id);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS cash_shift_id TEXT REFERENCES cash_shifts(id);

CREATE INDEX IF NOT EXISTS orders_cash_shift_idx ON orders(cash_shift_id) WHERE cash_shift_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payments_cash_shift_idx ON payments(cash_shift_id, created_at DESC) WHERE cash_shift_id IS NOT NULL;
