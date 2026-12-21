/** Pure helpers shared by admin tabs and print sheets. */

import type { Order, OrderItem } from "@/lib/admin-types";

export function unitCount(unit: string, quantity: number): number {
  if (unit === "piece") return quantity;
  if (unit === "dozen") return quantity * 12;
  if (unit === "tray") return quantity * 30;
  return 0;
}

export const CHART_COLORS = [
  "#e11d48",
  "#2563eb",
  "#16a34a",
  "#f59e0b",
  "#8b5cf6",
  "#06b6d4",
  "#f97316",
  "#ec4899",
];

/* ---------------- Stats ---------------- */

export function categorizeProduct(name: string): "mutton" | "chicken" | "yabe" {
  const n = name.toLowerCase();
  if (n.startsWith("mutton")) return "mutton";
  if (n.startsWith("chicken")) return "chicken";
  return "yabe";
}

export function todayDateString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function formatDDMMYYYY(yyyymmdd: string): string {
  if (!yyyymmdd) return "DD/MM/YYYY";
  const parts = yyyymmdd.split("-");
  if (parts.length !== 3) return "DD/MM/YYYY";
  const [y, m, d] = parts;
  return `${d}/${m}/${y}`;
}

/** True when an ISO date (YYYY-MM-DD) and a timestamp fall on the same local day. */
export function isSameDay(isoDate: string, timestamp: string): boolean {
  if (!isoDate) return true;
  const d = new Date(timestamp);
  const [y, m, dd] = isoDate.split("-").map(Number);
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(dd)) return true;
  return d.toDateString() === new Date(y, m - 1, dd).toDateString();
}

/** Local YYYY-MM-DD. toISOString() is UTC and would shift evening orders back a day. */
export function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Inverse of toISODate; null when the string is empty or malformed. */
export function parseISODate(iso: string): Date | null {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Tally orders per local day, keyed by YYYY-MM-DD. */
export function countOrdersByDay(orders: Order[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const o of orders) {
    const key = toISODate(new Date(o.created_at));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

export const EMPTY_COUNTS = new Map<string, number>();

/**
 * An order settled through Razorpay.
 *
 * Everything else is cash on delivery: the legacy app often left
 * payment_method NULL, and the new checkout writes `cod`, so grouping on
 * payment_status === "paid" is the one rule that covers both eras. The two
 * groups are exact complements — no order can land in both or neither.
 */
export function isPaidOnline(o: Order): boolean {
  return o.payment_status === "paid";
}

/** Rounded rupee total for a set of orders. */
export function sumOf(orders: Order[]): number {
  return Math.round(orders.reduce((s, o) => s + Number(o.total), 0));
}

/** Neutralise spreadsheet formula injection in CSV cells. */
export function csvSafe(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

/** Items subtotal + platform-fee remainder so receipt lines add up to the total. */
export function feeBreakdown(o: Order, oItems: OrderItem[]): { subtotal: number; fee: number } {
  // No item lines (legacy blank order): never present the whole total
  // as "platform fee".
  if (oItems.length === 0) return { subtotal: 0, fee: 0 };
  const subtotal = Math.round(
    oItems.reduce((sum, it) => sum + Number(it.price) * Number(it.quantity), 0),
  );
  const fee = Math.max(0, Math.round(Number(o.total)) - subtotal);
  return { subtotal, fee };
}

/** Split orders into the two payment groups, in a stable order. */
export function splitByPayment(orders: Order[]): { online: Order[]; cash: Order[] } {
  return {
    online: orders.filter(isPaidOnline),
    cash: orders.filter((o) => !isPaidOnline(o)),
  };
}

/** Marks one row as money already taken or money still to collect. */
