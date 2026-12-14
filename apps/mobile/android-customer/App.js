import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text as NativeText,
  TextInput,
  View
} from "react-native";
import { useFonts } from "expo-font";
import { api, makeIdempotencyKey, makeTrackingToken } from "./src/api";
import {
  clearPendingOrder,
  clearPendingReservation,
  loadCart,
  loadOrders,
  loadPendingOrder,
  loadPendingReservation,
  saveCart,
  saveOrders,
  savePendingOrder,
  savePendingReservation
} from "./src/storage";

const C = {
  background: "#191816",
  deep: "#0B0D0E",
  surface: "#121416",
  surfaceRaised: "#22211E",
  border: "#40372A",
  gold: "#D4AF37",
  goldDark: "#C69B4B",
  copper: "#A65E36",
  cream: "#FFF4DC",
  muted: "#D8C8AD",
  faint: "#A69781",
  green: "#27864A",
  red: "#C43D35",
  black: "#0B0D0E"
};

const DEMO_CATEGORIES = [
  { id: "demo-tandoor", nameEn: "From the tandoor", items: [
    { sku: "DEMO-PANEER-TIKKA", nameEn: "Paneer tikka", nameHi: "", description: "Sample charcoal-grilled paneer dish description.", dietaryClass: "DEMO", variants: [{ id: "DEMO-PANEER", nameEn: "Sample portion", nameHi: "", pricePaise: 28000 }] },
    { sku: "DEMO-CHICKEN-SEEKH", nameEn: "Chicken seekh kebab", nameHi: "", description: "Sample minced-chicken kebab description.", dietaryClass: "DEMO", variants: [{ id: "DEMO-SEEKH", nameEn: "Sample portion", nameHi: "", pricePaise: 34000 }] }
  ] },
  { id: "demo-biryani", nameEn: "Biryani pots", items: [
    { sku: "DEMO-VEG-BIRYANI", nameEn: "Vegetable dum biryani", nameHi: "", description: "Sample layered rice dish description.", dietaryClass: "DEMO", variants: [{ id: "DEMO-VEG-RICE", nameEn: "Sample portion", nameHi: "", pricePaise: 26000 }] },
    { sku: "DEMO-CHICKEN-BIRYANI", nameEn: "Chicken dum biryani", nameHi: "", description: "Sample slow-cooked rice dish description.", dietaryClass: "DEMO", variants: [{ id: "DEMO-CHICKEN-RICE", nameEn: "Sample portion", nameHi: "", pricePaise: 36000 }] }
  ] }
];
const LOCAL_DEMO_MODE = process.env.EXPO_PUBLIC_DEMO_CONTENT_MODE === "true";
const LOCAL_DEMO_CONFIG = { demoMode: true, acceptingOrders: false, enabledOrderTypes: [] };

function Text({ style, ...props }) {
  return <NativeText {...props} style={[styles.textDefault, style]} />;
}

const ORDER_LABELS = { PICKUP: "Pickup", DINE_IN: "Dine in", DELIVERY: "Delivery" };
const ORDER_STEPS = ["PENDING", "CONFIRMED", "PREPARING", "READY", "COMPLETED"];
const ORDER_STEP_LABELS = {
  PENDING: "Sent to restaurant",
  CONFIRMED: "Accepted",
  PREPARING: "In the kitchen",
  READY: "Ready",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled"
};

function money(paise) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format((Number(paise) || 0) / 100);
}

function dateTomorrow() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function Button({ title, onPress, disabled, secondary, danger, compact, style }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.buttonSecondary,
        danger && styles.buttonDanger,
        compact && styles.buttonCompact,
        disabled && styles.buttonDisabled,
        pressed && !disabled && styles.buttonPressed,
        style
      ]}
    >
      <Text style={[styles.buttonText, secondary && styles.buttonSecondaryText, danger && styles.buttonDangerText]}>{title}</Text>
    </Pressable>
  );
}

function Field({ label, value, onChangeText, placeholder, keyboardType, multiline, maxLength, autoCapitalize, secureTextEntry }) {
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder || label}
        placeholderTextColor={C.faint}
        keyboardType={keyboardType || "default"}
        multiline={multiline}
        maxLength={maxLength}
        autoCapitalize={autoCapitalize || "sentences"}
        secureTextEntry={secureTextEntry}
        style={[styles.input, multiline && styles.multilineInput]}
      />
    </View>
  );
}

function SectionTitle({ eyebrow, title, detail }) {
  return (
    <View style={styles.sectionTitleWrap}>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text style={styles.sectionTitle}>{title}</Text>
      {detail ? <Text style={styles.bodyMuted}>{detail}</Text> : null}
    </View>
  );
}

function Notice({ message, error }) {
  if (!message) return null;
  return <View style={[styles.notice, error && styles.noticeError]}><Text style={[styles.noticeText, error && styles.noticeErrorText]}>{message}</Text></View>;
}

function App() {
  const [fontsLoaded, fontError] = useFonts({
    CormorantSemibold: require("./assets/fonts/CormorantGaramond-SemiBold.ttf"),
    DMSansRegular: require("./assets/fonts/DMSans-Regular.ttf"),
    DMSansMedium: require("./assets/fonts/DMSans-Medium.ttf"),
    DMSansBold: require("./assets/fonts/DMSans-Bold.ttf"),
    MuktaRegular: require("./assets/fonts/Mukta-Regular.ttf")
  });
  const [config, setConfig] = useState(null);
  const [categories, setCategories] = useState([]);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [cart, setCart] = useState([]);
  const [orders, setOrders] = useState([]);
  const [orderDetails, setOrderDetails] = useState({});
  const [pendingOrder, setPendingOrder] = useState(null);
  const [pendingReservation, setPendingReservation] = useState(null);
  const [tab, setTab] = useState("menu");
  const [categoryId, setCategoryId] = useState("ALL");
  const [search, setSearch] = useState("");
  const [orderType, setOrderType] = useState("PICKUP");
  const [postalCode, setPostalCode] = useState("");
  const [quote, setQuote] = useState(null);
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [quoteMessage, setQuoteMessage] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [reservationName, setReservationName] = useState("");
  const [reservationPhone, setReservationPhone] = useState("");
  const [reservationCount, setReservationCount] = useState("2");
  const [reservationDate, setReservationDate] = useState(dateTomorrow());
  const [reservationTime, setReservationTime] = useState("19:00");
  const [reservationNote, setReservationNote] = useState("");
  const [reservationMessage, setReservationMessage] = useState("");
  const [reservationBusy, setReservationBusy] = useState(false);
  const [orderBusyId, setOrderBusyId] = useState("");
  const [feedbackDrafts, setFeedbackDrafts] = useState({});
  const [feedbackMessage, setFeedbackMessage] = useState({});
  const checkoutLock = useRef(false);
  const reservationLock = useRef(false);

  useEffect(() => {
    let alive = true;
    async function initialize() {
      const [savedCart, savedOrders, savedPendingOrder, savedPendingReservation] = await Promise.all([
        loadCart(), loadOrders(), loadPendingOrder(), loadPendingReservation()
      ]);
      if (!alive) return;
      setCart(savedCart);
      setOrders(savedOrders);
      setPendingOrder(savedPendingOrder);
      setPendingReservation(savedPendingReservation);
      setHydrated(true);
      if (LOCAL_DEMO_MODE) {
        setConfig(LOCAL_DEMO_CONFIG);
        setCategories([]);
        setBootError("");
        setBooting(false);
        return;
      }
      try {
        const [publicConfig, menu] = await Promise.all([api("/api/v1/public/config"), api("/api/v1/public/menu")]);
        if (!alive) return;
        setConfig(publicConfig);
        setCategories(Array.isArray(menu.categories) ? menu.categories : []);
        if (publicConfig.enabledOrderTypes?.length) setOrderType(publicConfig.enabledOrderTypes[0]);
      } catch (error) {
        if (alive) setBootError(error.message || "Could not connect to the restaurant.");
      } finally {
        if (alive) setBooting(false);
      }
    }
    initialize();
    return () => { alive = false; };
  }, []);

  async function retryConnection() {
    setBooting(true);
    setBootError("");
    if (LOCAL_DEMO_MODE) {
      setConfig(LOCAL_DEMO_CONFIG);
      setCategories([]);
      setBooting(false);
      return;
    }
    try {
      const [publicConfig, menu] = await Promise.all([api("/api/v1/public/config"), api("/api/v1/public/menu")]);
      setConfig(publicConfig);
      setCategories(Array.isArray(menu.categories) ? menu.categories : []);
      if (publicConfig.enabledOrderTypes?.length && !publicConfig.enabledOrderTypes.includes(orderType)) setOrderType(publicConfig.enabledOrderTypes[0]);
    } catch (error) {
      setBootError(error.message || "Could not connect to the restaurant.");
    } finally {
      setBooting(false);
    }
  }

  useEffect(() => {
    if (hydrated) saveCart(cart).catch(() => {});
  }, [cart, hydrated]);

  const variantIndex = useMemo(() => {
    const index = new Map();
    categories.forEach((category) => category.items?.forEach((item) => item.variants?.forEach((variant) => {
      index.set(variant.id, { category, item, variant });
    })));
    return index;
  }, [categories]);

  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);
  const availableTypes = config?.enabledOrderTypes || [];
  const quoteContext = JSON.stringify({
    orderType,
    postalCode: orderType === "DELIVERY" ? postalCode.trim() : "",
    items: cart.map((line) => [line.variantId, line.quantity])
  });

  useEffect(() => {
    if (!hydrated || tab !== "basket" || !cart.length || !config?.acceptingOrders || !availableTypes.includes(orderType)) {
      setQuote(null);
      setQuoteMessage("");
      setQuoteBusy(false);
      return undefined;
    }
    if (orderType === "DELIVERY" && postalCode.trim().length < 4) {
      setQuote(null);
      setQuoteMessage("Enter your postal code to check delivery coverage and the exact total.");
      setQuoteBusy(false);
      return undefined;
    }
    let current = true;
    setQuote(null);
    setQuoteBusy(true);
    setQuoteMessage("");
    const timer = setTimeout(async () => {
      try {
        const result = await api("/api/v1/public/quote", {
          method: "POST",
          body: JSON.stringify({
            orderType,
            ...(orderType === "DELIVERY" ? { postalCode: postalCode.trim() } : {}),
            items: cart.map((line) => ({ variantId: line.variantId, quantity: line.quantity }))
          })
        });
        if (current) setQuote({ ...result, context: quoteContext });
      } catch (error) {
        if (current) setQuoteMessage(error.message || "Could not check the current quote.");
      } finally {
        if (current) setQuoteBusy(false);
      }
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [hydrated, tab, cart, orderType, postalCode, config?.acceptingOrders, quoteContext]);

  const setCartQuantity = useCallback((variantId, change) => {
    setCart((current) => {
      const found = current.find((line) => line.variantId === variantId);
      if (!found && change > 0) {
        if (current.length >= 30) return current;
        return [...current, { variantId, quantity: 1 }];
      }
      return current.map((line) => line.variantId === variantId
        ? { ...line, quantity: Math.max(0, Math.min(50, line.quantity + change)) }
        : line
      ).filter((line) => line.quantity > 0 && line.quantity <= 50);
    });
  }, []);

  const refreshOrder = useCallback(async (savedOrder) => {
    const detail = await api(`/api/v1/public/orders/${encodeURIComponent(savedOrder.id)}`, {
      headers: { "X-Order-Token": savedOrder.token }
    });
    setOrderDetails((current) => ({ ...current, [savedOrder.id]: detail }));
    return detail;
  }, []);

  useEffect(() => {
    let active = true;
    async function refreshSavedOrders() {
      await Promise.all(orders.map(async (savedOrder) => {
        try {
          const detail = await api(`/api/v1/public/orders/${encodeURIComponent(savedOrder.id)}`, {
            headers: { "X-Order-Token": savedOrder.token }
          });
          if (active) setOrderDetails((current) => ({ ...current, [savedOrder.id]: detail }));
        } catch {
          if (active) setOrderDetails((current) => ({ ...current, [savedOrder.id]: { unavailable: true } }));
        }
      }));
    }
    if (orders.length) refreshSavedOrders();
    return () => { active = false; };
  }, [orders]);

  async function persistOrders(nextOrders) {
    setOrders(nextOrders.slice(0, 20));
    await saveOrders(nextOrders);
  }

  async function attemptOrder(pending, alreadyLocked = false) {
    if (!alreadyLocked) {
      if (checkoutLock.current) return { ok: false, error: { message: "Checkout is already being sent." } };
      checkoutLock.current = true;
    }
    setCheckoutBusy(true);
    try {
      const result = await api("/api/v1/public/orders", {
        method: "POST",
        headers: {
          "Idempotency-Key": pending.idempotencyKey,
          "X-Order-Token-Create": pending.trackingToken
        },
        body: JSON.stringify(pending.body)
      });
      const savedOrder = {
        id: result.order.id,
        token: pending.trackingToken,
        displayCode: result.order.displayCode,
        createdAt: result.order.createdAt,
        totalPaise: result.order.totalPaise
      };
      const nextOrders = [savedOrder, ...orders.filter((order) => order.id !== savedOrder.id)].slice(0, 20);
      await persistOrders(nextOrders);
      setOrderDetails((current) => ({ ...current, [savedOrder.id]: { ...result.order, items: pending.body.items.map((line) => ({ ...line, nameEn: variantIndex.get(line.variantId)?.item.nameEn || "Menu item", variantNameEn: variantIndex.get(line.variantId)?.variant.nameEn || "Option" })), timeline: [{ status: result.order.status }], orderType: pending.body.orderType, paymentStatus: result.order.paymentStatus } }));
      await clearPendingOrder();
      setPendingOrder(null);
      setCart([]);
      setTab("orders");
      setCustomerName("");
      setCustomerPhone("");
      setDeliveryAddress("");
      setCustomerNote("");
      Alert.alert(result.duplicate ? "Order already received" : "Order received", `${result.order.displayCode} · ${money(result.order.totalPaise)}. Pay ${pending.body.orderType === "DELIVERY" ? "the driver on delivery" : "at the counter"}. Track it in Orders.`);
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    } finally {
      setCheckoutBusy(false);
      if (!alreadyLocked) checkoutLock.current = false;
    }
  }

  async function resolveQuoteChange(pending) {
    try {
      const latest = await api("/api/v1/public/quote", {
        method: "POST",
        body: JSON.stringify({
          orderType: pending.body.orderType,
          ...(pending.body.orderType === "DELIVERY" ? { postalCode: pending.body.postalCode } : {}),
          items: pending.body.items.map((line) => ({ variantId: line.variantId, quantity: line.quantity }))
        })
      });
      Alert.alert(
        "Order total changed",
        `The latest total is ${money(latest.totalPaise)}. Review and accept this updated amount to retry the same order.`,
        [
          { text: "Wait", style: "cancel" },
          { text: "Accept updated total", onPress: async () => {
            const updated = { ...pending, body: { ...pending.body, expectedTotalPaise: latest.totalPaise } };
            await savePendingOrder(updated);
            setPendingOrder(updated);
            const attempt = await attemptOrder(updated);
            if (!attempt.ok) Alert.alert("Order not sent", attempt.error.message || "Check your connection and retry from Basket.");
          } }
        ]
      );
    } catch (error) {
      Alert.alert("Could not refresh total", error.message || "Try again when the restaurant is online.");
    }
  }

  async function handleOrderAttempt(pending, alreadyLocked = false) {
    const result = await attemptOrder(pending, alreadyLocked);
    if (!result.ok) {
      if (result.error.code === "QUOTE_CHANGED") await resolveQuoteChange(pending);
      else Alert.alert("Order not sent", result.error.message || "Check your connection. Your saved checkout is safe to retry.");
    }
  }

  async function submitOrder() {
    if (checkoutLock.current) return;
    if (pendingOrder) {
      Alert.alert("Saved checkout needs attention", "Retry the saved checkout or discard it before starting another order.");
      return;
    }
    if (!config?.acceptingOrders || !availableTypes.includes(orderType)) {
      Alert.alert("Ordering unavailable", "The restaurant is not accepting this type of online order right now.");
      return;
    }
    if (!quote || quote.context !== quoteContext) {
      Alert.alert("Quote required", "Wait for the latest server quote before placing the order.");
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      Alert.alert("Contact details required", "Enter your name and a phone number so the restaurant can identify the order.");
      return;
    }
    if (orderType === "DELIVERY" && (!deliveryAddress.trim() || !postalCode.trim())) {
      Alert.alert("Delivery address required", "Enter the complete delivery address and postal code.");
      return;
    }
    const body = {
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      customerNote: customerNote.trim(),
      orderType,
      expectedTotalPaise: quote.totalPaise,
      ...(orderType === "DELIVERY" ? { deliveryAddress: deliveryAddress.trim(), postalCode: postalCode.trim() } : {}),
      items: cart.map((line) => ({ variantId: line.variantId, quantity: line.quantity }))
    };
    checkoutLock.current = true;
    setCheckoutBusy(true);
    try {
      const pending = {
        idempotencyKey: await makeIdempotencyKey("android-checkout"),
        trackingToken: await makeTrackingToken(),
        body,
        createdAt: new Date().toISOString()
      };
      await savePendingOrder(pending);
      setPendingOrder(pending);
      await handleOrderAttempt(pending, true);
    } catch (error) {
      Alert.alert("Secure storage unavailable", "The app could not safely save the checkout before sending it. Check device storage and try again.");
    } finally {
      checkoutLock.current = false;
      setCheckoutBusy(false);
    }
  }

  async function retryPendingOrder() {
    if (pendingOrder) await handleOrderAttempt(pendingOrder);
  }

  function discardPendingOrder() {
    Alert.alert("Discard saved checkout?", "This removes the saved retry details from this device. If an order already reached the restaurant, it may still be in their queue.", [
      { text: "Keep it", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: async () => {
        await clearPendingOrder();
        setPendingOrder(null);
      } }
    ]);
  }

  async function refreshTrackedOrder(savedOrder) {
    setOrderBusyId(savedOrder.id);
    try {
      await refreshOrder(savedOrder);
    } catch (error) {
      setOrderDetails((current) => ({ ...current, [savedOrder.id]: { unavailable: true, message: error.message } }));
    } finally {
      setOrderBusyId("");
    }
  }

  function cancelTrackedOrder(savedOrder) {
    Alert.alert("Cancel this order?", "Only a pending, unpaid order can be cancelled here.", [
      { text: "Keep order", style: "cancel" },
      { text: "Cancel order", style: "destructive", onPress: async () => {
        setOrderBusyId(savedOrder.id);
        try {
          await api(`/api/v1/public/orders/${encodeURIComponent(savedOrder.id)}/cancel`, {
            method: "POST", headers: { "X-Order-Token": savedOrder.token }, body: JSON.stringify({})
          });
          await refreshOrder(savedOrder);
        } catch (error) {
          Alert.alert("Could not cancel", error.message || "Contact the restaurant for help.");
        } finally { setOrderBusyId(""); }
      } }
    ]);
  }

  async function sendFeedback(savedOrder) {
    const draft = feedbackDrafts[savedOrder.id] || { rating: 5, comment: "" };
    setOrderBusyId(savedOrder.id);
    try {
      await api(`/api/v1/public/orders/${encodeURIComponent(savedOrder.id)}/feedback`, {
        method: "POST",
        headers: { "X-Order-Token": savedOrder.token },
        body: JSON.stringify({ rating: draft.rating, comment: draft.comment })
      });
      setFeedbackMessage((current) => ({ ...current, [savedOrder.id]: "Thank you. Your feedback was sent privately to the restaurant." }));
      await refreshOrder(savedOrder);
    } catch (error) {
      setFeedbackMessage((current) => ({ ...current, [savedOrder.id]: error.message || "Feedback could not be sent." }));
    } finally { setOrderBusyId(""); }
  }

  async function attemptReservation(pending, alreadyLocked = false) {
    if (!alreadyLocked) {
      if (reservationLock.current) return { ok: false, error: { message: "Reservation request is already being sent." } };
      reservationLock.current = true;
    }
    setReservationBusy(true);
    try {
      const result = await api("/api/v1/public/reservations", {
        method: "POST",
        headers: { "Idempotency-Key": pending.idempotencyKey },
        body: JSON.stringify(pending.body)
      });
      await clearPendingReservation();
      setPendingReservation(null);
      const local = new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(result.reservation.requestedAt));
      setReservationMessage(`Request ${result.reservation.reservationCode} received for ${local}. It is pending until the restaurant confirms it.`);
      setReservationName("");
      setReservationPhone("");
      setReservationNote("");
      return { ok: true };
    } catch (error) {
      return { ok: false, error };
    } finally {
      setReservationBusy(false);
      if (!alreadyLocked) reservationLock.current = false;
    }
  }

  async function submitReservation() {
    if (reservationLock.current) return;
    setReservationMessage("");
    if (pendingReservation) {
      Alert.alert("Saved request needs attention", "Retry the saved reservation request or discard it before sending another.");
      return;
    }
    if (!reservationName.trim() || !reservationPhone.trim()) {
      setReservationMessage("Enter your name and contact number.");
      return;
    }
    const dateMatch = reservationDate.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const timeMatch = reservationTime.trim().match(/^(\d{2}):(\d{2})$/);
    if (!dateMatch || !timeMatch) {
      setReservationMessage("Use date YYYY-MM-DD and time HH:MM (24-hour). ");
      return;
    }
    const requestedDate = new Date(Number(dateMatch[1]), Number(dateMatch[2]) - 1, Number(dateMatch[3]), Number(timeMatch[1]), Number(timeMatch[2]));
    if (Number(timeMatch[1]) > 23 || Number(timeMatch[2]) > 59 || Number.isNaN(requestedDate.getTime()) || requestedDate <= new Date() || requestedDate.getFullYear() !== Number(dateMatch[1]) || requestedDate.getMonth() !== Number(dateMatch[2]) - 1 || requestedDate.getDate() !== Number(dateMatch[3])) {
      setReservationMessage("Choose a valid future date and time.");
      return;
    }
    const count = Number(reservationCount);
    if (!Number.isInteger(count) || count < 1 || count > 50) {
      setReservationMessage("Guest count must be between 1 and 50.");
      return;
    }
    reservationLock.current = true;
    setReservationBusy(true);
    try {
      const pending = {
        idempotencyKey: await makeIdempotencyKey("android-reservation"),
        body: {
          guestName: reservationName.trim(),
          guestPhone: reservationPhone.trim(),
          guestCount: count,
          requestedAt: requestedDate.toISOString(),
          guestNote: reservationNote.trim()
        }
      };
      await savePendingReservation(pending);
      setPendingReservation(pending);
      const result = await attemptReservation(pending, true);
      if (!result.ok) setReservationMessage(result.error.message || "Request not sent. You can retry the saved request.");
    } catch {
      setReservationMessage("Secure storage unavailable. The request was not sent.");
    } finally {
      reservationLock.current = false;
      setReservationBusy(false);
    }
  }

  async function retryReservation() {
    if (!pendingReservation) return;
    const result = await attemptReservation(pendingReservation);
    if (!result.ok) setReservationMessage(result.error.message || "Request not sent. Try again later.");
  }

  function discardPendingReservation() {
    Alert.alert("Discard saved request?", "This removes the reservation retry details from this device.", [
      { text: "Keep it", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: async () => {
        await clearPendingReservation();
        setPendingReservation(null);
      } }
    ]);
  }

  const demoMode = LOCAL_DEMO_MODE || Boolean(config?.demoMode);
  const displayCategories = demoMode ? DEMO_CATEGORIES : categories;
  const visibleCategories = displayCategories.filter((category) => categoryId === "ALL" || category.id === categoryId);
  const normalizedSearch = search.trim().toLocaleLowerCase();

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="light-content" backgroundColor={C.background} />
      <View style={styles.appShell}>
        <View style={styles.topBar}>
          <View style={styles.brandMark}><Text style={styles.brandMarkText}>A</Text></View>
          <View style={styles.brandTextWrap}>
            <Text style={styles.brandName}>AL AINA</Text>
          <Text style={styles.brandSub}>RESTAURANT & FASTFOOD</Text>
          </View>
          <View style={styles.openBadge}><View style={[styles.openDot, !config?.acceptingOrders && styles.closedDot]} /><Text style={styles.openBadgeText}>{config?.acceptingOrders ? "ORDERING OPEN" : "ORDERING CLOSED"}</Text></View>
        </View>
        {demoMode ? <Notice message="DEMO MODE · sample menu names and prices only. Ordering and reservation requests are disabled." /> : null}
        {bootError ? <Notice message={`${bootError} Check the API address and connection.`} error /> : null}
        {booting || (!fontsLoaded && !fontError) ? (
          <View style={styles.loading}><ActivityIndicator color={C.gold} size="large" /><Text style={styles.bodyMuted}>Connecting to Al Aina…</Text></View>
        ) : (
          <>
            <KeyboardAvoidingView style={styles.keyboardArea} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.screenContent}>
              {tab === "menu" ? (
                <MenuScreen
                  categories={visibleCategories}
                  allCategories={displayCategories}
                  categoryId={categoryId}
                  setCategoryId={setCategoryId}
                  search={search}
                  setSearch={setSearch}
                  add={setCartQuantity}
                  cartCount={cartCount}
                  acceptingOrders={Boolean(config?.acceptingOrders)}
                  demoMode={demoMode}
                  bootError={bootError}
                  retryConnection={retryConnection}
                  goBasket={() => setTab("basket")}
                />
              ) : null}
              {tab === "basket" ? (
                <BasketScreen
                  cart={cart}
                  variantIndex={variantIndex}
                  change={setCartQuantity}
                  orderType={orderType}
                  setOrderType={setOrderType}
                  availableTypes={availableTypes}
                  config={config}
                  postalCode={postalCode}
                  setPostalCode={setPostalCode}
                  quote={quote?.context === quoteContext ? quote : null}
                  quoteBusy={quoteBusy}
                  quoteMessage={quoteMessage}
                  customerName={customerName}
                  setCustomerName={setCustomerName}
                  customerPhone={customerPhone}
                  setCustomerPhone={setCustomerPhone}
                  deliveryAddress={deliveryAddress}
                  setDeliveryAddress={setDeliveryAddress}
                  customerNote={customerNote}
                  setCustomerNote={setCustomerNote}
                  pendingOrder={pendingOrder}
                  retryPendingOrder={retryPendingOrder}
                  discardPendingOrder={discardPendingOrder}
                  checkoutBusy={checkoutBusy}
                  submitOrder={submitOrder}
                  quoteContextValid={Boolean(quote && quote.context === quoteContext)}
                />
              ) : null}
              {tab === "orders" ? (
                <OrdersScreen
                  orders={orders}
                  details={orderDetails}
                  busyId={orderBusyId}
                  pendingOrder={pendingOrder}
                  retryPendingOrder={retryPendingOrder}
                  discardPendingOrder={discardPendingOrder}
                  refreshOrder={refreshTrackedOrder}
                  cancelOrder={cancelTrackedOrder}
                  feedbackDrafts={feedbackDrafts}
                  setFeedbackDrafts={setFeedbackDrafts}
                  feedbackMessage={feedbackMessage}
                  sendFeedback={sendFeedback}
                  setTab={setTab}
                />
              ) : null}
              {tab === "reserve" ? (
                <ReservationScreen
                  values={{ reservationName, reservationPhone, reservationCount, reservationDate, reservationTime, reservationNote }}
                  setters={{ setReservationName, setReservationPhone, setReservationCount, setReservationDate, setReservationTime, setReservationNote }}
                  message={reservationMessage}
                  pending={pendingReservation}
                  busy={reservationBusy}
                  submit={submitReservation}
                  retry={retryReservation}
                  discard={discardPendingReservation}
                  accepting={Boolean(config?.acceptingOrders)}
                  demoMode={demoMode}
                />
              ) : null}
            </ScrollView>
            </KeyboardAvoidingView>
            <View style={styles.bottomNav}>
              <NavButton icon="⌂" label="Menu" active={tab === "menu"} onPress={() => setTab("menu")} />
              <NavButton icon="▣" label={`Basket${cartCount ? ` · ${cartCount}` : ""}`} active={tab === "basket"} onPress={() => setTab("basket")} />
              <NavButton icon="◷" label="Orders" active={tab === "orders"} onPress={() => setTab("orders")} />
              <NavButton icon="✦" label="Reserve" active={tab === "reserve"} onPress={() => setTab("reserve")} />
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

function NavButton({ icon, label, active, onPress }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.navButton}>
      <Text style={[styles.navIcon, active && styles.navActive]}>{icon}</Text>
      <Text numberOfLines={1} style={[styles.navLabel, active && styles.navActive]}>{label}</Text>
    </Pressable>
  );
}

function MenuScreen({ categories, allCategories, categoryId, setCategoryId, search, setSearch, add, cartCount, acceptingOrders, demoMode, bootError, retryConnection, goBasket }) {
  const visible = categories.map((category) => ({
    ...category,
    items: (category.items || []).filter((item) => !search.trim() || `${item.nameEn} ${item.nameHi} ${item.description || ""} ${category.nameEn}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  })).filter((category) => category.items.length);
  return (
    <View>
      <View style={styles.hero}>
        <View pointerEvents="none" style={styles.heroArchOuter}><View style={styles.heroArchInner} /></View>
        <Text style={styles.heroKicker}>ROYAL MUGHLAI DINING EXPERIENCE</Text>
        <Text style={styles.heroTitle}>Royal Flavours.{"\n"}Timeless Traditions.</Text>
        <Text style={styles.heroCopy}>From aromatic biryanis to flame-grilled kebabs, discover the rich flavours of Al Aina.</Text>
        {cartCount > 0 ? <Button title={`VIEW BASKET · ${cartCount} ${cartCount === 1 ? "ITEM" : "ITEMS"}`} onPress={goBasket} compact style={styles.heroButton} /> : null}
      </View>
      <View style={styles.menuHeading}>
        <SectionTitle eyebrow="THE MENU" title="Choose your favourites" detail="Prices and availability are checked live before checkout." />
      </View>
      {bootError ? <><Notice message="Menu could not load. Check the server address and connection." error /><Button title="RETRY CONNECTION" onPress={retryConnection} compact style={styles.retryButton} /></> : null}
      {!bootError && !allCategories.length ? <Card><Text style={styles.cardTitle}>Menu is being prepared</Text><Text style={styles.bodyMuted}>The restaurant has not published any verified dishes yet.</Text></Card> : null}
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search dishes"
        placeholderTextColor={C.faint}
        accessibilityLabel="Search menu"
        style={styles.searchInput}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        <ChoiceChip label="All dishes" active={categoryId === "ALL"} onPress={() => setCategoryId("ALL")} />
        {allCategories.map((category) => <ChoiceChip key={category.id} label={category.nameEn} active={categoryId === category.id} onPress={() => setCategoryId(category.id)} />)}
      </ScrollView>
      {!visible.length && allCategories.length ? <Card><Text style={styles.bodyMuted}>No dishes match that search.</Text></Card> : null}
      {visible.map((category) => (
        <View key={category.id} style={styles.categorySection}>
          <View style={styles.categoryHeading}><Text style={styles.categoryName}>{category.nameEn}</Text><Text style={styles.hindi}>{category.nameHi}</Text></View>
          {category.items.map((item) => (
            <View key={item.sku} style={styles.menuCard}>
              <View style={styles.itemTopLine}>
                <View style={styles.itemNames}>
                  <Text style={styles.itemName}>{item.nameEn}</Text>
                  <Text style={styles.hindi}>{item.nameHi}</Text>
                </View>
                {demoMode ? <Text style={styles.demoItemTag}>DEMO SAMPLE</Text> : <Text style={[styles.dietary, item.dietaryClass === "VEG" && styles.vegTag]}>{item.dietaryClass === "VEG" ? "VEG" : item.dietaryClass === "EGG" ? "EGG" : "NON-VEG"}</Text>}
              </View>
              {item.description ? <Text style={styles.itemDescription}>{item.description}</Text> : null}
              <View style={styles.variantList}>
                {demoMode ? item.variants.map((variant) => (
                  <View key={variant.id} style={styles.variantRow}>
                    <Text style={styles.variantName}>Sample price · not for sale</Text>
                    <Text style={styles.variantPrice}>{money(variant.pricePaise)}</Text>
                  </View>
                )) : item.variants.map((variant) => (
                  <View key={variant.id} style={styles.variantRow}>
                    <View style={styles.variantNameWrap}>
                      <Text style={styles.variantName}>{variant.nameEn}</Text>
                      <Text style={styles.hindiSmall}>{variant.nameHi}</Text>
                    </View>
                    <Text style={styles.variantPrice}>{money(variant.pricePaise)}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Add ${item.nameEn}, ${variant.nameEn}`} onPress={() => add(variant.id, 1)} style={styles.addButton}>
                      <Text style={styles.addButtonText}>ADD +</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            </View>
          ))}
        </View>
      ))}
      {demoMode ? <Notice message="All dishes and prices above are invented for preview. Replace them with verified menu data before release." /> : !acceptingOrders && categories.length ? <Notice message="Online orders are currently closed. You can browse the menu and try again later." /> : null}
    </View>
  );
}

function BasketScreen(props) {
  const {
    cart, variantIndex, change, orderType, setOrderType, availableTypes, config, postalCode, setPostalCode,
    quote, quoteBusy, quoteMessage, customerName, setCustomerName, customerPhone, setCustomerPhone,
    deliveryAddress, setDeliveryAddress, customerNote, setCustomerNote, pendingOrder, retryPendingOrder,
    discardPendingOrder, checkoutBusy, submitOrder, quoteContextValid
  } = props;
  return (
    <View>
      <SectionTitle eyebrow="YOUR SELECTION" title="Your basket" detail="Every final price comes from the restaurant server." />
      {pendingOrder ? <PendingOrderCard retry={retryPendingOrder} discard={discardPendingOrder} busy={checkoutBusy} /> : null}
      {!cart.length ? (
        <Card><Text style={styles.cardTitle}>Your basket is waiting</Text><Text style={styles.bodyMuted}>Add dishes from the menu to get started.</Text></Card>
      ) : (
        <>
          <Card>
            {cart.map((line) => {
              const found = variantIndex.get(line.variantId);
              if (!found) return null;
              return (
                <View key={line.variantId} style={styles.cartLine}>
                  <View style={styles.cartLineText}>
                    <Text style={styles.cartItemName}>{found.item.nameEn}</Text>
                    <Text style={styles.bodyMuted}>{found.variant.nameEn} · {money(found.variant.pricePaise)}</Text>
                  </View>
                  <Quantity value={line.quantity} decrease={() => change(line.variantId, -1)} increase={() => change(line.variantId, 1)} />
                </View>
              );
            })}
          </Card>
          <SectionTitle eyebrow="FULFILMENT" title="How would you like it?" />
          {availableTypes.length ? (
            <View style={styles.choiceWrap}>
              {availableTypes.map((type) => <ChoiceChip key={type} label={ORDER_LABELS[type] || type} active={orderType === type} onPress={() => setOrderType(type)} />)}
            </View>
          ) : <Notice message="The restaurant has not enabled an online order type yet." error />}
          {orderType === "DELIVERY" ? (
            <Card>
              <Field label="Delivery address" value={deliveryAddress} onChangeText={setDeliveryAddress} placeholder="House, street, area" multiline maxLength={500} />
              <Field label="Postal code" value={postalCode} onChangeText={setPostalCode} placeholder="Postal code" keyboardType="number-pad" maxLength={12} autoCapitalize="none" />
            </Card>
          ) : null}
          <SectionTitle eyebrow="YOUR DETAILS" title="Where should we reach you?" />
          <Card>
            <Field label="Your name" value={customerName} onChangeText={setCustomerName} maxLength={120} />
            <Field label="Phone number" value={customerPhone} onChangeText={setCustomerPhone} placeholder="Contact number" keyboardType="phone-pad" maxLength={40} />
            <Field label="Kitchen note (optional)" value={customerNote} onChangeText={setCustomerNote} placeholder="Allergies or preparation note" multiline maxLength={500} />
          </Card>
          <SectionTitle eyebrow="PRICE CHECK" title="Live quote" />
          <Card>
            {quoteBusy ? <View style={styles.inlineLoading}><ActivityIndicator color={C.gold} /><Text style={styles.bodyMuted}>Checking live menu and fees…</Text></View> : null}
            {quoteMessage ? <Text style={[styles.bodyMuted, quoteBusy && styles.quoteAfterBusy]}>{quoteMessage}</Text> : null}
            {quote ? <QuoteSummary quote={quote} orderType={orderType} /> : null}
            {!quote && !quoteBusy && !quoteMessage ? <Text style={styles.bodyMuted}>A current server quote is needed before you can submit the order.</Text> : null}
          </Card>
          <View style={styles.paymentNotice}>
            <Text style={styles.paymentTitle}>Pay at the restaurant</Text>
            <Text style={styles.bodyMuted}>{orderType === "DELIVERY" ? "Cash is due to the delivery driver. Online payment is not enabled." : "Payment is due at the counter. Online payment is not enabled."}</Text>
          </View>
          {!config?.acceptingOrders ? <Notice message="Online ordering is closed at the moment." error /> : null}
          {pendingOrder ? <Text style={styles.bodyMuted}>Finish or discard the saved checkout above before placing another order.</Text> : null}
          <Button title={checkoutBusy ? "SENDING ORDER…" : `PLACE ORDER · ${quote ? money(quote.totalPaise) : "QUOTE REQUIRED"}`} onPress={submitOrder} disabled={checkoutBusy || !config?.acceptingOrders || !quoteContextValid || Boolean(pendingOrder)} style={styles.placeOrderButton} />
        </>
      )}
    </View>
  );
}

function PendingOrderCard({ retry, discard, busy }) {
  return (
    <View style={styles.pendingCard}>
      <Text style={styles.pendingTitle}>A checkout is saved securely on this device</Text>
      <Text style={styles.bodyMuted}>Retrying uses the same request and private tracking token. If the restaurant already received it, the app will recover the existing order.</Text>
      <View style={styles.actionRow}><Button title={busy ? "CHECKING…" : "RETRY SAVED CHECKOUT"} onPress={retry} disabled={busy} compact /><Button title="DISCARD" onPress={discard} secondary compact /></View>
    </View>
  );
}

function QuoteSummary({ quote, orderType }) {
  return (
    <View>
      <QuoteRow label="Items" amount={quote.subtotalPaise} />
      <QuoteRow label={quote.taxInclusive ? "Tax included" : "Tax"} amount={quote.taxPaise} />
      <QuoteRow label="Packaging" amount={quote.packagingPaise} />
      {quote.deliveryZoneName ? <QuoteRow label={`Delivery · ${quote.deliveryZoneName}`} amount={quote.deliveryPaise} /> : null}
      <View style={styles.quoteDivider} />
      <QuoteRow label={orderType === "DELIVERY" ? "Total due on delivery" : "Total due at counter"} amount={quote.totalPaise} total />
      <Text style={styles.quoteDisclaimer}>The server checks the total again when you place the order.</Text>
    </View>
  );
}

function QuoteRow({ label, amount, total }) {
  return <View style={styles.quoteRow}><Text style={[styles.quoteLabel, total && styles.quoteTotal]}>{label}</Text><Text style={[styles.quoteAmount, total && styles.quoteTotal]}>{money(amount)}</Text></View>;
}

function Quantity({ value, decrease, increase }) {
  return (
    <View style={styles.quantityControl}>
      <Pressable accessibilityRole="button" accessibilityLabel="Decrease quantity" onPress={decrease} style={styles.quantityButton}><Text style={styles.quantityButtonText}>−</Text></Pressable>
      <Text style={styles.quantityText}>{value}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Increase quantity" onPress={increase} style={styles.quantityButton}><Text style={styles.quantityButtonText}>+</Text></Pressable>
    </View>
  );
}

function ChoiceChip({ label, active, onPress }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={[styles.choiceChip, active && styles.choiceChipActive]}><Text style={[styles.choiceChipText, active && styles.choiceChipTextActive]}>{label}</Text></Pressable>;
}

function Card({ children, style }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

function OrdersScreen({ orders, details, busyId, pendingOrder, retryPendingOrder, discardPendingOrder, refreshOrder, cancelOrder, feedbackDrafts, setFeedbackDrafts, feedbackMessage, sendFeedback, setTab }) {
  return (
    <View>
      <SectionTitle eyebrow="YOUR VISITS & ORDERS" title="Order tracking" detail="Your private tracking keys stay encrypted on this device." />
      {pendingOrder ? <PendingOrderCard retry={retryPendingOrder} discard={discardPendingOrder} busy={Boolean(busyId)} /> : null}
      {!orders.length && !pendingOrder ? (
        <Card>
          <Text style={styles.cardTitle}>No orders on this device yet</Text>
          <Text style={styles.bodyMuted}>Place an order and its private tracking access will be saved here.</Text>
          <Button title="BROWSE MENU" onPress={() => setTab("menu")} compact style={styles.innerButton} />
        </Card>
      ) : null}
      {orders.map((savedOrder) => {
        const order = details[savedOrder.id];
        const busy = busyId === savedOrder.id;
        const draft = feedbackDrafts[savedOrder.id] || { rating: 5, comment: "" };
        const paymentLabel = order?.paymentStatus === "PAID" ? "Paid" : order?.paymentStatus === "REFUNDED" ? "Refunded" : order?.orderType === "DELIVERY" ? "Cash due on delivery" : "Payment due at counter";
        const isDelivery = order?.orderType === "DELIVERY";
        const statusLabel = isDelivery && order?.deliveryStatus
          ? ({ ASSIGNED: "Driver assigned", PICKED_UP: "Out for delivery", DELIVERED: "Delivered", FAILED: "Delivery update pending", CANCELLED: "Cancelled" }[order.deliveryStatus] || ORDER_STEP_LABELS[order.status] || order.status)
          : (ORDER_STEP_LABELS[order?.status] || order?.status || "Loading order status");
        return (
          <View key={savedOrder.id} style={styles.orderCard}>
            <View style={styles.orderCardHeader}>
              <View><Text style={styles.orderCode}>{savedOrder.displayCode || order?.displayCode || "AL AINA ORDER"}</Text><Text style={styles.bodyMuted}>{order?.orderType ? ORDER_LABELS[order.orderType] : "Private order"}</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Refresh order status" onPress={() => refreshOrder(savedOrder)} disabled={busy} style={styles.refreshButton}><Text style={styles.refreshText}>{busy ? "…" : "↻"}</Text></Pressable>
            </View>
            {order?.unavailable ? <Notice message={order.message || "Could not refresh this order. Check your connection and try again."} error /> : null}
            {!order ? <View style={styles.inlineLoading}><ActivityIndicator color={C.gold} /><Text style={styles.bodyMuted}>Checking status…</Text></View> : null}
            {order && !order.unavailable ? (
              <>
                <View style={styles.statusPanel}><Text style={styles.statusEyebrow}>CURRENT STATUS</Text><Text style={styles.statusText}>{statusLabel}</Text><Text style={styles.bodyMuted}>{paymentLabel} · {money(order.totalPaise || savedOrder.totalPaise)}</Text></View>
                <View style={styles.orderItems}>
                  {(order.items || []).map((item, index) => <Text key={`${item.nameEn}-${index}`} style={styles.orderItemLine}>{item.quantity} × {item.nameEn} · {item.variantNameEn}</Text>)}
                </View>
                <OrderTimeline order={order} />
                {order.status === "PENDING" ? <Button title="CANCEL PENDING ORDER" onPress={() => cancelOrder(savedOrder)} danger secondary compact style={styles.orderAction} /> : null}
                {order.status === "COMPLETED" && order.paymentStatus === "PAID" && !order.feedbackSubmitted ? (
                  <View style={styles.feedbackBox}>
                    <Text style={styles.cardTitle}>How was your visit?</Text>
                    <View style={styles.ratingRow}>
                      {[1, 2, 3, 4, 5].map((rating) => (
                        <Pressable key={rating} accessibilityRole="button" accessibilityLabel={`${rating} star rating`} onPress={() => setFeedbackDrafts((current) => ({ ...current, [savedOrder.id]: { ...draft, rating } }))} style={styles.ratingButton}>
                          <Text style={[styles.ratingStar, rating <= draft.rating && styles.ratingStarActive]}>★</Text>
                        </Pressable>
                      ))}
                    </View>
                    <Field label="Private feedback (optional)" value={draft.comment} onChangeText={(comment) => setFeedbackDrafts((current) => ({ ...current, [savedOrder.id]: { ...draft, comment } }))} placeholder="Tell the restaurant how it went" multiline maxLength={1000} />
                    {feedbackMessage[savedOrder.id] ? <Text style={styles.inlineMessage}>{feedbackMessage[savedOrder.id]}</Text> : null}
                    <Button title={busy ? "SENDING…" : "SEND PRIVATE FEEDBACK"} onPress={() => sendFeedback(savedOrder)} disabled={busy} compact />
                  </View>
                ) : null}
                {order.feedbackSubmitted ? <Text style={styles.inlineMessage}>Thank you. Your private feedback has been received.</Text> : null}
              </>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function OrderTimeline({ order }) {
  const deliverySteps = [
    ["PENDING", "Sent"], ["CONFIRMED", "Accepted"], ["PREPARING", "Preparing"], ["READY", "Ready"],
    ["ASSIGNED", "Driver"], ["PICKED_UP", "On the way"], ["DELIVERED", "Delivered"]
  ];
  const statuses = order.orderType === "DELIVERY"
    ? deliverySteps.filter(([key]) => key !== "ASSIGNED" && key !== "PICKED_UP" && key !== "DELIVERED" || order.deliveryTimeline?.some((entry) => entry.status === key) || order.deliveryStatus === key)
    : ORDER_STEPS.map((key) => [key, ORDER_STEP_LABELS[key]]);
  const completedStatuses = new Set([...(order.timeline || []).map((entry) => entry.status), ...(order.deliveryTimeline || []).map((entry) => entry.status)]);
  if (order.deliveryStatus) completedStatuses.add(order.deliveryStatus);
  return (
    <View style={styles.timelineWrap}>
      {order.status === "CANCELLED" ? <Text style={styles.cancelledText}>Order cancelled</Text> : statuses.map(([key, label]) => {
        const complete = completedStatuses.has(key);
        return <View key={key} style={styles.timelineLine}><View style={[styles.timelineDot, complete && styles.timelineDotDone]} /><Text style={[styles.timelineLabel, complete && styles.timelineLabelDone]}>{label}</Text></View>;
      })}
    </View>
  );
}

function ReservationScreen({ values, setters, message, pending, busy, submit, retry, discard, demoMode = false }) {
  const { reservationName, reservationPhone, reservationCount, reservationDate, reservationTime, reservationNote } = values;
  const { setReservationName, setReservationPhone, setReservationCount, setReservationDate, setReservationTime, setReservationNote } = setters;
  return (
    <View>
      <SectionTitle eyebrow="PLAN A VISIT" title="Request a table" detail="Requests are confirmed by restaurant staff. Submitting does not guarantee availability." />
      {demoMode ? <Notice message="Demo mode is active. Reservation requests are disabled until the restaurant confirms its service details." /> : pending ? (
        <View style={styles.pendingCard}>
          <Text style={styles.pendingTitle}>A reservation request is saved securely</Text>
          <Text style={styles.bodyMuted}>{pending.body.guestCount} guests · {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(pending.body.requestedAt))}</Text>
          <View style={styles.actionRow}><Button title={busy ? "SENDING…" : "RETRY SAVED REQUEST"} onPress={retry} disabled={busy} compact /><Button title="DISCARD" onPress={discard} secondary compact /></View>
        </View>
      ) : (
        <Card>
          <Field label="Your name" value={reservationName} onChangeText={setReservationName} maxLength={120} />
          <Field label="Phone number" value={reservationPhone} onChangeText={setReservationPhone} keyboardType="phone-pad" maxLength={40} />
          <Field label="Number of guests (1–50)" value={reservationCount} onChangeText={setReservationCount} keyboardType="number-pad" maxLength={2} />
          <Field label="Date (YYYY-MM-DD)" value={reservationDate} onChangeText={setReservationDate} placeholder="2026-12-31" maxLength={10} autoCapitalize="none" />
          <Field label="Time (24-hour HH:MM)" value={reservationTime} onChangeText={setReservationTime} placeholder="19:00" maxLength={5} autoCapitalize="none" />
          <Field label="Note (optional)" value={reservationNote} onChangeText={setReservationNote} placeholder="Occasion or seating preference" multiline maxLength={500} />
          <Text style={styles.helperText}>Choose the date and time in your device's local time zone. The request is sent as UTC.</Text>
          {message ? <Notice message={message} error={!message.includes("received for")} /> : null}
          <Button title={busy ? "SENDING REQUEST…" : "REQUEST A TABLE"} onPress={submit} disabled={busy} style={styles.reservationButton} />
        </Card>
      )}
      {pending && message ? <Notice message={message} error /> : null}
      <View style={styles.reservationNote}><Text style={styles.cardTitle}>What happens next?</Text><Text style={styles.bodyMuted}>The restaurant team reviews your request and confirms it based on table availability. Please contact the restaurant directly if your visit is soon.</Text></View>
    </View>
  );
}

const styles = StyleSheet.create({
  textDefault: { fontFamily: "DMSansRegular", color: C.cream },
  safeArea: { flex: 1, backgroundColor: C.background },
  appShell: { flex: 1, backgroundColor: C.background },
  keyboardArea: { flex: 1 },
  topBar: { minHeight: 70, paddingHorizontal: 18, flexDirection: "row", alignItems: "center", borderBottomWidth: 1, borderBottomColor: C.border },
  brandMark: { width: 42, height: 42, borderWidth: 1, borderColor: C.gold, borderRadius: 21, alignItems: "center", justifyContent: "center", marginRight: 11 },
  brandMarkText: { color: C.gold, fontFamily: "CormorantSemibold", fontSize: 22 },
  brandTextWrap: { flex: 1 },
  brandName: { color: C.cream, fontSize: 15, letterSpacing: 3, fontFamily: "DMSansBold" },
  brandSub: { color: C.muted, fontSize: 8, letterSpacing: 1.2, fontFamily: "DMSansMedium", marginTop: 3 },
  openBadge: { flexDirection: "row", alignItems: "center", gap: 6, borderWidth: 1, borderColor: C.border, borderRadius: 20, paddingVertical: 6, paddingHorizontal: 8 },
  openDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.green },
  closedDot: { backgroundColor: C.red },
  openBadgeText: { color: C.muted, fontSize: 8, letterSpacing: 0.5, fontWeight: "700" },
  screenContent: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 34 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  bottomNav: { minHeight: 68, flexDirection: "row", alignItems: "center", justifyContent: "space-around", borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.background, paddingBottom: Platform.OS === "android" ? 4 : 0 },
  navButton: { flex: 1, alignItems: "center", justifyContent: "center", gap: 2, minHeight: 58 },
  navIcon: { color: C.muted, fontSize: 20 },
  navLabel: { color: C.muted, fontSize: 10, fontWeight: "600" },
  navActive: { color: C.gold },
  hero: { position: "relative", overflow: "hidden", padding: 21, backgroundColor: C.deep, borderWidth: 1, borderColor: C.border, marginBottom: 23, minHeight: 230, justifyContent: "center" },
  heroArchOuter: { position: "absolute", width: 164, height: 192, top: -43, right: -24, borderWidth: 1, borderColor: C.goldDark, borderTopLeftRadius: 82, borderTopRightRadius: 82, opacity: 0.26 },
  heroArchInner: { position: "absolute", top: 11, left: 11, right: 11, bottom: 0, borderWidth: 1, borderColor: C.copper, borderTopLeftRadius: 68, borderTopRightRadius: 68, opacity: 0.75 },
  heroKicker: { color: C.gold, fontSize: 8, letterSpacing: 1.5, fontFamily: "DMSansBold", maxWidth: 245 },
  heroTitle: { color: C.cream, fontFamily: "CormorantSemibold", fontSize: 35, lineHeight: 38, marginTop: 12, maxWidth: 310 },
  heroCopy: { color: C.muted, fontSize: 12, lineHeight: 18, fontFamily: "DMSansRegular", marginTop: 10, maxWidth: 270 },
  heroButton: { alignSelf: "flex-start", marginTop: 18 },
  menuHeading: { marginBottom: 8 },
  sectionTitleWrap: { marginTop: 10, marginBottom: 13 },
  retryButton: { alignSelf: "flex-start", marginBottom: 13 },
  eyebrow: { color: C.gold, fontSize: 9, letterSpacing: 1.5, fontWeight: "800", marginBottom: 5 },
  sectionTitle: { color: C.cream, fontSize: 26, lineHeight: 30, fontFamily: "CormorantSemibold", marginBottom: 4 },
  bodyMuted: { color: C.muted, fontSize: 12, lineHeight: 18, fontFamily: "DMSansRegular" },
  searchInput: { backgroundColor: C.surface, color: C.cream, borderWidth: 1, borderColor: C.border, minHeight: 46, paddingHorizontal: 14, marginTop: 10, marginBottom: 11, fontSize: 14 },
  chipRow: { gap: 8, paddingBottom: 10, paddingRight: 4 },
  choiceWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  choiceChip: { borderWidth: 1, borderColor: C.border, borderRadius: 22, paddingHorizontal: 13, paddingVertical: 9, backgroundColor: C.surface },
  choiceChipActive: { borderColor: C.gold, backgroundColor: C.gold },
  choiceChipText: { color: C.muted, fontSize: 12, fontWeight: "700" },
  choiceChipTextActive: { color: C.black },
  categorySection: { marginTop: 17 },
  categoryHeading: { flexDirection: "row", alignItems: "baseline", gap: 9, marginBottom: 9, borderBottomWidth: 1, borderBottomColor: C.border, paddingBottom: 8 },
  categoryName: { color: C.cream, fontSize: 22, fontFamily: "CormorantSemibold" },
  hindi: { color: C.muted, fontSize: 13, fontFamily: "MuktaRegular" },
  menuCard: { backgroundColor: "transparent", borderBottomWidth: 1, borderBottomColor: C.border, paddingVertical: 11, marginBottom: 0 },
  itemTopLine: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  itemNames: { flex: 1 },
  itemName: { color: C.cream, fontSize: 15, fontFamily: "DMSansBold" },
  dietary: { color: C.red, borderWidth: 1, borderColor: C.border, alignSelf: "flex-start", paddingHorizontal: 6, paddingVertical: 3, fontSize: 8, fontFamily: "DMSansBold", letterSpacing: 0.4 },
  demoItemTag: { color: C.goldDark, borderWidth: 1, borderColor: C.border, alignSelf: "flex-start", paddingHorizontal: 6, paddingVertical: 3, fontSize: 8, fontFamily: "DMSansBold", letterSpacing: 0.4 },
  vegTag: { color: C.green },
  itemDescription: { color: C.muted, fontSize: 11, lineHeight: 16, marginTop: 6 },
  variantList: { borderTopWidth: 1, borderTopColor: C.border, marginTop: 11 },
  variantRow: { flexDirection: "row", alignItems: "center", minHeight: 49, borderBottomWidth: 1, borderBottomColor: C.border, gap: 7 },
  variantNameWrap: { flex: 1 },
  variantName: { color: C.cream, fontSize: 12, fontFamily: "DMSansMedium" },
  hindiSmall: { color: C.muted, fontSize: 11, fontFamily: "MuktaRegular", marginTop: 1 },
  variantPrice: { color: C.gold, fontSize: 12, fontFamily: "DMSansBold", minWidth: 57, textAlign: "right" },
  addButton: { minWidth: 56, alignItems: "center", paddingVertical: 7, borderWidth: 1, borderColor: C.gold, marginLeft: 3 },
  addButtonText: { color: C.gold, fontSize: 9, fontWeight: "800" },
  card: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 14, marginBottom: 13 },
  cardTitle: { color: C.cream, fontSize: 16, fontWeight: "700", marginBottom: 6 },
  fieldWrap: { marginBottom: 11 },
  fieldLabel: { color: C.muted, fontSize: 11, fontWeight: "700", marginBottom: 6 },
  input: { backgroundColor: C.deep, borderWidth: 1, borderColor: C.border, paddingHorizontal: 11, paddingVertical: 10, color: C.cream, fontFamily: "DMSansRegular", fontSize: 14, minHeight: 43 },
  multilineInput: { minHeight: 76, textAlignVertical: "top" },
  button: { minHeight: 46, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, paddingVertical: 11, backgroundColor: C.gold, borderWidth: 1, borderColor: C.gold },
  buttonSecondary: { backgroundColor: "transparent", borderColor: C.border },
  buttonDanger: { borderColor: C.red },
  buttonDisabled: { opacity: 0.45 },
  buttonPressed: { opacity: 0.75 },
  buttonText: { color: C.black, fontSize: 11, fontFamily: "DMSansBold", letterSpacing: 0.6 },
  buttonSecondaryText: { color: C.cream },
  buttonDangerText: { color: C.red },
  buttonCompact: { minHeight: 37, paddingVertical: 8, paddingHorizontal: 11 },
  cartLine: { flexDirection: "row", alignItems: "center", paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: C.border, gap: 7 },
  cartLineText: { flex: 1 },
  cartItemName: { color: C.cream, fontSize: 13, fontWeight: "700", marginBottom: 4 },
  quantityControl: { flexDirection: "row", alignItems: "center", borderWidth: 1, borderColor: C.border },
  quantityButton: { width: 32, height: 33, alignItems: "center", justifyContent: "center" },
  quantityButtonText: { color: C.gold, fontSize: 20 },
  quantityText: { color: C.cream, fontSize: 12, minWidth: 22, textAlign: "center", fontWeight: "700" },
  quoteRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 6 },
  quoteLabel: { color: C.muted, fontSize: 12 },
  quoteAmount: { color: C.cream, fontSize: 12 },
  quoteDivider: { height: 1, backgroundColor: C.border, marginVertical: 6 },
  quoteTotal: { color: C.gold, fontWeight: "800", fontSize: 14 },
  quoteDisclaimer: { color: C.faint, fontSize: 10, lineHeight: 15, marginTop: 7 },
  inlineLoading: { flexDirection: "row", alignItems: "center", gap: 9, paddingVertical: 5 },
  quoteAfterBusy: { marginTop: 7 },
  paymentNotice: { backgroundColor: C.surfaceRaised, borderLeftWidth: 2, borderLeftColor: C.gold, padding: 12, marginBottom: 13 },
  paymentTitle: { color: C.cream, fontSize: 12, fontWeight: "800", marginBottom: 3 },
  placeOrderButton: { marginTop: 3, marginBottom: 22 },
  notice: { backgroundColor: C.surfaceRaised, padding: 12, borderLeftWidth: 2, borderLeftColor: C.gold, marginBottom: 12 },
  noticeError: { borderLeftColor: C.red },
  noticeText: { color: C.cream, fontSize: 12, lineHeight: 18 },
  noticeErrorText: { color: "#F0B3A2" },
  pendingCard: { backgroundColor: C.surfaceRaised, borderWidth: 1, borderColor: C.goldDark, padding: 14, marginBottom: 14 },
  pendingTitle: { color: C.gold, fontWeight: "800", fontSize: 13, marginBottom: 6 },
  actionRow: { flexDirection: "row", gap: 8, marginTop: 12, flexWrap: "wrap" },
  orderCard: { backgroundColor: C.surface, borderWidth: 1, borderColor: C.border, padding: 14, marginBottom: 12 },
  orderCardHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: C.border },
  orderCode: { color: C.gold, fontSize: 16, fontWeight: "900", letterSpacing: 1 },
  refreshButton: { width: 37, height: 37, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: C.border },
  refreshText: { color: C.gold, fontSize: 22 },
  statusPanel: { paddingVertical: 12 },
  statusEyebrow: { color: C.muted, fontSize: 8, letterSpacing: 1.2, fontWeight: "800" },
  statusText: { color: C.cream, fontSize: 17, fontWeight: "800", marginTop: 4, marginBottom: 4 },
  orderItems: { borderTopWidth: 1, borderBottomWidth: 1, borderColor: C.border, paddingVertical: 9, gap: 4 },
  orderItemLine: { color: C.cream, fontSize: 11 },
  timelineWrap: { paddingVertical: 11 },
  timelineLine: { flexDirection: "row", alignItems: "center", gap: 9, minHeight: 26 },
  timelineDot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1, borderColor: C.faint },
  timelineDotDone: { backgroundColor: C.green, borderColor: C.green },
  timelineLabel: { color: C.faint, fontSize: 11 },
  timelineLabelDone: { color: C.cream },
  cancelledText: { color: C.red, fontSize: 13, fontWeight: "700" },
  orderAction: { alignSelf: "flex-start", marginTop: 3 },
  feedbackBox: { borderTopWidth: 1, borderTopColor: C.border, paddingTop: 13, marginTop: 3 },
  ratingRow: { flexDirection: "row", marginBottom: 10 },
  ratingButton: { paddingRight: 10, paddingVertical: 4 },
  ratingStar: { color: C.faint, fontSize: 27 },
  ratingStarActive: { color: C.gold },
  inlineMessage: { color: C.green, fontSize: 11, lineHeight: 16, marginVertical: 8 },
  reservationButton: { marginTop: 4 },
  helperText: { color: C.faint, fontSize: 10, lineHeight: 15, marginBottom: 12 },
  reservationNote: { padding: 14, borderWidth: 1, borderColor: C.border, marginTop: 4 },
  innerButton: { alignSelf: "flex-start", marginTop: 13 }
});

export default App;

