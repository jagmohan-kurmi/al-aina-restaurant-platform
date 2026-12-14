import * as Crypto from "expo-crypto";

const fallbackApiUrl = "http://10.0.2.2:4173";

export const API_BASE_URL = String(process.env.EXPO_PUBLIC_API_BASE_URL || fallbackApiUrl)
  .trim()
  .replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(message, code = "REQUEST_FAILED", status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }
}

export async function api(path, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const mutation = !["GET", "HEAD"].includes(method);
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    method,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(mutation ? { "X-AlAina-Request": "1" } : {}),
      ...(options.headers || {})
    }
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError("The server returned an unreadable response.", "INVALID_RESPONSE", response.status);
  }
  if (!response.ok) {
    throw new ApiError(payload?.error?.message || "The request could not be completed.", payload?.error?.code, response.status);
  }
  return payload;
}

export async function secureRandomHex(byteCount = 32) {
  const bytes = await Crypto.getRandomBytesAsync(byteCount);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function makeIdempotencyKey(prefix) {
  return secureRandomHex(24).then((random) => `${prefix}-${random}`);
}

export function makeTrackingToken() {
  return secureRandomHex(32);
}
