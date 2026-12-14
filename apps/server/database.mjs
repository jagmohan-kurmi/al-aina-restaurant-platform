import { mkdir, readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";

const serverDirectory = resolve(fileURLToPath(new URL(".", import.meta.url)));
const projectDirectory = resolve(serverDirectory, "../..");
const migrationsDirectory = resolve(serverDirectory, "migrations");

function makeSerialRunner() {
  let tail = Promise.resolve();
  return async (work) => {
    const previous = tail;
    let release;
    tail = new Promise((resolvePromise) => { release = resolvePromise; });
    await previous;
    try {
      return await work();
    } finally {
      release();
    }
  };
}

export async function createDatabase(options = {}) {
  let engine;
  let mode;
  const serial = makeSerialRunner();

  if (options.databaseUrl || process.env.DATABASE_URL) {
    const connectionString = options.databaseUrl || process.env.DATABASE_URL;
    const pool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_SIZE || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      ssl: process.env.PG_SSL === "true" ? { rejectUnauthorized: true } : undefined
    });
    engine = pool;
    mode = "postgresql";
  } else {
    const dataDirectory = options.dataDirectory || process.env.PGLITE_DATA_DIR || resolve(projectDirectory, "var", "pglite");
    if (!options.memory) await mkdir(dataDirectory, { recursive: true });
    engine = options.memory ? new PGlite() : new PGlite(dataDirectory);
    await engine.waitReady;
    mode = options.memory ? "embedded-postgresql-memory" : "embedded-postgresql-local";
  }

  const rawQuery = (sql, params = []) => engine.query(sql, params);
  const rawExec = (sql) => mode.startsWith("embedded") ? engine.exec(sql) : engine.query(sql);
  const query = mode.startsWith("embedded")
    ? (sql, params = []) => serial(() => rawQuery(sql, params))
    : rawQuery;
  const exec = mode.startsWith("embedded")
    ? (sql) => serial(() => rawExec(sql))
    : rawExec;

  async function transaction(work) {
    if (mode.startsWith("embedded")) {
      return serial(async () => {
        await rawQuery("BEGIN");
        try {
          const result = await work({ query: rawQuery, exec: rawExec });
          await rawQuery("COMMIT");
          return result;
        } catch (error) {
          await rawQuery("ROLLBACK").catch(() => {});
          throw error;
        }
      });
    }

    const client = await engine.connect();
    try {
      await client.query("BEGIN");
      const result = await work({
        query: (sql, params = []) => client.query(sql, params),
        exec: (sql) => client.query(sql)
      });
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  await exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  const migrationFiles = (await readdir(migrationsDirectory))
    .filter((name) => /^\d{4}_[a-z0-9_-]+\.sql$/i.test(name))
    .sort();
  for (const name of migrationFiles) {
    const version = Number(name.slice(0, 4));
    const existing = await query("SELECT version FROM schema_migrations WHERE version = $1", [version]);
    if (existing.rows.length > 0) continue;
    const sql = await readFile(resolve(migrationsDirectory, name), "utf8");
    await transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("INSERT INTO schema_migrations(version) VALUES($1)", [version]);
    });
  }

  return {
    mode,
    query,
    exec,
    transaction,
    async close() {
      if (mode.startsWith("embedded")) await engine.close();
      else await engine.end();
    }
  };

}

export async function seedReferenceMenu(database) {
  const referencePath = resolve(projectDirectory, "data", "menu-reference.json");
  const reference = JSON.parse(await readFile(referencePath, "utf8"));

  await database.transaction(async (tx) => {
    await tx.query(
      `INSERT INTO businesses(id, name) VALUES($1, $2)
       ON CONFLICT(id) DO NOTHING`,
      ["al-aina", "Al Aina Restaurant & Fastfood"]
    );
    await tx.query(
      `INSERT INTO outlets(id, business_id, name, timezone) VALUES($1, $2, $3, $4)
       ON CONFLICT(id) DO NOTHING`,
      ["outlet-main", "al-aina", "Al Aina Restaurant & Fastfood", "Asia/Kolkata"]
    );
    await tx.query(
      `INSERT INTO outlet_settings(outlet_id) VALUES($1)
       ON CONFLICT(outlet_id) DO NOTHING`,
      ["outlet-main"]
    );

    for (let categoryIndex = 0; categoryIndex < reference.categories.length; categoryIndex += 1) {
      const category = reference.categories[categoryIndex];
      await tx.query(
        `INSERT INTO menu_categories(id, sku, name_en, source_name_en, name_hi, source_verified, display_order, published)
         VALUES($1, $2, $3, $3, $4, FALSE, $5, FALSE) ON CONFLICT(id) DO NOTHING`,
        [category.id, category.sku, category.englishName, category.hindiName, categoryIndex + 1]
      );

      for (let itemIndex = 0; itemIndex < category.items.length; itemIndex += 1) {
        const item = category.items[itemIndex];
        const itemResult = await tx.query(
          `INSERT INTO menu_items(sku, category_id, name_en, source_name_en, name_hi, source_verified, dietary_class, published, available, requires_clarification, display_order)
           VALUES($1, $2, $3, $3, $4, FALSE, 'UNKNOWN', FALSE, FALSE, $5, $6)
           ON CONFLICT(sku) DO NOTHING RETURNING sku`,
          [item.sku, category.id, item.englishName, item.hindiName, item.requiresClarification, itemIndex + 1]
        );
        if (itemResult.rows.length === 0) continue;

        for (let priceIndex = 0; priceIndex < item.listedPricesINR.length; priceIndex += 1) {
          const variantId = `${item.sku}-V${priceIndex + 1}`;
          await tx.query(
            `INSERT INTO menu_variants(id, item_sku, name_en, name_hi, price_paise, source_price_paise, active, display_order)
             VALUES($1, $2, NULL, NULL, $3, $3, FALSE, $4) ON CONFLICT(id) DO NOTHING`,
            [variantId, item.sku, item.listedPricesINR[priceIndex] * 100, priceIndex + 1]
          );
        }
      }
    }
  });
  return { categoryCount: reference.categories.length, itemCount: reference.summary.itemCount };
}
