/**
 * Typed client for the FastAPI backend.
 *
 * Every function keeps the exact call signature the legacy TanStack server
 * functions had (`fn({ data: {...} })`) so route components port over with only
 * an import change. Failures reject with an `Error` carrying the server's
 * message, which is what the UI already displays via `err.message`.
 */

import { clearSession } from "@/lib/session";

/** Origin the browser calls. Empty by default = same origin as the page. */
const API_ORIGIN: string = (
  process.env.NEXT_PUBLIC_API_ORIGIN ?? ""
).replace(/\/$/, "");

type Args<T> = { data: T };

/** Every API call gets a hard deadline so a stalled backend can never leave
 * the UI spinning forever (orders/payments included). */
const DEFAULT_TIMEOUT_MS = 60_000;

// Auth uses the httpOnly `mm_token` cookie (set by the login endpoints
// and sent automatically on same-origin requests) — no token is ever
// read from JS storage or attached by hand.

async function request<T = unknown>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_ORIGIN}${path}`, {
      ...init,
      signal: init?.signal ?? AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers || {}),
      },
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new Error("Request timed out. Please try again.");
    }
    throw new Error("Network error. Please check your connection and try again.");
  }

  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!res.ok) {
    const detail =
      body && typeof body === "object" && typeof (body as { detail?: unknown }).detail === "string"
        ? (body as { detail: string }).detail
        : null;
    // An expired/invalid admin token sends the operator back to the login screen
    // instead of silently failing every save. `clearSession()` also fires the
    // `session-updated` event the header listens to.
    if (
      res.status === 401 &&
      (path.startsWith("/api/admin/") ||
        path.startsWith("/api/orders/") ||
        path.startsWith("/api/payments/") ||
        path.startsWith("/api/whatsapp/"))
    ) {
      if (typeof window !== "undefined") {
        clearSession();
      }
    }
    throw new Error(detail || `Request failed (${res.status})`);
  }

  return body as T;
}

function post<T = unknown>(path: string, data?: unknown): Promise<T> {
  return request<T>(path, {
    method: "POST",
    body: JSON.stringify(data ?? {}),
  });
}

function get<T = unknown>(path: string): Promise<T> {
  return request<T>(path, { method: "GET" });
}

// ----------------------------------------------------------- admin auth

export function validateAdminLogin({ data }: Args<{ adminId: string; password: string }>) {
  return post<{ valid: boolean; error?: string; token?: string }>(
    "/api/admin/login",
    data,
  );
}

// -------------------------------------------------------- customer auth

export function customerLogin({
  data,
}: Args<{
  name: string;
  phone: string;
  community_name?: string | null;
  otp_code?: string;
}>) {
  return post<{
    token?: string;
    phone?: string;
    name?: string;
    community_name?: string | null;
    otp_required?: boolean;
  }>("/api/auth/login", data);
}

export function getMe() {
  return get<{ kind: string | null; phone: string | null }>("/api/auth/me");
}

// ------------------------------------------------- public reads (catalog)
//
// These replace the queries the browser used to run directly against Supabase.

export function getSettings() {
  return get<Record<string, string>>("/api/settings");
}

export function getProducts() {
  return get<ProductRow[]>("/api/products");
}

export function getCategories() {
  return get<CategoryRow[]>("/api/categories");
}

export function getSubcategories() {
  return get<SubcategoryRow[]>("/api/subcategories");
}

export function getCommunities() {
  return get<CommunityRow[]>("/api/communities");
}

export function getBlocks() {
  return get<BlockRow[]>("/api/blocks");
}

export function getOrderHistory({ data }: Args<{ phone: string }>) {
  const qs = encodeURIComponent(data.phone);
  return get<{ orders: OrderHistoryRow[] }>(`/api/orders/history?phone=${qs}`);
}

// ------------------------------------------------------------------ types

export type ProductRow = {
  id: string;
  name: string;
  unit: string;
  price: number;
  image_url: string | null;
  images: string | null;
  active: boolean;
  stock: number | null;
  category: string;
  subcategory: string | null;
  priority: number | null;
  description: string | null;
  created_at?: string;
};

/** Gallery URLs for a product: parsed `images` JSON, else the primary. */
export function productImages(p: {
  image_url?: string | null;
  images?: string | null;
}): string[] {
  try {
    const parsed = p.images ? (JSON.parse(p.images) as unknown) : null;
    if (Array.isArray(parsed)) {
      const urls = parsed.filter(
        (x): x is string => typeof x === "string" && x.length > 0,
      );
      if (urls.length > 0) return urls.slice(0, 3);
    }
  } catch {
    // fall through to the primary image
  }
  return p.image_url ? [p.image_url] : [];
}

export type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  image_url: string | null;
  priority: number | null;
};

export type SubcategoryRow = {
  id: string;
  category_slug: string;
  name: string;
  slug: string;
  priority: number | null;
};

export type CommunityRow = { id: string; name: string };
export type BlockRow = { id: string; community_id: string; name: string };

export type OrderHistoryItem = {
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

export type OrderHistoryRow = {
  id: string;
  order_number: string;
  customer_name: string;
  community_name: string;
  block_name: string;
  flat_no: string;
  total: number;
  status: string;
  payment_status: string;
  created_at: string;
  items: OrderHistoryItem[];
};


// --------------------------------------------------------------- products

export function adminUpdateProduct({ data }: Args<{ id: string; updates: Record<string, unknown> }>) {
  return post<{ success: boolean }>("/api/admin/products/update", data);
}

export function adminDeleteProduct({ data }: Args<{ id: string }>) {
  return post<{ success: boolean }>("/api/admin/products/delete", data);
}

export function adminInsertProduct({ data }: Args<Record<string, unknown>>) {
  return post<{ success: boolean }>("/api/admin/products/insert", data);
}

export function adminRemoveProductImage({
  data,
}: Args<{ productId: string; imageUrl?: string | null }>) {
  return post<{ success: boolean }>("/api/admin/products/remove-image", data);
}

// -------------------------------------------------------------- settings

export function adminUpdateSettings({ data }: Args<{ key: string; value: string }>) {
  return post<{ success: boolean }>("/api/admin/settings/update", data);
}

// ----------------------------------------------------------- communities

export function adminInsertCommunity({ data }: Args<{ name: string }>) {
  return post<{ success: boolean }>("/api/admin/communities/insert", data);
}

export function adminDeleteCommunity({ data }: Args<{ id: string }>) {
  return post<{ success: boolean }>("/api/admin/communities/delete", data);
}

export function adminUpdateCommunity({ data }: Args<{ id: string; name: string }>) {
  return post<{ success: boolean }>("/api/admin/communities/update", data);
}

// ---------------------------------------------------------------- blocks

export function adminInsertBlock({ data }: Args<{ community_id: string; name: string }>) {
  return post<{ success: boolean }>("/api/admin/blocks/insert", data);
}

export function adminUpdateBlock({ data }: Args<{ id: string; name: string }>) {
  return post<{ success: boolean }>("/api/admin/blocks/update", data);
}

export function adminDeleteBlock({ data }: Args<{ id: string }>) {
  return post<{ success: boolean }>("/api/admin/blocks/delete", data);
}

// ------------------------------------------------------------ categories

export function adminInsertCategory({ data }: Args<Record<string, unknown>>) {
  return post<{ success: boolean }>("/api/admin/categories/insert", data);
}

export function adminUpdateCategory({ data }: Args<Record<string, unknown>>) {
  return post<{ success: boolean }>("/api/admin/categories/update", data);
}

export function adminDeleteCategory({ data }: Args<{ id: string }>) {
  return post<{ success: boolean }>("/api/admin/categories/delete", data);
}

// --------------------------------------------------------- subcategories

export function adminInsertSubcategory({ data }: Args<Record<string, unknown>>) {
  return post<{ success: boolean }>("/api/admin/subcategories/insert", data);
}

export function adminUpdateSubcategory({ data }: Args<Record<string, unknown>>) {
  return post<{ success: boolean }>("/api/admin/subcategories/update", data);
}

export function adminDeleteSubcategory({ data }: Args<{ id: string }>) {
  return post<{ success: boolean }>("/api/admin/subcategories/delete", data);
}

// ---------------------------------------------------------------- orders

export function adminDeleteOrder({ data }: Args<{ id: string }>) {
  return post<{ success: boolean }>("/api/admin/orders/delete", data);
}

export function adminDeleteAllOrders({ data }: Args<{ confirm: string }>) {
  return post<{ success: boolean }>("/api/admin/orders/delete-all", data);
}

// ------------------------------------------------------------ admin reads
//
// Orders/order_items carry customer PII, so the admin panel fetches them from
// these authenticated endpoints instead of reading Supabase directly.
//
// Both reads are bounded server-side: `order_items` grows forever, and the
// panel polls both every 10 seconds, so an unbounded dump would ship the whole
// table on each tick. `adminListOrderItems` therefore asks only for the rows
// belonging to the orders it already has — which is exactly what the UI joins
// on anyway.

const MAX_ADMIN_ORDERS = 5000;

export function adminListOrders({ limit }: { limit?: number } = {}) {
  const capped = Math.min(Math.max(Math.trunc(limit ?? 2000), 1), MAX_ADMIN_ORDERS);
  return get<AdminOrderRow[]>(`/api/admin/orders?limit=${capped}`);
}

// One comma-separated UUID is 37 bytes, so a few hundred of them in the query
// string sails past nginx's 8 kB request line and comes back as 414
// (Request-URI Too Large). Batch the ids and join the answers instead; 100 per
// batch is ~3.7 kB of URL, comfortably inside the limit at any order count.
const ORDER_ITEM_BATCH = 100;

export async function adminListOrderItems({ orderIds }: { orderIds: string[] }) {
  if (orderIds.length === 0) return [] as AdminOrderItemRow[];
  const capped = orderIds.slice(0, MAX_ADMIN_ORDERS);
  const batches: Promise<AdminOrderItemRow[]>[] = [];
  for (let i = 0; i < capped.length; i += ORDER_ITEM_BATCH) {
    const csv = capped
      .slice(i, i + ORDER_ITEM_BATCH)
      .map((id) => encodeURIComponent(id))
      .join(",");
    batches.push(get<AdminOrderItemRow[]>(`/api/admin/order-items?order_ids=${csv}`));
  }
  // Bounded concurrency: 20 parallel batch requests at the order cap was
  // a self-inflicted spike on every print/poll.
  const out: AdminOrderItemRow[] = [];
  for (let i = 0; i < batches.length; i += 4) {
    const chunk = await Promise.all(batches.slice(i, i + 4));
    out.push(...chunk.flat());
  }
  return out;
}

export function adminListProducts() {
  return get<AdminProductRow[]>("/api/admin/products");
}

export type AdminDailyStats = {
  date: string;
  new_visitors: number;
  new_logins: number;
  orders: number;
  customers: number;
  visits_without_orders: number;
};

export function adminDailyStats(date: string) {
  return get<AdminDailyStats>(`/api/admin/daily-stats?date=${encodeURIComponent(date)}`);
}

export type AdminCustomerRow = {
  phone: string;
  name: string;
  community_name: string | null;
  first_seen: string;
  last_seen: string;
  order_count: number;
};

export type AdminCustomers = {
  total_logins: number;
  with_orders: number;
  without_orders: number;
  total_orders: number;
  rows: AdminCustomerRow[];
};

export function adminCustomers() {
  return get<AdminCustomers>("/api/admin/customers?limit=2000");
}

export type AdminOrderRow = {
  id: string;
  order_number: string;
  phone: string;
  customer_name: string;
  flat_no: string;
  alt_phone: string | null;
  packing_note: string | null;
  community_id: string | null;
  block_id: string | null;
  community_name: string;
  block_name: string;
  total: number;
  status: string;
  payment_status: string;
  payment_method: string | null;
  email: string | null;
  fulfillment_status: string;
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  created_at: string;
};

export type AdminOrderItemRow = {
  id: string;
  order_id: string;
  product_id: string | null;
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
  created_at: string;
};

export type AdminProductRow = ProductRow & { created_at: string };

// --------------------------------------------------------------- images

export function adminUploadImage({
  data,
}: Args<{ fileName: string; base64: string; contentType: string }>) {
  return post<{ publicUrl: string }>("/api/admin/images/upload", data);
}

export function adminDeleteStorageImage({ data }: Args<{ imageUrl: string }>) {
  return post<{ success: boolean }>("/api/admin/images/delete", data);
}

// ----------------------------------------------------------------- site

export function recordSiteVisitor({
  data,
}: Args<{ visitorId: string; phone?: string | null }>) {
  return post<{ ok: boolean }>("/api/site/visitor", data);
}

export function getSiteVisitorCount() {
  return get<{ count: number }>("/api/site/visitor-count");
}

// --------------------------------------------------------------- orders

type OrderItemInput = {
  product_id: string;
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

type OrderInput = {
  phone: string;
  customer_name: string;
  flat_no: string;
  alt_phone: string | null;
  email: string | null;
  packing_note: string | null;
  community_id: string;
  block_id: string;
  community_name: string;
  block_name: string;
  total: number;
  payment_method?: string | null;
  wallet_otp_code?: string | null;
};

type PaymentInput = {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
};

// ------------------------------------------------------------- payments

export function createRazorpayOrder({
  data,
}: Args<{ amount: number; items: OrderItemInput[]; order: OrderInput; idempotency_key?: string }>) {
  return post<{ orderId: string; amount: number; currency: string; keyId: string }>(
    "/api/payments/create-order",
    data,
  );
}

export function placePaidOrder({
  data,
}: Args<{ order: OrderInput; items: OrderItemInput[]; payment: PaymentInput }>) {
  return post<{ success: boolean; orderNumber: string }>("/api/payments/verify", data);
}

/** Cash on delivery: no Razorpay call, the order is written straight away.
 * Also used for wallet payment (`payment_method: "wallet"` + OTP code). */
export function placeCodOrder({
  data,
}: Args<{
  order: OrderInput;
  items: OrderItemInput[];
  idempotency_key?: string;
  payment_method?: string | null;
  wallet_otp_code?: string | null;
}>) {
  return post<{ success: boolean; orderNumber: string }>("/api/orders/place", data);
}

// ----------------------------------------------------------- wallet

export function walletBalance() {
  return get<{ phone: string; balance: number }>("/api/wallet/balance");
}

export function walletTransactions() {
  return get<{
    transactions: Array<{
      id: string;
      amount: number;
      type: string;
      order_number?: string | null;
      note?: string | null;
      balance_after: number;
      created_at: string;
    }>;
  }>("/api/wallet/transactions");
}

export function walletTopupCreate({
  data,
}: Args<{ amount: number; idempotency_key?: string }>) {
  return post<{ orderId: string; amount: number; currency: string; keyId: string }>(
    "/api/wallet/topup/create-order",
    data,
  );
}

export function walletTopupVerify({
  data,
}: Args<{ razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }>) {
  return post<{ success: boolean; balance: number }>("/api/wallet/topup/verify", data);
}

/** Sends the wallet-spend OTP to the logged-in customer's WhatsApp
 * (AiSensy `wallet_verification` template). The code itself is submitted
 * with the order via placeCodOrder's wallet_otp_code. */
export function walletOtpSend() {
  return post<{ sent: boolean; phone: string }>("/api/wallet/otp/send", {});
}

export function adminWalletCredit({
  data,
}: Args<{ phone: string; amount: number; note?: string }>) {
  return post<{ success: boolean; phone: string; balance: number }>(
    "/api/admin/wallet/credit",
    data,
  );
}

export function adminWalletBalance(phone: string) {
  return get<{ phone: string; balance: number }>(
    `/api/admin/wallet/balance?phone=${encodeURIComponent(phone)}`,
  );
}

// ------------------------------------------------------------- whatsapp

export type WhatsAppSendResult = {
  sent: boolean;
  reason: string;
  detail?: string;
  waLink: string;
  message: string;
};

export function sendOrderWhatsApp({ data }: Args<Record<string, unknown>>) {
  return post<WhatsAppSendResult>("/api/whatsapp/send", data);
}
