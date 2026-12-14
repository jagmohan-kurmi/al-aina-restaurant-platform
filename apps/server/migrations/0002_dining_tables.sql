CREATE TABLE IF NOT EXISTS dining_areas (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  name TEXT NOT NULL,
  display_order INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, name)
);

CREATE TABLE IF NOT EXISTS dining_tables (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  area_id TEXT REFERENCES dining_areas(id),
  table_code TEXT NOT NULL,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 50),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, table_code)
);

CREATE INDEX IF NOT EXISTS dining_tables_area_active_idx ON dining_tables(outlet_id, area_id, active, table_code);

CREATE TABLE IF NOT EXISTS dining_sessions (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  table_id TEXT NOT NULL REFERENCES dining_tables(id),
  assigned_waiter_user_id TEXT REFERENCES users(id),
  guest_count INTEGER NOT NULL CHECK (guest_count BETWEEN 1 AND 50),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  opened_by_user_id TEXT NOT NULL REFERENCES users(id),
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_by_user_id TEXT REFERENCES users(id),
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS dining_one_open_session_per_table_idx
  ON dining_sessions(table_id) WHERE status = 'OPEN';
CREATE INDEX IF NOT EXISTS dining_sessions_waiter_open_idx
  ON dining_sessions(assigned_waiter_user_id, status, opened_at DESC);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS dining_table_id TEXT REFERENCES dining_tables(id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dining_session_id TEXT REFERENCES dining_sessions(id);

CREATE INDEX IF NOT EXISTS orders_dining_session_idx ON orders(dining_session_id, created_at DESC);
