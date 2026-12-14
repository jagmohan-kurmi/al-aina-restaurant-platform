CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  reservation_code TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  guest_name TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  guest_count INTEGER NOT NULL CHECK (guest_count BETWEEN 1 AND 50),
  requested_at TIMESTAMPTZ NOT NULL,
  guest_note TEXT,
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','CONFIRMED','DECLINED','SEATED','COMPLETED','CANCELLED')),
  assigned_table_id TEXT REFERENCES dining_tables(id),
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 15 AND 360),
  dining_session_id TEXT REFERENCES dining_sessions(id),
  decline_reason TEXT,
  confirmed_by_user_id TEXT REFERENCES users(id),
  confirmed_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, reservation_code),
  UNIQUE(outlet_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS reservations_outlet_status_time_idx ON reservations(outlet_id, status, requested_at);
CREATE INDEX IF NOT EXISTS reservations_table_time_idx ON reservations(assigned_table_id, requested_at, duration_minutes)
  WHERE status IN ('CONFIRMED','SEATED');
