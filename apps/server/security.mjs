import { createHash, randomBytes, scrypt, timingSafeEqual, randomUUID } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export class HttpError extends Error {
  constructor(status, code, message, fields = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function newToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

export function validateUsername(value) {
  const username = String(value || "").trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,39}$/.test(username)) {
    throw new HttpError(400, "INVALID_USERNAME", "Use 3–40 lowercase letters, numbers, dots, underscores or hyphens.", ["username"]);
  }
  return username;
}

export function validatePassword(value) {
  if (typeof value !== "string" || value.length < 12 || value.length > 128 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new HttpError(400, "INVALID_PASSWORD", "Password must be 12–128 characters and contain no control characters.", ["password"]);
  }
  return value;
}

export async function hashPassword(password) {
  validatePassword(password);
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return { salt: salt.toString("base64url"), hash: Buffer.from(hash).toString("base64url") };
}

export async function verifyPassword(password, salt, expectedHash) {
  if (typeof password !== "string" || password.length > 128) return false;
  const saltBuffer = Buffer.from(salt, "base64url");
  const expected = Buffer.from(expectedHash, "base64url");
  if (saltBuffer.length !== 16 || expected.length !== 64) return false;
  const actual = Buffer.from(await scryptAsync(password, saltBuffer, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }));
  return timingSafeEqual(actual, expected);
}

function publicUser(row) {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
}

export async function setupStatus(database) {
  const result = await database.query("SELECT COUNT(*)::INTEGER AS count FROM users WHERE role = 'OWNER' AND active = TRUE");
  return { needsOwnerSetup: result.rows[0].count === 0 };
}

export async function createOwner(database, input) {
  const status = await setupStatus(database);
  if (!status.needsOwnerSetup) throw new HttpError(409, "OWNER_ALREADY_CONFIGURED", "Owner setup has already been completed.");

  const username = validateUsername(input.username);
  const displayName = String(input.displayName || "").trim();
  if (displayName.length < 2 || displayName.length > 80) {
    throw new HttpError(400, "INVALID_DISPLAY_NAME", "Enter a display name between 2 and 80 characters.", ["displayName"]);
  }
  const credentials = await hashPassword(input.password);
  const id = randomUUID();

  try {
    const result = await database.query(
      `INSERT INTO users(id, username, display_name, password_salt, password_hash, role)
       VALUES($1, $2, $3, $4, $5, 'OWNER') RETURNING id, username, display_name, role`,
      [id, username, displayName, credentials.salt, credentials.hash]
    );
    return publicUser(result.rows[0]);
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "OWNER_SETUP_CONFLICT", "Owner setup was completed in another request.");
    throw error;
  }
}

export async function createStaffUser(database, input) {
  const username = validateUsername(input.username);
  const displayName = String(input.displayName || "").trim();
  const role = String(input.role || "").toUpperCase();
  const allowed = new Set(["ADMIN", "MANAGER", "CASHIER", "WAITER", "KITCHEN", "PACKING", "DRIVER"]);
  if (!allowed.has(role)) throw new HttpError(400, "INVALID_ROLE", "Choose a supported staff role.", ["role"]);
  if (displayName.length < 2 || displayName.length > 80) {
    throw new HttpError(400, "INVALID_DISPLAY_NAME", "Enter a display name between 2 and 80 characters.", ["displayName"]);
  }
  const credentials = await hashPassword(input.password);
  try {
    const result = await database.query(
      `INSERT INTO users(id, username, display_name, password_salt, password_hash, role)
       VALUES($1, $2, $3, $4, $5, $6) RETURNING id, username, display_name, role`,
      [randomUUID(), username, displayName, credentials.salt, credentials.hash, role]
    );
    return publicUser(result.rows[0]);
  } catch (error) {
    if (error.code === "23505") throw new HttpError(409, "USERNAME_IN_USE", "That username is already in use.", ["username"]);
    throw error;
  }
}

export async function login(database, input) {
  const username = String(input.username || "").trim().toLowerCase();
  const userResult = await database.query(
    `SELECT id, username, display_name, password_salt, password_hash, role
     FROM users WHERE username = $1 AND active = TRUE`,
    [username]
  );
  const user = userResult.rows[0];
  if (!user || !(await verifyPassword(input.password, user.password_salt, user.password_hash))) {
    throw new HttpError(401, "INVALID_CREDENTIALS", "Username or password was not accepted.");
  }

  const sessionToken = newToken(32);
  const csrfToken = newToken(24);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await database.query(
    `INSERT INTO sessions(id_hash, user_id, csrf_hash, expires_at)
     VALUES($1, $2, $3, $4)`,
    [sha256(sessionToken), user.id, sha256(csrfToken), expiresAt]
  );
  return { user: publicUser(user), sessionToken, csrfToken, expiresAt };
}

export async function findSession(database, sessionToken) {
  if (!sessionToken || sessionToken.length > 100) return null;
  const result = await database.query(
    `SELECT s.id_hash, s.csrf_hash, s.expires_at, u.id, u.username, u.display_name, u.role
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id_hash = $1 AND s.expires_at > NOW() AND u.active = TRUE`,
    [sha256(sessionToken)]
  );
  if (!result.rows[0]) return null;
  const row = result.rows[0];
  return {
    idHash: row.id_hash,
    csrfHash: row.csrf_hash,
    expiresAt: row.expires_at,
    user: publicUser(row)
  };
}

export function verifyCsrf(session, token) {
  if (!session || typeof token !== "string" || token.length > 100) return false;
  const actual = Buffer.from(sha256(token), "hex");
  const expected = Buffer.from(session.csrfHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function destroySession(database, session) {
  if (session) await database.query("DELETE FROM sessions WHERE id_hash = $1", [session.idHash]);
}

export function sessionCookie(token, secure = false) {
  const flags = ["Path=/", "HttpOnly", "SameSite=Strict", "Max-Age=28800"];
  if (secure) flags.push("Secure");
  return `alaina.sid=${token}; ${flags.join("; ")}`;
}

export function clearSessionCookie(secure = false) {
  return `alaina.sid=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}

export function readSessionCookie(header = "") {
  const pair = header.split(";").map((part) => part.trim()).find((part) => part.startsWith("alaina.sid="));
  return pair ? pair.slice("alaina.sid=".length) : null;
}

export const permissions = Object.freeze({
  menuRead: new Set(["OWNER", "ADMIN"]),
  menuWrite: new Set(["OWNER", "ADMIN"]),
  contentRead: new Set(["OWNER", "ADMIN", "MANAGER"]),
  contentWrite: new Set(["OWNER", "ADMIN", "MANAGER"]),
  contentPublish: new Set(["OWNER", "ADMIN"]),
  settingsWrite: new Set(["OWNER", "ADMIN"]),
  staffManage: new Set(["OWNER"]),
  ordersRead: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER", "WAITER"]),
  ordersManage: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER", "WAITER"]),
  posCreate: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER"]),
  dashboardRead: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER"]),
  reportsRead: new Set(["OWNER", "ADMIN", "MANAGER"]),
  feedbackRead: new Set(["OWNER", "ADMIN", "MANAGER"]),
  refundManage: new Set(["OWNER", "ADMIN", "MANAGER"]),
  receiptPrint: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER"]),
    cashShiftRead: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER"]),
    cashShiftManage: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER"]),
    cashShiftAudit: new Set(["OWNER", "ADMIN", "MANAGER"]),
  expensesRead: new Set(["OWNER", "ADMIN", "MANAGER"]),
  expensesRecord: new Set(["OWNER", "ADMIN", "MANAGER"]),
  diningRead: new Set(["OWNER", "ADMIN", "MANAGER", "WAITER"]),
  diningManage: new Set(["OWNER", "ADMIN", "MANAGER"]),
  diningOpen: new Set(["OWNER", "ADMIN", "MANAGER", "WAITER"]),
  waiterOrderCreate: new Set(["OWNER", "ADMIN", "MANAGER", "WAITER"]),
  inventoryRead: new Set(["OWNER", "ADMIN", "MANAGER"]),
  inventoryManage: new Set(["OWNER", "ADMIN", "MANAGER"]),
  inventoryWaste: new Set(["OWNER", "ADMIN", "MANAGER", "KITCHEN"]),
  reservationRead: new Set(["OWNER", "ADMIN", "MANAGER"]),
  reservationManage: new Set(["OWNER", "ADMIN", "MANAGER"]),
  deliveryRead: new Set(["OWNER", "ADMIN", "MANAGER", "DRIVER"]),
  deliveryManage: new Set(["OWNER", "ADMIN", "MANAGER"]),
  deliveryUpdate: new Set(["OWNER", "ADMIN", "MANAGER", "DRIVER"]),
  ordersAccept: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER"]),
  paymentsReceive: new Set(["OWNER", "ADMIN", "MANAGER", "CASHIER"]),
  kitchenRead: new Set(["OWNER", "ADMIN", "MANAGER", "KITCHEN", "PACKING"]),
  kitchenUpdate: new Set(["OWNER", "ADMIN", "MANAGER", "KITCHEN"]),
  auditRead: new Set(["OWNER", "ADMIN"])
});

export function can(user, permission) {
  return Boolean(user && permissions[permission]?.has(user.role));
}
