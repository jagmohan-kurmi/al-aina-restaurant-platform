CREATE TABLE IF NOT EXISTS delivery_zones (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  name TEXT NOT NULL,
  postal_codes TEXT[] NOT NULL CHECK (CARDINALITY(postal_codes) > 0),
  delivery_fee_paise INTEGER NOT NULL CHECK (delivery_fee_paise >= 0),
  minimum_order_paise INTEGER NOT NULL DEFAULT 0 CHECK (minimum_order_paise >= 0),
  estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes BETWEEN 5 AND 360),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, name)
);

CREATE INDEX IF NOT EXISTS delivery_zones_active_codes_idx ON delivery_zones(outlet_id, active);

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_order_type_check;
ALTER TABLE orders ADD CONSTRAINT orders_order_type_check CHECK (order_type IN ('PICKUP','DINE_IN','DELIVERY'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_zone_id TEXT REFERENCES delivery_zones(id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_address TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_postal_code TEXT;

ALTER TABLE outlet_settings ADD COLUMN IF NOT EXISTS delivery_tax_configured BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE outlet_settings ADD COLUMN IF NOT EXISTS delivery_taxable BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('OWNER','ADMIN','MANAGER','CASHIER','WAITER','KITCHEN','PACKING','DRIVER'));

CREATE TABLE IF NOT EXISTS delivery_jobs (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ASSIGNED','PICKED_UP','DELIVERED','FAILED','CANCELLED')),
  driver_user_id TEXT REFERENCES users(id),
  assigned_by_user_id TEXT REFERENCES users(id),
  assigned_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS delivery_jobs_driver_status_idx ON delivery_jobs(driver_user_id, status, created_at);

CREATE TABLE IF NOT EXISTS delivery_job_events (
  id TEXT PRIMARY KEY,
  delivery_job_id TEXT NOT NULL REFERENCES delivery_jobs(id),
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
