import { randomUUID } from "node:crypto";
import { HttpError } from "./security.mjs";
import { KITCHEN_STATIONS, booleanValue, optionalText, requiredText, toSafeNumber, writeAudit } from "./common.mjs";

export async function getPublicCatalog(database) {
  const result = await database.query(
    `SELECT c.id AS category_id, c.name_en AS category_name_en, c.name_hi AS category_name_hi,
            i.sku, i.name_en, i.name_hi, i.description, i.dietary_class, i.kitchen_station,
            v.id AS variant_id, v.name_en AS variant_name_en, v.name_hi AS variant_name_hi, v.price_paise
     FROM menu_categories c
     JOIN menu_items i ON i.category_id = c.id
     JOIN menu_variants v ON v.item_sku = i.sku
     WHERE c.published = TRUE AND c.source_verified = TRUE AND i.published = TRUE AND i.source_verified = TRUE AND i.available = TRUE
       AND i.requires_clarification = FALSE AND i.dietary_class <> 'UNKNOWN' AND v.active = TRUE
     ORDER BY c.display_order, i.display_order, v.display_order`
  );
  const categories = new Map();
  for (const row of result.rows) {
    let category = categories.get(row.category_id);
    if (!category) {
      category = {
        id: row.category_id,
        nameEn: row.category_name_en,
        nameHi: row.category_name_hi,
        items: []
      };
      categories.set(row.category_id, category);
    }
    let item = category.items.find((candidate) => candidate.sku === row.sku);
    if (!item) {
      item = {
        sku: row.sku,
        nameEn: row.name_en,
        nameHi: row.name_hi,
        description: row.description,
        dietaryClass: row.dietary_class,
        kitchenStation: row.kitchen_station,
        variants: []
      };
      category.items.push(item);
    }
    item.variants.push({
      id: row.variant_id,
      nameEn: row.variant_name_en,
      nameHi: row.variant_name_hi,
      pricePaise: row.price_paise
    });
  }
  return [...categories.values()];
}

export async function getAdminCatalog(database) {
  const categoriesResult = await database.query(
    `SELECT id, sku, name_en, source_name_en, name_hi, source_verified, display_order, published
     FROM menu_categories ORDER BY display_order, id`
  );
  const itemsResult = await database.query(
    `SELECT i.sku, i.category_id, i.name_en, i.source_name_en, i.name_hi, i.source_verified, i.description,
            i.dietary_class, i.kitchen_station, i.published, i.available, i.requires_clarification,
            i.display_order, c.name_en AS category_name_en, c.name_hi AS category_name_hi
     FROM menu_items i JOIN menu_categories c ON c.id = i.category_id
     ORDER BY c.display_order, i.display_order, i.sku`
  );
  const variantsResult = await database.query(
    `SELECT id, item_sku, name_en, name_hi, price_paise, source_price_paise, active, display_order
     FROM menu_variants ORDER BY item_sku, display_order`
  );
  const variantsBySku = new Map();
  for (const row of variantsResult.rows) {
    if (!variantsBySku.has(row.item_sku)) variantsBySku.set(row.item_sku, []);
    variantsBySku.get(row.item_sku).push({
      id: row.id,
      nameEn: row.name_en,
      nameHi: row.name_hi,
      pricePaise: row.price_paise,
      sourcePricePaise: row.source_price_paise,
      active: row.active
    });
  }
  return {
    categories: categoriesResult.rows.map((row) => ({
      id: row.id,
      sku: row.sku,
      nameEn: row.name_en,
      sourceNameEn: row.source_name_en,
      nameHi: row.name_hi,
      sourceVerified: row.source_verified,
      published: row.published,
      itemCount: itemsResult.rows.filter((item) => item.category_id === row.id).length
    })),
    items: itemsResult.rows.map((row) => ({
      sku: row.sku,
      categoryId: row.category_id,
      categoryNameEn: row.category_name_en,
      categoryNameHi: row.category_name_hi,
      nameEn: row.name_en,
      sourceNameEn: row.source_name_en,
      nameHi: row.name_hi,
      sourceVerified: row.source_verified,
      description: row.description,
      dietaryClass: row.dietary_class,
      kitchenStation: row.kitchen_station,
      published: row.published,
      available: row.available,
      requiresClarification: row.requires_clarification,
      variants: variantsBySku.get(row.sku) || []
    }))
  };
}

export async function updateCategory(database, actor, categoryId, input, requestId) {
  const nameEn = requiredText(input.nameEn, "nameEn", 100);
  const nameHi = optionalText(input.nameHi, "nameHi", 100);
  const published = booleanValue(input.published, "published");
  const sourceVerified = booleanValue(input.sourceVerified, "sourceVerified");
  if (published && !nameHi) throw new HttpError(409, "CATEGORY_NEEDS_HINDI", "Add the verified Hindi category name before publishing.", ["nameHi"]);
  if (published && !sourceVerified) throw new HttpError(409, "CATEGORY_NEEDS_VERIFICATION", "Verify the category text against the original menu before publishing.", ["sourceVerified"]);

  return database.transaction(async (tx) => {
    const result = await tx.query(
      `UPDATE menu_categories SET name_en = $2, name_hi = $3, source_verified = $4, published = $5, updated_at = NOW()
       WHERE id = $1 RETURNING id, sku, name_en, name_hi, source_verified, published`,
      [categoryId, nameEn, nameHi, sourceVerified, published]
    );
    if (!result.rows[0]) throw new HttpError(404, "CATEGORY_NOT_FOUND", "Menu category was not found.");
    await writeAudit(tx, actor.id, "MENU_CATEGORY_UPDATED", "menu_category", categoryId, { published, sourceVerified }, requestId);
    return result.rows[0];
  });
}

export async function updateMenuItem(database, actor, sku, input, requestId) {
  const nameEn = requiredText(input.nameEn, "nameEn", 150);
  const nameHi = optionalText(input.nameHi, "nameHi", 150);
  const description = optionalText(input.description, "description", 600);
  const dietaryClass = String(input.dietaryClass || "UNKNOWN").toUpperCase();
  const allowedDietary = new Set(["VEG", "NON_VEG", "EGG", "UNKNOWN"]);
  if (!allowedDietary.has(dietaryClass)) throw new HttpError(400, "INVALID_DIETARY_CLASS", "Select a supported dietary classification.", ["dietaryClass"]);
  const kitchenStation = optionalText(input.kitchenStation, "kitchenStation", 60);
  if (kitchenStation && !KITCHEN_STATIONS.includes(kitchenStation)) {
    throw new HttpError(400, "INVALID_KITCHEN_STATION", "Select one of the configured kitchen stations.", ["kitchenStation"]);
  }
  const published = booleanValue(input.published, "published");
  const available = booleanValue(input.available, "available");
  const sourceVerified = booleanValue(input.sourceVerified, "sourceVerified");
  const resolveClarification = input.resolveClarification === undefined
    ? false
    : booleanValue(input.resolveClarification, "resolveClarification");

  return database.transaction(async (tx) => {
    const currentResult = await tx.query(
      `SELECT i.sku, i.requires_clarification, c.published AS category_published, c.name_hi AS category_name_hi
       FROM menu_items i JOIN menu_categories c ON c.id = i.category_id WHERE i.sku = $1 FOR UPDATE`,
      [sku]
    );
    const current = currentResult.rows[0];
    if (!current) throw new HttpError(404, "MENU_ITEM_NOT_FOUND", "Menu item was not found.");
    if (published) {
      if (!nameHi) throw new HttpError(409, "ITEM_NEEDS_HINDI", "Add the verified Hindi dish name before publishing.", ["nameHi"]);
      if (!current.category_published || !current.category_name_hi) throw new HttpError(409, "CATEGORY_NOT_PUBLISHED", "Publish the category with its verified Hindi name first.");
      if (dietaryClass === "UNKNOWN") throw new HttpError(409, "DIETARY_CLASS_REQUIRED", "Set the verified dietary classification before publishing.", ["dietaryClass"]);
      if (!kitchenStation) throw new HttpError(409, "KITCHEN_STATION_REQUIRED", "Assign a kitchen station before publishing.", ["kitchenStation"]);
      if (!sourceVerified) throw new HttpError(409, "SOURCE_VERIFICATION_REQUIRED", "Verify the item text and price against the original menu before publishing.", ["sourceVerified"]);
      if (current.requires_clarification && !resolveClarification) throw new HttpError(409, "SOURCE_CLARIFICATION_REQUIRED", "Confirm the original dish name before clearing its clarification flag.", ["resolveClarification"]);
      const activeVariants = await tx.query(
        `SELECT COUNT(*)::INTEGER AS count FROM menu_variants
         WHERE item_sku = $1 AND active = TRUE AND name_en IS NOT NULL AND name_hi IS NOT NULL AND price_paise > 0`,
        [sku]
      );
      if (activeVariants.rows[0].count < 1) throw new HttpError(409, "ACTIVE_VARIANT_REQUIRED", "Add at least one bilingual, named, priced variant before publishing.");
    }
    if (available && !published) throw new HttpError(409, "ITEM_NOT_PUBLISHED", "Publish the item before marking it available.");

    const requiresClarification = current.requires_clarification && !resolveClarification;
    const result = await tx.query(
      `UPDATE menu_items SET name_en = $2, name_hi = $3, description = $4, source_verified = $5,
       dietary_class = $6, kitchen_station = $7, published = $8, available = $9, requires_clarification = $10, updated_at = NOW()
       WHERE sku = $1 RETURNING sku, name_en, name_hi, source_verified, dietary_class, kitchen_station, published, available, requires_clarification`,
      [sku, nameEn, nameHi, description, sourceVerified, dietaryClass, kitchenStation, published, available, requiresClarification]
    );
    await writeAudit(tx, actor.id, "MENU_ITEM_UPDATED", "menu_item", sku, { published, available, sourceVerified, clarificationResolved: resolveClarification }, requestId);
    return result.rows[0];
  });
}

export async function replaceMenuVariants(database, actor, sku, input, requestId) {
  if (!Array.isArray(input.variants) || input.variants.length > 12) {
    throw new HttpError(400, "INVALID_VARIANTS", "Provide between zero and twelve variants.", ["variants"]);
  }
  const variants = input.variants.map((variant, index) => {
    const id = variant.id ? String(variant.id) : randomUUID();
    const nameEn = optionalText(variant.nameEn, `variants.${index}.nameEn`, 80);
    const nameHi = optionalText(variant.nameHi, `variants.${index}.nameHi`, 80);
    const pricePaise = toSafeNumber(variant.pricePaise);
    const active = booleanValue(variant.active, `variants.${index}.active`);
    if (pricePaise <= 0) throw new HttpError(400, "INVALID_VARIANT_PRICE", "Variant prices must be greater than zero.", [`variants.${index}.pricePaise`]);
    if (active && (!nameEn || !nameHi)) throw new HttpError(409, "VARIANT_NAME_REQUIRED", "Add verified English and Hindi variant names before enabling it.", [`variants.${index}.nameEn`, `variants.${index}.nameHi`]);
    return { id, nameEn, nameHi, pricePaise, active, displayOrder: index + 1 };
  });
  if (input.published === true && variants.filter((variant) => variant.active && variant.nameEn && variant.nameHi).length === 0) {
    throw new HttpError(409, "ACTIVE_VARIANT_REQUIRED", "Keep at least one bilingual, named, priced variant active before publishing.");
  }

  return database.transaction(async (tx) => {
    const item = await tx.query("SELECT sku FROM menu_items WHERE sku = $1 FOR UPDATE", [sku]);
    if (!item.rows[0]) throw new HttpError(404, "MENU_ITEM_NOT_FOUND", "Menu item was not found.");
    await tx.query("UPDATE menu_variants SET active = FALSE, updated_at = NOW() WHERE item_sku = $1", [sku]);
    for (const variant of variants) {
      const existing = await tx.query("SELECT id FROM menu_variants WHERE id = $1 AND item_sku = $2", [variant.id, sku]);
      if (existing.rows[0]) {
        await tx.query(
          `UPDATE menu_variants SET name_en = $3, name_hi = $4, price_paise = $5, active = $6,
           display_order = $7, updated_at = NOW() WHERE id = $1 AND item_sku = $2`,
          [variant.id, sku, variant.nameEn, variant.nameHi, variant.pricePaise, variant.active, variant.displayOrder]
        );
      } else {
        await tx.query(
          `INSERT INTO menu_variants(id, item_sku, name_en, name_hi, price_paise, source_price_paise, active, display_order)
           VALUES($1, $2, $3, $4, $5, $5, $6, $7)`,
          [variant.id, sku, variant.nameEn, variant.nameHi, variant.pricePaise, variant.active, variant.displayOrder]
        );
      }
    }
    await writeAudit(tx, actor.id, "MENU_VARIANTS_REPLACED", "menu_item", sku, { variantCount: variants.length }, requestId);
    const saved = await tx.query(
      `SELECT id, name_en, name_hi, price_paise, source_price_paise, active
       FROM menu_variants WHERE item_sku = $1 ORDER BY display_order`,
      [sku]
    );
    return saved.rows;
  });
}

export async function getOutletSettings(database) {
  const result = await database.query(
    `SELECT o.id AS outlet_id, o.name AS outlet_name, o.address, o.phone, o.timezone,
            s.accepting_orders, s.enabled_order_types, s.tax_configured, s.uniform_tax_confirmed,
            s.tax_basis_points, s.tax_inclusive, s.packaging_tax_configured, s.packaging_taxable,
            s.minimum_order_paise, s.packaging_fee_paise, s.delivery_tax_configured, s.delivery_taxable, s.currency
     FROM outlets o JOIN outlet_settings s ON s.outlet_id = o.id WHERE o.id = $1`,
    ["outlet-main"]
  );
  const row = result.rows[0];
  if (!row) throw new HttpError(500, "OUTLET_CONFIGURATION_MISSING", "Outlet configuration is missing.");
  return row;
}

export async function updateOutletSettings(database, actor, input, requestId) {
  const outletName = requiredText(input.outletName, "outletName", 120);
  const address = optionalText(input.address, "address", 300);
  const phone = optionalText(input.phone, "phone", 40);
  const enabledOrderTypes = input.enabledOrderTypes;
  if (!Array.isArray(enabledOrderTypes) || enabledOrderTypes.some((type) => !["PICKUP", "DINE_IN", "DELIVERY"].includes(type))) {
    throw new HttpError(400, "INVALID_ORDER_TYPES", "Choose pickup, dine-in or configured delivery order types.", ["enabledOrderTypes"]);
  }
  if (new Set(enabledOrderTypes).size !== enabledOrderTypes.length) throw new HttpError(400, "INVALID_ORDER_TYPES", "Each order type can be selected once.", ["enabledOrderTypes"]);
  const deliveryEnabled = enabledOrderTypes.includes("DELIVERY");
  if (deliveryEnabled) {
    const zones = await database.query("SELECT COUNT(*)::INTEGER AS count FROM delivery_zones WHERE outlet_id = $1 AND active = TRUE", ["outlet-main"]);
    if (zones.rows[0].count === 0) throw new HttpError(409, "DELIVERY_ZONE_REQUIRED", "Configure at least one active delivery zone before enabling delivery.");
  }
  const deliveryTaxConfigured = deliveryEnabled ? booleanValue(input.confirmDeliveryTaxTreatment, "confirmDeliveryTaxTreatment") : false;
  if (deliveryEnabled && !deliveryTaxConfigured) throw new HttpError(409, "DELIVERY_TAX_CONFIGURATION_REQUIRED", "Confirm the delivery fee tax treatment with the accountant before enabling delivery.");
  const deliveryTaxable = deliveryTaxConfigured ? booleanValue(input.deliveryTaxable, "deliveryTaxable") : false;
  const acceptingOrders = booleanValue(input.acceptingOrders, "acceptingOrders");
  const confirmTaxConfiguration = booleanValue(input.confirmTaxConfiguration, "confirmTaxConfiguration");
  const uniformTax = booleanValue(input.uniformTax, "uniformTax");
  const taxConfigured = confirmTaxConfiguration && uniformTax;
  if (taxConfigured && input.taxBasisPoints == null) throw new HttpError(400, "INVALID_TAX_CONFIGURATION", "Enter the accountant-approved tax rate.", ["taxBasisPoints"]);
  const taxBasisPoints = taxConfigured ? toSafeNumber(input.taxBasisPoints) : null;
  const taxInclusive = taxConfigured ? booleanValue(input.taxInclusive, "taxInclusive") : null;
  if (taxConfigured && (taxBasisPoints < 0 || taxBasisPoints > 10000 || typeof taxInclusive !== "boolean")) {
    throw new HttpError(400, "INVALID_TAX_CONFIGURATION", "Enter an accountant-approved tax rate and confirm whether displayed prices include tax.", ["taxBasisPoints", "taxInclusive"]);
  }
  const minimumOrderPaise = toSafeNumber(input.minimumOrderPaise ?? 0);
  const packagingFeePaise = toSafeNumber(input.packagingFeePaise ?? 0);
  if (minimumOrderPaise < 0 || packagingFeePaise < 0) throw new HttpError(400, "INVALID_ORDER_FEES", "Minimum and packaging amounts cannot be negative.");
  const confirmPackagingTaxTreatment = packagingFeePaise > 0
    ? booleanValue(input.confirmPackagingTaxTreatment, "confirmPackagingTaxTreatment")
    : true;
  const packagingTaxConfigured = packagingFeePaise === 0 || confirmPackagingTaxTreatment;
  const packagingTaxable = packagingFeePaise > 0 && packagingTaxConfigured
    ? booleanValue(input.packagingTaxable, "packagingTaxable")
    : false;
  if (acceptingOrders) {
    if (!taxConfigured) throw new HttpError(409, "TAX_CONFIGURATION_REQUIRED", "Confirm the approved tax treatment before accepting orders.");
    if (!packagingTaxConfigured) throw new HttpError(409, "PACKAGING_TAX_CONFIGURATION_REQUIRED", "Confirm the accountant-approved tax treatment for the packaging fee.");
    if (enabledOrderTypes.length === 0) throw new HttpError(409, "ORDER_TYPE_REQUIRED", "Enable at least one order type before accepting orders.");
    const sellable = await database.query(
      `SELECT COUNT(DISTINCT i.sku)::INTEGER AS count
       FROM menu_items i JOIN menu_categories c ON c.id = i.category_id
       JOIN menu_variants v ON v.item_sku = i.sku
       WHERE c.published = TRUE AND c.source_verified = TRUE AND i.published = TRUE AND i.source_verified = TRUE AND i.available = TRUE
         AND i.requires_clarification = FALSE AND i.dietary_class <> 'UNKNOWN'
         AND v.active = TRUE AND v.name_en IS NOT NULL AND v.name_hi IS NOT NULL`
    );
    if (sellable.rows[0].count === 0) throw new HttpError(409, "SELLABLE_MENU_REQUIRED", "Publish at least one verified menu item before accepting orders.");
  }

  return database.transaction(async (tx) => {
    await tx.query("UPDATE outlets SET name = $2, address = $3, phone = $4, updated_at = NOW() WHERE id = $1", ["outlet-main", outletName, address, phone]);
    const result = await tx.query(
      `UPDATE outlet_settings SET accepting_orders = $2, enabled_order_types = $3,
       tax_configured = $4, uniform_tax_confirmed = $5, tax_basis_points = $6, tax_inclusive = $7,
       packaging_tax_configured = $8, packaging_taxable = $9,
       minimum_order_paise = $10, packaging_fee_paise = $11, delivery_tax_configured = $12,
       delivery_taxable = $13, updated_at = NOW()
       WHERE outlet_id = $1 RETURNING accepting_orders, enabled_order_types, tax_configured, uniform_tax_confirmed,
       tax_basis_points, tax_inclusive, packaging_tax_configured, packaging_taxable,
       minimum_order_paise, packaging_fee_paise, delivery_tax_configured, delivery_taxable, currency`,
      ["outlet-main", acceptingOrders, enabledOrderTypes, taxConfigured, taxConfigured, taxBasisPoints, taxInclusive,
        packagingTaxConfigured, packagingTaxable, minimumOrderPaise, packagingFeePaise, deliveryTaxConfigured, deliveryTaxable]
    );
    await writeAudit(tx, actor.id, "OUTLET_SETTINGS_UPDATED", "outlet", "outlet-main", { acceptingOrders, enabledOrderTypes, taxConfigured }, requestId);
    return { outletName, address, phone, ...result.rows[0] };
  });
}
