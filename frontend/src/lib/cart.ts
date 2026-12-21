export type CartItem = {
  product_id: string;
  name: string;
  unit: string;
  price: number;
  quantity: number;
};
import { getPhone } from "@/lib/session";

const BASE_KEY = "mm_cart";

const UNIT_TO_KG: Record<string, number> = {
  "500g": 0.5,
  "750g": 0.75,
  "1kg": 1,
};

export function unitToKg(unit: string, quantity: number): number {
  if (unit === "1kg") return quantity;
  if (unit === "500g") return quantity * 0.5;
  if (unit === "750g") return quantity * 0.75;
  if (unit === "kg") return quantity;
  if (unit === "piece" || unit === "dozen" || unit === "tray") return 0;
  return quantity;
}

/** Quantity of a cart line expressed in the product's stock unit. */
export function stockQty(
  productUnit: string,
  lineUnit: string,
  quantity: number,
): number {
  if (productUnit === "kg") return unitToKg(lineUnit, quantity);
  return quantity;
}

// Cards re-read the cart on every render; cache the parse keyed by the
// raw storage string so unchanged carts cost one string compare.
let cartCache: { key: string; raw: string; items: CartItem[] } | null = null;

export function getCart(): CartItem[] {
  if (typeof window === "undefined") return [];
  // Clean up legacy shared cart key if present
  if (localStorage.getItem(BASE_KEY)) {
    localStorage.removeItem(BASE_KEY);
  }
  const phone = getPhone();
  if (!phone) return [];
  const key = `${BASE_KEY}_${phone.trim()}`;
  const raw = localStorage.getItem(key) || "[]";
  if (cartCache && cartCache.key === key && cartCache.raw === raw) {
    return cartCache.items;
  }
  try {
    const items = JSON.parse(raw) as CartItem[];
    cartCache = { key, raw, items };
    return items;
  } catch {
    return [];
  }
}

export function saveCart(items: CartItem[]) {
  if (typeof window === "undefined") return;
  const phone = getPhone();
  if (!phone) return;
  const key = `${BASE_KEY}_${phone.trim()}`;
  localStorage.setItem(key, JSON.stringify(items));
  window.dispatchEvent(new Event("cart-updated"));
}

function cartKey(item: { product_id: string; unit: string }) {
  return item.product_id + "|" + item.unit;
}

export function addToCart(item: Omit<CartItem, "quantity">, qty = 1) {
  const phone = getPhone();
  if (!phone) return;
  const cart = getCart();
  const existing = cart.find((c) => c.product_id === item.product_id && c.unit === item.unit);
  if (existing) {
    existing.quantity += qty;
  } else {
    cart.push({ ...item, quantity: qty });
  }
  saveCart(cart);
}

export function updateQty(product_id: string, unit: string, quantity: number) {
  const phone = getPhone();
  if (!phone) return;
  const cart = getCart()
    .map((c) => (cartKey(c) === cartKey({ product_id, unit }) ? { ...c, quantity } : c))
    .filter((c) => c.quantity > 0);
  saveCart(cart);
}

export function removeFromCart(product_id: string, unit: string) {
  const phone = getPhone();
  if (!phone) return;
  saveCart(getCart().filter((c) => cartKey(c) !== cartKey({ product_id, unit })));
}

export function clearCart() {
  saveCart([]);
}

export function cartTotal(items: CartItem[]) {
  return items.reduce((s, i) => s + i.price * i.quantity, 0);
}
