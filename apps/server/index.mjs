import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createDatabase, seedReferenceMenu } from "./database.mjs";
import { createApiServer } from "./api.mjs";

try {
  process.loadEnvFile(fileURLToPath(new URL("../../.env", import.meta.url)));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 4173);
const secureCookies = process.env.COOKIE_SECURE === "true";
const demoContentMode = process.env.DEMO_CONTENT_MODE !== "false";
const publicBind = !["127.0.0.1", "::1", "localhost"].includes(host);

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be between 1 and 65535.");
if (publicBind && !secureCookies) throw new Error("Set COOKIE_SECURE=true when binding beyond localhost; terminate HTTPS at a trusted reverse proxy.");

const database = await createDatabase();
if (process.env.NODE_ENV === "production" && database.mode.startsWith("embedded")) {
  await database.close();
  throw new Error("Production mode requires DATABASE_URL pointing to PostgreSQL; embedded PGlite is reserved for development and UAT.");
}
const seedSummary = await seedReferenceMenu(database);
const handler = createApiServer({ database, secureCookies, demoContentMode });
const server = createServer((request, response) => { void handler(request, response); });

server.listen(port, host, () => {
  console.log(`Al Aina local system listening at http://${host}:${port}`);
  console.log(`Database mode: ${database.mode}; seeded ${seedSummary.itemCount} unpublished reference menu entries.`);
  console.log(`Public demo mode: ${demoContentMode ? "enabled (orders and reservation requests blocked)" : "disabled"}.`);
  console.log("Create the first owner account through /ops before configuring and publishing any menu item.");
  if (database.mode.startsWith("embedded")) {
    console.log("Local embedded PostgreSQL is for development/UAT. Set DATABASE_URL to a managed PostgreSQL server for multi-terminal production.");
  }
});

async function shutdown(signal) {
  console.log(`Received ${signal}; closing service.`);
  server.close(async () => {
    await database.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGINT", () => { void shutdown("SIGINT"); });
process.on("SIGTERM", () => { void shutdown("SIGTERM"); });
