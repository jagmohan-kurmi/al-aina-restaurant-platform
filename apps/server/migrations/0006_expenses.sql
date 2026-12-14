CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('CASH','UPI','CARD','BANK_TRANSFER')),
  reference TEXT,
  occurred_on DATE NOT NULL,
  recorded_by_user_id TEXT NOT NULL REFERENCES users(id),
  idempotency_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS expenses_outlet_date_idx ON expenses(outlet_id, occurred_on DESC, created_at DESC);
