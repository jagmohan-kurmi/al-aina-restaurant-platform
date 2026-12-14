CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  base_unit TEXT NOT NULL CHECK (base_unit IN ('g','ml','each')),
  on_hand_milli BIGINT NOT NULL DEFAULT 0 CHECK (on_hand_milli >= 0),
  reorder_level_milli BIGINT NOT NULL DEFAULT 0 CHECK (reorder_level_milli >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, sku)
);

CREATE INDEX IF NOT EXISTS inventory_items_stock_idx ON inventory_items(outlet_id, active, name);

CREATE TABLE IF NOT EXISTS inventory_suppliers (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, name)
);

CREATE TABLE IF NOT EXISTS inventory_recipes (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  menu_variant_id TEXT NOT NULL REFERENCES menu_variants(id),
  updated_by_user_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, menu_variant_id)
);

CREATE TABLE IF NOT EXISTS inventory_recipe_lines (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES inventory_recipes(id) ON DELETE CASCADE,
  inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id),
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli > 0),
  UNIQUE(recipe_id, inventory_item_id)
);

CREATE TABLE IF NOT EXISTS inventory_receipts (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  supplier_id TEXT REFERENCES inventory_suppliers(id),
  idempotency_key TEXT NOT NULL,
  reference TEXT,
  note TEXT,
  received_by_user_id TEXT NOT NULL REFERENCES users(id),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(outlet_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS inventory_receipt_lines (
  id TEXT PRIMARY KEY,
  receipt_id TEXT NOT NULL REFERENCES inventory_receipts(id) ON DELETE CASCADE,
  inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id),
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli > 0),
  line_total_paise BIGINT CHECK (line_total_paise IS NULL OR line_total_paise >= 0)
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id TEXT PRIMARY KEY,
  outlet_id TEXT NOT NULL REFERENCES outlets(id),
  inventory_item_id TEXT NOT NULL REFERENCES inventory_items(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('OPENING','RECEIPT','COOKING','WASTAGE','ADJUSTMENT')),
  quantity_milli BIGINT NOT NULL CHECK (quantity_milli <> 0),
  reference_type TEXT,
  reference_id TEXT,
  reason TEXT,
  idempotency_key TEXT,
  actor_user_id TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS inventory_movements_item_created_idx ON inventory_movements(inventory_item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS inventory_movements_reference_idx ON inventory_movements(reference_type, reference_id);
CREATE UNIQUE INDEX IF NOT EXISTS inventory_movement_action_once_idx
  ON inventory_movements(outlet_id, idempotency_key, inventory_item_id, movement_type)
  WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS inventory_cooking_once_per_item_idx
  ON inventory_movements(inventory_item_id, reference_type, reference_id)
  WHERE movement_type = 'COOKING' AND reference_type = 'KITCHEN_ITEM';
