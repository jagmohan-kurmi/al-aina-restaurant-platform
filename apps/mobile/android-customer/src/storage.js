import * as SecureStore from "expo-secure-store";

const KEYS = {
  cart: "alaina.cart",
  orders: "alaina.orders",
  pendingOrder: "alaina.pending-order",
  pendingReservation: "alaina.pending-reservation"
};

async function readJson(key, fallback) {
  try {
    const raw = await SecureStore.getItemAsync(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

async function writeJson(key, value) {
  await SecureStore.setItemAsync(key, JSON.stringify(value));
}

export async function loadCart() {
  const value = await readJson(KEYS.cart, []);
  if (!Array.isArray(value)) return [];
  return value
    .filter((line) => typeof line?.variantId === "string" && Number.isInteger(line.quantity) && line.quantity > 0 && line.quantity <= 50)
    .slice(0, 30);
}

export const saveCart = (cart) => writeJson(KEYS.cart, cart);

export async function loadOrders() {
  const value = await readJson(KEYS.orders, []);
  if (!Array.isArray(value)) return [];
  return value.filter((order) => typeof order?.id === "string" && typeof order?.token === "string").slice(0, 20);
}

export async function saveOrders(orders) {
  return writeJson(KEYS.orders, orders.slice(0, 20));
}

export async function loadPendingOrder() {
  return readJson(KEYS.pendingOrder, null);
}

export async function savePendingOrder(order) {
  return writeJson(KEYS.pendingOrder, order);
}

export async function clearPendingOrder() {
  await SecureStore.deleteItemAsync(KEYS.pendingOrder);
}

export async function loadPendingReservation() {
  return readJson(KEYS.pendingReservation, null);
}

export async function savePendingReservation(reservation) {
  return writeJson(KEYS.pendingReservation, reservation);
}

export async function clearPendingReservation() {
  await SecureStore.deleteItemAsync(KEYS.pendingReservation);
}
