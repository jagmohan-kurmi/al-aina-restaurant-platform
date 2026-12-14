CREATE TABLE IF NOT EXISTS businesses (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outlets (
  id TEXT PRIMARY KEY,
  business_id TEXT NOT NULL REFERENCES businesses(id),
  name TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outlet_settings (
  outlet_id TEXT PRIMARY KEY REFERENCES outlets(id),
  accepting_orders BOOLEAN NOT NULL DEFAULT FALSE,
  enabled_order_types TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  tax_configured BOOLEAN NOT NULL DEFAULT FALSE,
  uniform_tax_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  tax_basis_points INTEGER CHECK (tax_basis_points IS NULL OR tax_basis_points BETWEEN 0 AND 10000),
  tax_inclusive BOOLEAN,
  packaging_tax_configured BOOLEAN NOT NULL DEFAULT FALSE,
  packaging_taxable BOOLEAN NOT NULL DEFAULT FALSE,
  minimum_order_paise INTEGER NOT NULL DEFAULT 0 CHECK (minimum_order_paise >= 0),
  packaging_fee_paise INTEGER NOT NULL DEFAULT 0 CHECK (packaging_fee_paise >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('OWNER','ADMIN','MANAGER','CASHIER','WAITER','KITCHEN','PACKING')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deactivated_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS users_one_active_owner_idx ON users(role) WHERE role = 'OWNER' AND active = TRUE;

CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sessions_user_expiry_idx ON sessions(user_id, expires_at);

CREATE TABLE IF NOT EXISTS menu_categories (
  id TEXT PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  source_name_en TEXT NOT NULL,
  name_hi TEXT,
  source_verified BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 0,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS menu_items (
  sku TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES menu_categories(id),
  name_en TEXT NOT NULL,
  source_name_en TEXT NOT NULL,
  name_hi TEXT,
  description TEXT,
  source_verified BOOLEAN NOT NULL DEFAULT FALSE,
  dietary_class TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (dietary_class IN ('VEG','NON_VEG','EGG','UNKNOWN')),
  kitchen_station TEXT,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  available BOOLEAN NOT NULL DEFAULT FALSE,
  requires_clarification BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS menu_items_category_public_idx ON menu_items(category_id, published, available, display_order);

CREATE TABLE IF NOT EXISTS menu_variants (
  id TEXT PRIMARY KEY,
  item_sku TEXT NOT NULL REFERENCES menu_items(sku) ON DELETE CASCADE,
  name_en TEXT,
  name_hi TEXT,
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  source_price_paise INTEGER NOT NULL CHECK (source_price_paise > 0),
  active BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS menu_variants_item_active_idx ON menu_variants(item_sku, active, display_order);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  display_code TEXT NOT NULL UNIQUE,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  source TEXT NOT NULL CHECK (source IN ('WEB','POS','WAITER','QR','PHONE','WALK_IN')),
  order_type TEXT NOT NULL CHECK (order_type IN ('PICKUP','DINE_IN')),
  status TEXT NOT NULL CHECK (status IN ('PENDING','CONFIRMED','PREPARING','READY','COMPLETED','CANCELLED')),
  payment_status TEXT NOT NULL DEFAULT 'UNPAID' CHECK (payment_status IN ('UNPAID','PAID','REFUNDED')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('PAY_AT_COUNTER','CASH')),
  idempotency_key TEXT,
  tracking_token_hash TEXT UNIQUE,
  customer_name TEXT,
  customer_phone TEXT,
  customer_note TEXT,
  subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise >= 0),
  discount_paise INTEGER NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
  tax_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  packaging_paise INTEGER NOT NULL DEFAULT 0 CHECK (packaging_paise >= 0),
  delivery_paise INTEGER NOT NULL DEFAULT 0 CHECK (delivery_paise >= 0),
  total_paise INTEGER NOT NULL CHECK (total_paise >= 0),
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(source, idempotency_key)
);

CREATE INDEX IF NOT EXISTS orders_outlet_status_created_idx ON orders(outlet_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_sku TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  item_name_en_snapshot TEXT NOT NULL,
  item_name_hi_snapshot TEXT,
  variant_name_en_snapshot TEXT NOT NULL,
  variant_name_hi_snapshot TEXT,
  unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 0),
  tax_paise INTEGER NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
  tax_basis_points_snapshot INTEGER NOT NULL DEFAULT 0 CHECK (tax_basis_points_snapshot BETWEEN 0 AND 10000),
  tax_inclusive_snapshot BOOLEAN NOT NULL DEFAULT FALSE,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 50),
  line_total_paise INTEGER NOT NULL CHECK (line_total_paise >= 0),
  special_instructions TEXT,
  kitchen_station_snapshot TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items(order_id);

CREATE TABLE IF NOT EXISTS order_status_events (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor_user_id TEXT REFERENCES users(id),
  reason TEXT,
  source TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS order_events_order_created_idx ON order_status_events(order_id, created_at);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  method TEXT NOT NULL CHECK (method IN ('CASH')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  received_by TEXT NOT NULL REFERENCES users(id),
  reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kitchen_tickets (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','PREPARING','READY','CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS kitchen_ticket_items (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES kitchen_tickets(id) ON DELETE CASCADE,
  order_item_id TEXT NOT NULL UNIQUE REFERENCES order_items(id) ON DELETE CASCADE,
  station TEXT NOT NULL,
  item_name_en_snapshot TEXT NOT NULL,
  item_name_hi_snapshot TEXT,
  variant_name_en_snapshot TEXT NOT NULL,
  variant_name_hi_snapshot TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  instructions TEXT,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','COOKING','READY','CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS kitchen_items_station_status_idx ON kitchen_ticket_items(station, status, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT REFERENCES users(id),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::JSONB,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs(entity_type, entity_id, created_at DESC);
