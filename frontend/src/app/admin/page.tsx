"use client";

import { useNavigate } from "@/lib/router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Printer,
  Receipt,
  ChevronLeft,
  ChevronRight,
  BarChart3,
  IndianRupee,
  Power,
  PowerOff,
  Bluetooth,
  ShoppingCart,
  Wallet,
  Megaphone,
  Trash2,
  Download,
  Package,
  Search,
  Loader2,
  Truck,
  X,
} from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { ConfirmProvider, useConfirm } from "@/components/ConfirmProvider";
import { getPhone, getRole } from "@/lib/session";
import {
  isPrinterConnected,
  printReceipt as btPrintReceipt,
  printMultipleReceipts as btPrintMultiple,
  ReceiptData,
} from "@/lib/bt-printer";
import {
  adminUpdateProduct,
  adminDeleteProduct,
  adminInsertProduct,
  adminUpdateSettings,
  adminInsertCommunity,
  adminDeleteCommunity,
  adminUpdateCommunity,
  adminInsertBlock,
  adminDeleteBlock,
  adminUpdateBlock,
  adminInsertCategory,
  adminUpdateCategory,
  adminDeleteCategory,
  adminInsertSubcategory,
  adminUpdateSubcategory,
  adminDeleteSubcategory,
  adminDeleteOrder,
  adminDeleteAllOrders,
  adminUploadImage,
  adminDeleteStorageImage,
  adminListProducts,
  productImages,
  adminDailyStats,
  adminCustomers,
  adminWalletCredit,
  getCategories,
  getSubcategories,
  getCommunities,
  getBlocks,
} from "@/lib/api";
import { usePageTitle } from "@/lib/use-page-title";
import { unitToKg } from "@/lib/cart";
import { computeDeliverySlotLabel, formatDeliveryTime } from "@/lib/delivery-slot";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Block, Category, Community, Order, OrderItem, Product, Subcategory } from "@/lib/admin-types";
import { ORDERS_PER_PAGE } from "@/lib/admin-types";
import { unitCount, categorizeProduct, todayDateString, formatDDMMYYYY, isSameDay, countOrdersByDay, EMPTY_COUNTS, isPaidOnline, sumOf, csvSafe, splitByPayment } from "@/lib/admin-helpers";
import { PaymentBadge, DateCalendarPicker, MonthCalendar, AdminQueryError } from "./shared";
import { useAdminOrderItems, useAdminOrders, useAdminProducts, adminOrderItemsQuery } from "@/lib/admin-data";
import { useSettings } from "@/lib/use-settings";
import { PrintSheet, ThermalSheet, type PrintMode, type PrintScope } from "./print-sheets";
import dynamic from "next/dynamic";
const StatsTab = dynamic(() => import("./stats-tab").then((m) => m.StatsTab), { ssr: false, loading: () => <div className="p-6 text-muted-foreground">Loading stats…</div> });

type Tab =
  | "stats"
  | "orders"
  | "customers"
  | "items"
  | "products"
  | "categories"
  | "subcategories"
  | "communities"
  | "settings";

export default function AdminPage() {
  const navigate = useNavigate();
  usePageTitle("Admin - Manapalle Products");
  const [tab, setTab] = useState<Tab>("orders");
  const [authed, setAuthed] = useState(false);

  useEffect(() => {
    const check = () => {
      const p = getPhone();
      const role = getRole();
      if (!p || role !== "admin") {
        setAuthed(false);
        navigate({ to: "/login" });
      } else {
        setAuthed(true);
      }
    };
    check();
    // api.ts clears the session on any admin 401 and dispatches this —
    // without it, expired sessions silently rendered empty tabs.
    window.addEventListener("session-updated", check);
    return () => window.removeEventListener("session-updated", check);
  }, [navigate]);

  if (!authed) return null;

  return (
    <ConfirmProvider>
      <div className="admin-shell flex h-[100dvh] flex-col overflow-hidden bg-background">
      <AppHeader title="Admin" />
      <main className="flex min-h-0 flex-1 flex-col">
        <div className="no-print mx-auto w-full max-w-6xl shrink-0 px-3 pt-4 sm:px-4 sm:pt-6">
          <div className="flex gap-1 overflow-x-auto border-b sm:gap-2">
            {(
              [
                "stats",
                "orders",
                "customers",
                "items",
                "products",
                "categories",
                "subcategories",
                "communities",
                "settings",
              ] as Tab[]
            ).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`whitespace-nowrap px-3 py-2.5 text-sm font-medium capitalize transition sm:px-5 sm:py-3 sm:text-base ${
                  tab === t
                    ? "border-b-2 border-primary text-primary"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className="admin-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="mx-auto w-full max-w-6xl px-3 py-4 sm:px-4 sm:py-6">
            {tab === "stats" && <StatsTab />}
            {tab === "orders" && <OrdersTab />}
            {tab === "customers" && <CustomersTab />}
            {tab === "items" && <ItemSalesTab />}
            {tab === "products" && <ProductsTab />}
            {tab === "categories" && <CategoriesTab />}
            {tab === "subcategories" && <SubcategoriesTab />}
            {tab === "communities" && <CommunitiesTab />}
            {tab === "settings" && <SettingsTab />}
          </div>
        </div>
      </main>
      </div>
    </ConfirmProvider>
  );
}

type CategoryFilter = "all" | "mutton" | "chicken" | "yabe";

type ItemStat = {
  name: string;
  unit: string;
  qty: number;
  kgSold: number;
  pcsSold: number;
  revenue: number;
  orderCount: number;
  currentStock: number | null;
};

function CustomersTab() {
  const [search, setSearch] = useState("");
  const { data, isLoading, error, refetch: refetchCustomers } = useQuery({
    queryKey: ["admin", "customers"],
    queryFn: () => adminCustomers(),
    staleTime: 60_000,
  });
  // The day-wise numbers live here now (moved from Stats): pick a date to
  // see that day's new visitors, orders and visits-without-order.
  const [custDate, setCustDate] = useState(() => todayDateString());
  const { data: dailyStats } = useQuery({
    queryKey: ["admin", "daily_stats", custDate],
    queryFn: () => adminDailyStats(custDate),
    staleTime: 60_000,
  });

  const rows = (data?.rows ?? []).filter((r) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      r.name.toLowerCase().includes(q) ||
      r.phone.includes(q) ||
      (r.community_name || "").toLowerCase().includes(q)
    );
  });

  // CSV of the currently visible list (respects the search box), same
  // blob-download pattern as the Orders tab CSV export.
  const downloadCustomersCsv = () => {
    if (rows.length === 0) return;
    const esc = (v: string) => `"${csvSafe(v).replace(/"/g, '""')}"`;
    const lines = [
      ["#", "Name", "Mobile", "Community", "Status", "Orders", "First login", "Last login"].join(","),
      ...rows.map((r, idx) =>
        [
          String(idx + 1),
          esc(r.name),
          csvSafe(r.phone),
          esc(r.community_name || ""),
          r.order_count > 0 ? "Ordered" : "Not ordered",
          String(r.order_count),
          new Date(r.first_seen).toLocaleDateString("en-IN"),
          new Date(r.last_seen).toLocaleDateString("en-IN"),
        ].join(","),
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `customers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      {error && (
        <AdminQueryError
          message={error.message || "Please try again."}
          onRetry={() => void refetchCustomers()}
        />
      )}
      {/* One specific day: pick a date to see that day's visits and orders */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-muted-foreground sm:text-base">
            For date
          </span>
          <input
            type="date"
            value={custDate}
            onChange={(e) => {
              if (e.target.value) setCustDate(e.target.value);
            }}
            aria-label="Customers date"
            className="rounded-lg border bg-background px-3 py-2 text-sm font-medium text-foreground outline-none focus:ring-2 focus:ring-primary sm:text-base"
          />
          <button
            onClick={() => setCustDate(todayDateString())}
            className="rounded-lg border bg-background px-3 py-2 text-sm font-medium transition hover:bg-muted active:scale-[0.98] sm:text-base"
          >
            Today
          </button>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div>
            <div className="text-xs text-muted-foreground sm:text-sm">New visitors</div>
            <div className="mt-1 text-2xl font-bold sm:text-3xl">
              {dailyStats?.new_visitors ?? "…"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground sm:text-sm">New logins</div>
            <div className="mt-1 text-2xl font-bold sm:text-3xl">
              {dailyStats?.new_logins ?? "…"}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground sm:text-sm">Total orders</div>
            <div className="mt-1 text-2xl font-bold sm:text-3xl">
              {dailyStats?.orders ?? "…"}
            </div>
          </div>
          <div>
            <div className="text-xs font-semibold text-primary sm:text-sm">
              Visits without order
            </div>
            <div className="mt-1 text-2xl font-extrabold text-primary sm:text-3xl">
              {dailyStats?.visits_without_orders ?? "…"}
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground sm:text-sm">
          New visitors/logins = first time that day. Visits without order =
          new visitors minus customers who ordered that day (
          {dailyStats?.customers ?? 0} customers ordered).
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border bg-card p-4">
          <div className="text-sm text-muted-foreground">Total logins</div>
          <div className="mt-1 text-2xl font-bold">{data?.total_logins ?? "…"}</div>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="text-sm text-muted-foreground">Ordered</div>
          <div className="mt-1 text-2xl font-bold">{data?.with_orders ?? "…"}</div>
        </div>
        <div className="rounded-xl border bg-primary/10 p-4 ring-2 ring-primary">
          <div className="text-sm font-semibold text-primary">Not ordered</div>
          <div className="mt-1 text-2xl font-extrabold text-primary">
            {data?.without_orders ?? "…"}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <div className="text-sm text-muted-foreground">Total orders</div>
          <div className="mt-1 text-2xl font-bold">{data?.total_orders ?? "…"}</div>
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        Everyone who logged in with their name and mobile number — buyers
        (badged with their order count) and people who have not ordered yet.
        Login recording starts from this deploy — logins before it were not
        saved.
      </p>

      <div className="flex gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name or mobile number…"
          className="min-w-0 flex-1 rounded-xl border bg-card px-4 py-3 text-sm shadow-sm outline-none focus:ring-2 focus:ring-primary sm:text-base"
        />
        <button
          onClick={downloadCustomersCsv}
          disabled={rows.length === 0 || isLoading}
          className="flex shrink-0 items-center gap-1.5 rounded-xl bg-[#145B42] px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-[#0e4634] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50 sm:text-base"
        >
          <Download className="h-4 w-4" /> Download CSV
        </button>
      </div>

      {error ? (
        <p className="text-sm text-red-600">
          Failed to load customers: {(error as Error).message}
        </p>
      ) : isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="animate-pulse rounded-lg border bg-card p-4">
              <div className="h-4 w-1/3 rounded bg-muted" />
              <div className="mt-2 h-3 w-1/2 rounded bg-muted" />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-center text-sm text-muted-foreground sm:text-base">
          {search.trim()
            ? "No one matches that search."
            : "No logins recorded yet."}
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card">
          {rows.map((r) => (
            <div
              key={r.phone}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b px-4 py-3 last:border-b-0"
            >
              <div className="min-w-0">
                <div className="truncate font-semibold">{r.name}</div>
                <div className="mt-1">
                  {r.order_count > 0 ? (
                    <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-bold text-green-800 dark:bg-green-950 dark:text-green-300">
                      Ordered · {r.order_count} order{r.order_count !== 1 ? "s" : ""}
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                      Not ordered
                    </span>
                  )}
                </div>
                <div className="mt-1 text-sm text-muted-foreground">
                  First login: {new Date(r.first_seen).toLocaleDateString()}
                </div>
                <div className="text-sm text-muted-foreground">
                  Community: {r.community_name || "—"}
                </div>
              </div>
              <div className="flex flex-col items-end gap-1.5 text-right">
                <div className="font-mono font-bold text-primary">{r.phone}</div>
                <div className="text-sm text-muted-foreground">
                  Last login: {new Date(r.last_seen).toLocaleDateString()}
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      const entered = window.prompt(
                        `Add wallet money for ${r.name} (${r.phone})\nEnter amount in ₹:`,
                      );
                      if (entered == null) return;
                      const amount = Number(entered);
                      if (!Number.isFinite(amount) || amount <= 0) {
                        alert("Please enter a valid amount greater than 0.");
                        return;
                      }
                      try {
                        const res = await adminWalletCredit({
                          data: { phone: r.phone, amount, note: "Admin credit" },
                        });
                        alert(
                          `₹${Math.round(amount)} added to ${r.name}'s wallet. New balance: ₹${Math.round(res.balance)}.`,
                        );
                      } catch (err) {
                        alert(
                          "Wallet credit failed: " +
                            (err instanceof Error ? err.message : "Unknown error"),
                        );
                      }
                    }}
                    className="rounded-lg bg-primary px-2.5 py-1 text-xs font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98]"
                  >
                    Add Wallet Money
                  </button>
                  <a
                    href={`https://wa.me/91${r.phone.replace(/\D/g, "").slice(-10)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg bg-[#25D366] px-2.5 py-1 text-xs font-semibold text-white transition hover:brightness-95 active:scale-[0.98]"
                  >
                    WhatsApp
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ItemSalesTab() {
  const [selectedDate, setSelectedDate] = useState<string>(todayDateString());
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [sortBy, setSortBy] = useState<"revenue" | "quantity">("revenue");

  const {
    data: orders = [],
    isLoading: loadingOrders,
    error: ordersError,
    refetch: refetchOrders,
  } = useAdminOrders();
  const {
    data: items = [],
    isLoading: loadingItems,
    error: itemsError,
    refetch: refetchItems,
  } = useAdminOrderItems(orders);
  const {
    data: products = [],
    isLoading: loadingProducts,
    error: productsError,
    refetch: refetchProducts,
  } = useAdminProducts();

  if (ordersError || itemsError || productsError) {
    return (
      <AdminQueryError
        message={(ordersError || itemsError || productsError)?.message || "Please try again."}
        onRetry={() => { void refetchOrders(); void refetchItems(); void refetchProducts(); }}
      />
    );
  }

  if (loadingOrders || loadingItems || loadingProducts)
    return (
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="animate-pulse rounded-lg border bg-card p-4">
            <div className="h-4 w-1/3 rounded bg-muted" />
            <div className="mt-2 h-3 w-1/2 rounded bg-muted" />
          </div>
        ))}
      </div>
    );

  // Filter orders by selected date
  const filteredOrderIds = new Set(
    orders
      .filter((o) => {
        if (!selectedDate) return true;
        const d = new Date(o.created_at);
        const [y, m, dd] = selectedDate.split("-").map(Number);
        const sel = new Date(y, m - 1, dd);
        return d.toDateString() === sel.toDateString();
      })
      .map((o) => o.id),
  );

  const filteredItems = items.filter((i) => filteredOrderIds.has(i.order_id));

  // Get current stock from products (by id — names can collide/rename)
  const productStockMap = new Map<string, number | null>();
  products.forEach((p) => productStockMap.set(p.id, p.stock ?? null));

  // Aggregate by product + unit; orderCount counts DISTINCT orders,
  // not item lines (a 2-line order used to count twice).
  const productMap = new Map<string, ItemStat>();
  const orderSets = new Map<string, Set<string>>();
  filteredItems.forEach((it) => {
    const key = `${it.product_id ?? it.product_name}|${it.unit}`;
    const amt = Number(it.price) * Number(it.quantity);
    const kg = unitToKg(it.unit, it.quantity);
    const pcs = unitCount(it.unit, it.quantity);
    const seen = orderSets.get(key) ?? new Set<string>();
    seen.add(it.order_id);
    orderSets.set(key, seen);
    const existing = productMap.get(key);
    if (existing) {
      existing.qty += it.quantity;
      existing.kgSold += kg;
      existing.pcsSold += pcs;
      existing.revenue += amt;
      existing.orderCount = seen.size;
    } else {
      productMap.set(key, {
        name: it.product_name,
        unit: it.unit,
        qty: it.quantity,
        kgSold: kg,
        pcsSold: pcs,
        revenue: amt,
        orderCount: seen.size,
        currentStock: it.product_id ? (productStockMap.get(it.product_id) ?? null) : null,
      });
    }
  });

  const allProductStats = Array.from(productMap.values());
  allProductStats.sort((a, b) =>
    sortBy === "revenue" ? b.revenue - a.revenue : b.kgSold - a.kgSold,
  );

  // Split by category
  const muttonStats = allProductStats.filter((p) => categorizeProduct(p.name) === "mutton");
  const chickenStats = allProductStats.filter((p) => categorizeProduct(p.name) === "chicken");
  const otherStats = allProductStats.filter((p) => categorizeProduct(p.name) === "yabe");

  const visibleStats =
    category === "all"
      ? allProductStats
      : category === "mutton"
        ? muttonStats
        : category === "chicken"
          ? chickenStats
          : otherStats;

  const totalRevenue = visibleStats.reduce((s, p) => s + p.revenue, 0);
  const totalKg = visibleStats.reduce((s, p) => s + p.kgSold, 0);
  const totalPcs = visibleStats.reduce((s, p) => s + p.pcsSold, 0);

  const muttonRevenue = muttonStats.reduce((s, p) => s + p.revenue, 0);
  const chickenRevenue = chickenStats.reduce((s, p) => s + p.revenue, 0);
  const otherRevenue = otherStats.reduce((s, p) => s + p.revenue, 0);

  const muttonKg = muttonStats.reduce((s, p) => s + p.kgSold, 0);
  const chickenKg = chickenStats.reduce((s, p) => s + p.kgSold, 0);
  const otherKg = otherStats.reduce((s, p) => s + p.kgSold, 0);

  const muttonPcs = muttonStats.reduce((s, p) => s + p.pcsSold, 0);
  const chickenPcs = chickenStats.reduce((s, p) => s + p.pcsSold, 0);
  const otherPcs = otherStats.reduce((s, p) => s + p.pcsSold, 0);

  // Top 10 for chart
  const chartData = visibleStats.slice(0, 10).map((p) => ({
    name: p.name.length > 18 ? p.name.slice(0, 18) + "..." : p.name,
    revenue: Math.round(p.revenue),
    kgSold: Number(p.kgSold.toFixed(1)),
  }));

  function renderTable(stats: ItemStat[], title: string, color: string) {
    const tRevenue = stats.reduce((s, p) => s + p.revenue, 0);
    const tKg = stats.reduce((s, p) => s + p.kgSold, 0);
    const tPcs = stats.reduce((s, p) => s + p.pcsSold, 0);
    const totalOrders = stats.reduce((s, p) => s + p.orderCount, 0);

    if (stats.length === 0) {
      return (
        <div className="rounded-xl border bg-card p-6">
          <h3 className={`mb-4 text-lg font-semibold ${color}`}>{title}</h3>
          <p className="text-sm text-muted-foreground">No sales data.</p>
        </div>
      );
    }

    // Mobile card view
    const mobileCards = (
      <div className="space-y-3 md:hidden">
        {stats.map((ps, idx) => (
          <div key={ps.name} className="rounded-xl border bg-card p-4">
            <div className="flex items-start justify-between gap-3 mb-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-muted-foreground">#{idx + 1}</span>
                  <span className="font-semibold text-base truncate">{ps.name}</span>
                </div>
                <div className="mt-1 flex flex-wrap gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted font-medium">
                    {ps.unit}
                  </span>
                  {ps.currentStock != null && (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-medium ${
                        ps.currentStock <= 0
                          ? "bg-red-100 text-red-700"
                          : "bg-green-100 text-green-700"
                      }`}
                    >
                      Stock: {ps.currentStock}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 mb-3">
              <div className="rounded-lg bg-primary/5 p-3 text-center">
                <div className="text-[10px] font-medium text-primary uppercase tracking-wider">
                  Kg Sold
                </div>
                <div className="text-lg font-bold text-primary">
                  {ps.kgSold % 1 === 0 ? ps.kgSold.toFixed(0) : ps.kgSold.toFixed(1)}
                </div>
              </div>
              <div className="rounded-lg bg-amber-50 p-3 text-center">
                <div className="text-[10px] font-medium text-amber-700 uppercase tracking-wider">
                  Pieces
                </div>
                <div className="text-lg font-bold text-amber-700">{ps.pcsSold || "-"}</div>
              </div>
              <div className="rounded-lg bg-green-50 p-3 text-center">
                <div className="text-[10px] font-medium text-green-700 uppercase tracking-wider">
                  Orders
                </div>
                <div className="text-lg font-bold text-green-700">{ps.orderCount}</div>
              </div>
            </div>

            <div className="rounded-lg bg-muted/50 p-3">
              <div className="flex justify-between items-center">
                <span className="text-sm font-medium text-muted-foreground">Revenue</span>
                <span className="text-lg font-bold text-primary">INR {Math.round(ps.revenue)}</span>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Avg: INR{" "}
                {ps.kgSold > 0
                  ? Math.round(ps.revenue / ps.kgSold)
                  : Math.round(ps.revenue / Math.max(ps.pcsSold, 1))}
                /kg
              </div>
            </div>
          </div>
        ))}
      </div>
    );

    // Desktop table view
    const desktopTable = (
      <div className="hidden overflow-x-auto rounded-xl border bg-card md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted text-left">
            <tr>
              <th className="p-2">#</th>
              <th className="p-2">Product</th>
              <th className="p-2">Unit</th>
              <th className="p-2 text-right">Kg Sold</th>
              <th className="p-2 text-right">Pcs</th>
              <th className="p-2 text-right">Orders</th>
              <th className="p-2 text-right">Revenue</th>
              <th className="p-2 text-right">Avg Price</th>
              <th className="p-2 text-right">Stock Left</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((ps, idx) => (
              <tr key={ps.name} className="border-t">
                <td className="p-2 text-muted-foreground">{idx + 1}</td>
                <td className="p-2 font-medium">{ps.name}</td>
                <td className="p-2 capitalize">{ps.unit}</td>
                <td className="p-2 text-right font-medium">
                  {ps.kgSold % 1 === 0 ? ps.kgSold.toFixed(0) : ps.kgSold.toFixed(1)}
                </td>
                <td className="p-2 text-right">{ps.pcsSold || "-"}</td>
                <td className="p-2 text-right">{ps.orderCount}</td>
                <td className="p-2 text-right font-bold text-primary">
                  INR {Math.round(ps.revenue)}
                </td>
                <td className="p-2 text-right">
                  INR{" "}
                  {ps.kgSold > 0
                    ? Math.round(ps.revenue / ps.kgSold)
                    : Math.round(ps.revenue / Math.max(ps.pcsSold, 1))}
                  /kg
                </td>
                <td className="p-2 text-right">
                  {ps.currentStock != null ? (
                    <span
                      className={ps.currentStock <= 0 ? "font-bold text-red-500" : "text-green-600"}
                    >
                      {ps.currentStock}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">-</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 bg-muted font-bold">
              <td className="p-2" colSpan={3}>
                Total
              </td>
              <td className="p-2 text-right">{tKg % 1 === 0 ? tKg.toFixed(0) : tKg.toFixed(1)}</td>
              <td className="p-2 text-right">{tPcs || "-"}</td>
              <td className="p-2 text-right">{totalOrders}</td>
              <td className="p-2 text-right text-primary">INR {Math.round(tRevenue)}</td>
              <td className="p-2 text-right">-</td>
              <td className="p-2"></td>
            </tr>
          </tfoot>
        </table>
      </div>
    );

    return (
      <div className="rounded-xl border bg-card p-6">
        <h3 className={`mb-4 text-lg font-semibold ${color}`}>{title}</h3>
        {mobileCards}
        {desktopTable}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <DateCalendarPicker value={selectedDate} onChange={setSelectedDate} />
        <div className="flex gap-1 rounded-xl border bg-card p-1">
          {[
            { value: "all" as CategoryFilter, label: "All" },
            { value: "mutton" as CategoryFilter, label: "Mutton" },
            { value: "chicken" as CategoryFilter, label: "Chicken" },
            { value: "yabe" as CategoryFilter, label: "yabe" },
          ].map((c) => (
            <button
              key={c.value}
              onClick={() => setCategory(c.value)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                category === c.value
                  ? c.value === "mutton"
                    ? "bg-red-600 text-white"
                    : c.value === "chicken"
                      ? "bg-amber-500 text-white"
                      : "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1 rounded-xl border bg-card p-1">
          <button
            onClick={() => setSortBy("revenue")}
            className={`flex items-center gap-1 rounded-lg px-4 py-2 text-sm font-medium transition ${
              sortBy === "revenue"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <IndianRupee className="h-3.5 w-3.5" /> Revenue
          </button>
          <button
            onClick={() => setSortBy("quantity")}
            className={`flex items-center gap-1 rounded-lg px-4 py-2 text-sm font-medium transition ${
              sortBy === "quantity"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Package className="h-3.5 w-3.5" /> Kg Sold
          </button>
        </div>
      </div>

      {/* Category Summary Cards */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3">
        <div
          className={`rounded-xl border-2 p-4 sm:p-6 cursor-pointer transition ${category === "mutton" ? "border-red-500 bg-red-50" : "border-border bg-card hover:border-red-300"}`}
          onClick={() => setCategory(category === "mutton" ? "all" : "mutton")}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-red-600 sm:text-base">Mutton</span>
            <span className="text-[11px] text-muted-foreground">{muttonStats.length} products</span>
          </div>
          <div className="mt-2 break-all text-xl font-bold text-red-600 sm:text-2xl">
            INR {Math.round(muttonRevenue)}
          </div>
          <div className="text-xs text-muted-foreground sm:text-sm">
            {muttonKg > 0 && (
              <>{muttonKg % 1 === 0 ? muttonKg.toFixed(0) : muttonKg.toFixed(1)} kg</>
            )}
            {muttonKg > 0 && muttonPcs > 0 && <span className="mx-1">/</span>}
            {muttonPcs > 0 && <>{muttonPcs} pcs</>}
            {muttonKg === 0 && muttonPcs === 0 && "0 sold"}
          </div>
        </div>
        <div
          className={`rounded-xl border-2 p-4 sm:p-6 cursor-pointer transition ${category === "chicken" ? "border-amber-500 bg-amber-50" : "border-border bg-card hover:border-amber-300"}`}
          onClick={() => setCategory(category === "chicken" ? "all" : "chicken")}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-amber-600 sm:text-base">Chicken</span>
            <span className="text-[11px] text-muted-foreground">{chickenStats.length} products</span>
          </div>
          <div className="mt-2 break-all text-xl font-bold text-amber-600 sm:text-2xl">
            INR {Math.round(chickenRevenue)}
          </div>
          <div className="text-xs text-muted-foreground sm:text-sm">
            {chickenKg > 0 && (
              <>{chickenKg % 1 === 0 ? chickenKg.toFixed(0) : chickenKg.toFixed(1)} kg</>
            )}
            {chickenKg > 0 && chickenPcs > 0 && <span className="mx-1">/</span>}
            {chickenPcs > 0 && <>{chickenPcs} pcs</>}
            {chickenKg === 0 && chickenPcs === 0 && "0 sold"}
          </div>
        </div>
        <div
          className={`rounded-xl border-2 p-4 sm:p-6 cursor-pointer transition ${category === "yabe" ? "border-blue-500 bg-blue-50" : "border-border bg-card hover:border-blue-300"}`}
          onClick={() => setCategory(category === "yabe" ? "all" : "yabe")}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-blue-600 sm:text-base">Other</span>
            <span className="text-[11px] text-muted-foreground">{otherStats.length} products</span>
          </div>
          <div className="mt-2 break-all text-xl font-bold text-blue-600 sm:text-2xl">
            INR {Math.round(otherRevenue)}
          </div>
          <div className="text-xs text-muted-foreground sm:text-sm">
            {otherKg > 0 && <>{otherKg % 1 === 0 ? otherKg.toFixed(0) : otherKg.toFixed(1)} kg</>}
            {otherKg > 0 && otherPcs > 0 && <span className="mx-1">/</span>}
            {otherPcs > 0 && <>{otherPcs} pcs</>}
            {otherKg === 0 && otherPcs === 0 && "0 sold"}
          </div>
        </div>
      </div>

      {/* Overall Summary */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            <Package className="h-5 w-5 shrink-0" /> Kg Sold
          </div>
          <div className="mt-2 text-2xl font-bold sm:text-3xl">
            {totalKg % 1 === 0 ? totalKg.toFixed(0) : totalKg.toFixed(1)}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            <Package className="h-5 w-5 shrink-0" /> Pcs Sold
          </div>
          <div className="mt-2 text-2xl font-bold sm:text-3xl">{totalPcs}</div>
        </div>
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            <IndianRupee className="h-5 w-5 shrink-0" /> Total Revenue
          </div>
          <div className="mt-2 break-all text-2xl font-bold sm:text-3xl">
            INR {Math.round(totalRevenue)}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            <BarChart3 className="h-5 w-5 shrink-0" /> Unique Products
          </div>
          <div className="mt-2 text-2xl font-bold sm:text-3xl">{visibleStats.length}</div>
        </div>
      </div>

      {/* Bar Chart */}
      {chartData.length > 0 && (
        <div className="rounded-xl border bg-card p-6">
          <h3 className="mb-4 text-lg font-semibold">
            {category === "all" ? "All" : category.charAt(0).toUpperCase() + category.slice(1)} —
            Top Products by {sortBy === "revenue" ? "Revenue" : "Quantity"}
          </h3>
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                <XAxis type="number" tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={150} />
                <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e5e7eb" }} />
                <Bar
                  dataKey={sortBy === "revenue" ? "revenue" : "kgSold"}
                  fill={
                    category === "mutton"
                      ? "#e11d48"
                      : category === "chicken"
                        ? "#f59e0b"
                        : "#2563eb"
                  }
                  radius={[0, 6, 6, 0]}
                  name={sortBy === "revenue" ? "Revenue (INR)" : "Kg Sold"}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Tables — show split or combined */}
      {category === "all" ? (
        <>
          {muttonStats.length > 0 && renderTable(muttonStats, "Mutton Items", "text-red-600")}
          {chickenStats.length > 0 && renderTable(chickenStats, "Chicken Items", "text-amber-600")}
          {otherStats.length > 0 && renderTable(otherStats, "Other Items", "text-blue-600")}
        </>
      ) : (
        renderTable(
          visibleStats,
          `${category.charAt(0).toUpperCase() + category.slice(1)} Items`,
          "",
        )
      )}
    </div>
  );
}

/* ---------------- Orders ---------------- */
function OrdersTab() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string>("");
  const [printMode, setPrintMode] = useState<PrintMode>("a4");
  const [printScope, setPrintScope] = useState<PrintScope>(null);
  // Frozen copy of exactly what was on screen at print-click time, so a
  // 10s poll landing mid-print can never swap orders/items under the sheets.
  const [printSnap, setPrintSnap] = useState<{ orders: Order[]; items: OrderItem[]; title: string } | null>(null);
  const [page, setPage] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string>(todayDateString());
  // "all" keeps the day's whole list; the other two isolate one payment kind.
  const [paymentFilter, setPaymentFilter] = useState<"all" | "online" | "cash">("all");
  const [newOrderAlert, setNewOrderAlert] = useState<Order | null>(null);
  const { data: settings = {} } = useSettings();
  const ordersOpen = settings.orders_open !== "false";
  const isMaintenance = settings.maintenance_mode === "true";

  const toggleOrdersOpen = async () => {
    const newValue = ordersOpen ? "false" : "true";
    await adminUpdateSettings({ data: { key: "orders_open", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const toggleMaintenance = async () => {
    const newValue = isMaintenance ? "false" : "true";
    await adminUpdateSettings({ data: { key: "maintenance_mode", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const {
    data: communities = [],
    isLoading: loadingCommunities,
    error: communitiesError,
    refetch: refetchCommunities,
  } = useQuery<Community[]>({
    queryKey: ["admin", "communities"],
    queryFn: async () => (await getCommunities()) as Community[],
    staleTime: 60_000,
  });

  const {
    data: allOrders = [],
    isLoading: loadingOrders,
    error: ordersError,
    refetch: refetchOrders,
  } = useAdminOrders({ staleTime: 30_000, refetchInterval: 10_000 });
  const {
    data: items = [],
    isLoading: loadingItems,
    error: itemsError,
    refetch: refetchItems,
  } = useAdminOrderItems(allOrders, { staleTime: 30_000 });
  const orderItemsKey = adminOrderItemsQuery(allOrders).queryKey;
  const fetchOrderItems = adminOrderItemsQuery(allOrders).queryFn;

  // Buzzer sound for new orders - try Web Audio API, fallback to HTMLAudioElement
  const audioCtxRef = useRef<AudioContext | null>(null);
  const upiIdForPrintRef = useRef("");
  const buzzerBufferRef = useRef<AudioBuffer | null>(null);
  const fallbackAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const initAudio = async () => {
      try {
        const resp = await fetch("/buzzer.mp3");
        const buf = await resp.arrayBuffer();
        const ACtor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (ACtor) {
          const ctx = new ACtor();
          audioCtxRef.current = ctx;
          ctx
            .decodeAudioData(buf)
            .then((audioBuf) => {
              buzzerBufferRef.current = audioBuf;
            })
            .catch(() => {});
        }
        const fallback = new Audio("/buzzer.mp3");
        fallback.load();
        fallbackAudioRef.current = fallback;
      } catch {
        const fallback = new Audio("/buzzer.mp3");
        fallback.load();
        fallbackAudioRef.current = fallback;
      }
    };
    initAudio();
    // Keep AudioContext unlocked on any user interaction
    const unlock = () => {
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {});
    };
    document.addEventListener("click", unlock);
    document.addEventListener("touchstart", unlock);
    return () => {
      document.removeEventListener("click", unlock);
      document.removeEventListener("touchstart", unlock);
      audioCtxRef.current?.close().catch(() => {});
      audioCtxRef.current = null;
      fallbackAudioRef.current?.pause();
      fallbackAudioRef.current = null;
    };
  }, []);

  const playBuzzer = useCallback(() => {
    const ctx = audioCtxRef.current;
    const buf = buzzerBufferRef.current;
    if (ctx && buf && ctx.state !== "closed") {
      if (ctx.state === "suspended") {
        ctx
          .resume()
          .then(() => {
            try {
              const source = ctx.createBufferSource();
              source.buffer = buf;
              source.connect(ctx.destination);
              source.start(0);
            } catch {
              // fallback below
            }
          })
          .catch(() => {});
        return;
      }
      const source = ctx.createBufferSource();
      source.buffer = buf;
      source.connect(ctx.destination);
      source.start(0);
      return;
    }
    const fb = fallbackAudioRef.current;
    if (fb) {
      fb.currentTime = 0;
      fb.play().catch(() => {});
    }
    if (navigator.vibrate) navigator.vibrate(200);
  }, []);

  // Supabase Realtime is gone — poll instead.
  //
  // The orders query above refetches every 10s; this effect diffs the result
  // against what we last saw so the buzzer still fires for a genuinely new
  // order (or one whose payment just flipped to "paid") without alerting on
  // every poll.
  //
  // Seeding must wait for the first real snapshot: `allOrders` starts as []
  // while loading, and seeding on that would make the whole order history
  // look "new" the moment it arrived.
  const seenOrdersRef = useRef<Map<string, string> | null>(null);
  const alertTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
  }, []);

  useEffect(() => {
    if (loadingOrders) return;

    const previous = seenOrdersRef.current;
    if (previous === null) {
      seenOrdersRef.current = new Map(allOrders.map((o) => [o.id, o.payment_status]));
      return;
    }

    let buzzed = false;
    for (const order of allOrders) {
      const before = previous.get(order.id);
      const isReal =
        order.payment_status === "paid" || order.payment_status === "unpaid";
      if (!isReal) continue;

      const isNew = before === undefined;
      const justPaid = before !== undefined && before !== "paid" && order.payment_status === "paid";
      if (isNew || justPaid) {
        if (!buzzed) {
          playBuzzer();
          buzzed = true;
        }
        setNewOrderAlert(order);
        if (alertTimerRef.current) clearTimeout(alertTimerRef.current);
        alertTimerRef.current = setTimeout(() => setNewOrderAlert(null), 5000);
      }
    }
    seenOrdersRef.current = new Map(allOrders.map((o) => [o.id, o.payment_status]));
  }, [allOrders, loadingOrders, playBuzzer]);

  const isLoading = loadingCommunities || loadingOrders || loadingItems;

  // Refetch order items right before printing: a just-paid online order
  // can land in the orders poll a beat before its items query refetch
  // finishes, which printed receipts with blank item lines. Returns the
  // freshest cached items (falls back to what's already loaded).
  const freshItems = async (): Promise<OrderItem[]> => {
    try {
      // Exact current key + forced refetch; returns the fresh data
      // directly (guessing getQueriesData()[0] can hit a stale entry
      // left by an older orders snapshot).
      return await queryClient.fetchQuery({
        queryKey: orderItemsKey,
        queryFn: fetchOrderItems,
        staleTime: 0,
      });
    } catch {
      return items;
    }
  };

  const computePrintSnap = (scope: PrintScope, snapItems: OrderItem[]) => {
    if (!scope) return null;
    let orders: Order[] = [];
    let title = "";
    if (scope.kind === "community") {
      orders = allOrders.filter(
        (o) => isSameDay(scope.date, o.created_at) && o.community_name === scope.communityName,
      );
      title = `${scope.communityName} \u00b7 ${formatDDMMYYYY(scope.date)}`;
    } else if (scope.kind === "block") {
      orders = allOrders.filter(
        (o) =>
          isSameDay(scope.date, o.created_at) &&
          o.community_name === scope.communityName &&
          o.block_name === scope.blockName,
      );
      title = `${scope.communityName} - Block ${scope.blockName} \u00b7 ${formatDDMMYYYY(scope.date)}`;
    } else {
      orders = allOrders.filter((o) => o.order_number === scope.orderNumber);
      title = "Single Order";
    }
    if (scope.kind !== "order" && scope.payment) {
      const online = scope.payment === "online";
      orders = orders.filter((o) => (online ? isPaidOnline(o) : !isPaidOnline(o)));
      title += online ? " \u00b7 Online paid" : " \u00b7 Cash on delivery";
    }
    return { orders, items: snapItems, title };
  };

  const doPrint = useCallback(
    async (mode: PrintMode, scope: PrintScope) => {
      const fresh = await freshItems();
      const snap = computePrintSnap(scope, fresh);
      // Warm the QR generator for COD amounts so CodQr images are ready
      // before window.print() (previously they raced the print dialog).
      if (snap && upiIdForPrintRef.current) {
        try {
          const mod = await import("qrcode");
          const amounts = Array.from(
            new Set(snap.orders.filter((o) => !isPaidOnline(o)).map((o) => Number(o.total))),
          );
          await Promise.all(
            amounts.map((am) =>
              mod.default.toDataURL(
                `upi://pay?pa=${encodeURIComponent(upiIdForPrintRef.current)}&pn=${encodeURIComponent("Manapalle Products")}&am=${am.toFixed(2)}&cu=INR`,
                { width: 256, margin: 1 },
              ),
            ),
          );
        } catch {
          // QR is a convenience on COD bills; never block printing on it.
        }
      }
      setPrintSnap(snap);
      setPrintMode(mode);
      setPrintScope(scope);
      if (mode === "thermal") document.body.classList.add("printing-thermal");
      setTimeout(() => {
        window.scrollTo(0, 0);
        setTimeout(() => {
          window.print();
          setTimeout(() => {
            document.body.classList.remove("printing-thermal");
            setPrintScope(null);
            setPrintSnap(null);
          }, 1000);
        }, 900);
      }, 500);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [freshItems, allOrders],
  );

  const doBtPrint = useCallback(
    async (order: Order) => {
      const currentItems = await freshItems();
      const orderItems = currentItems.filter((i) => i.order_id === order.id);
      const receipt: ReceiptData = {
        orderNumber: order.order_number,
        customerName: order.customer_name,
        flatNo: order.flat_no,
        phone: order.phone,
        altPhone: order.alt_phone,
        communityName: order.community_name,
        blockName: order.block_name,
        packingNote: order.packing_note,
        items: orderItems.map((it) => ({
          name: it.product_name,
          unit: it.unit,
          price: it.price,
          quantity: it.quantity,
        })),
        total: order.total,
        collectCash: !isPaidOnline(order),
        date: new Date(order.created_at).toLocaleString(),
      };
      const ok = await btPrintReceipt(receipt);
      if (!ok) alert("Print failed. Check printer connection.");
    },
    [items],
  );

  const doBtPrintBatch = useCallback(
    async (orders: Order[]) => {
      const currentItems = await freshItems();
      const receipts: ReceiptData[] = orders.map((o) => {
        const oItems = currentItems.filter((i) => i.order_id === o.id);
        return {
          orderNumber: o.order_number,
          customerName: o.customer_name,
          flatNo: o.flat_no,
          phone: o.phone,
          altPhone: o.alt_phone,
          communityName: o.community_name,
          blockName: o.block_name,
          packingNote: o.packing_note,
          items: oItems.map((it) => ({
            name: it.product_name,
            unit: it.unit,
            price: it.price,
            quantity: it.quantity,
          })),
          total: o.total,
          collectCash: !isPaidOnline(o),
          date: new Date(o.created_at).toLocaleString(),
        };
      });
      const ok = await btPrintMultiple(receipts);
      if (!ok) alert("Batch print failed. Check printer connection.");
    },
    [items],
  );

  const deleteOrderMutation = useMutation({
    mutationFn: async (orderId: string) => {
      await adminDeleteOrder({ data: { id: orderId } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "order_items"] });
    },
    onError: (err: Error) => {
      alert(`Failed to delete order: ${err.message}`);
    },
  });

  const deleteAllOrdersMutation = useMutation({
    mutationFn: async () => {
      // The API requires the phrase too — a leaked token replayed with curl
      // must not be able to wipe every order in one request.
      await adminDeleteAllOrders({ data: { confirm: "DELETE ALL ORDERS" } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "order_items"] });
    },
    onError: (err: Error) => {
      alert(`Failed to delete orders: ${err.message}`);
    },
  });

  const confirmDlg = useConfirm();

  const handleDeleteOrder = async (orderId: string, orderNumber: string) => {
    const ok = await confirmDlg({
      title: "Delete Order",
      message: `Delete order ${orderNumber}? This cannot be undone.`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    deleteOrderMutation.mutate(orderId);
  };

  const handleDeleteAllOrders = async () => {
    const ok = await confirmDlg({
      title: "Delete All Orders",
      message: `Delete ALL ${allOrders.length} orders? This cannot be undone.`,
      confirmLabel: "Delete All",
      danger: true,
    });
    if (!ok) return;
    deleteAllOrdersMutation.mutate();
  };

  const downloadOrdersCSV = () => {
    const rows: string[] = [];
    rows.push(
      "Order ID,Date,Customer Name,Flat,Phone,Alt Phone,Community,Block,Packing Note,Items,Total",
    );
    for (const o of allOrders) {
      const oItems = items.filter((i) => i.order_id === o.id);
      const itemsStr = oItems
        .map(
          (it) =>
            `${it.product_name} ${it.unit} x${it.quantity} INR${Math.round(Number(it.price) * Number(it.quantity))}`,
        )
        .join(" | ");
      const date = new Date(o.created_at).toLocaleString();
      const escape = (s: string) => `"${csvSafe(s || "").replace(/"/g, '""')}"`;
      rows.push(
        [
          o.order_number,
          escape(date),
          escape(o.customer_name),
          escape(o.flat_no),
          csvSafe(o.phone),
          csvSafe(o.alt_phone || ""),
          escape(o.community_name),
          escape(o.block_name),
          escape(o.packing_note || ""),
          escape(itemsStr),
          Math.round(Number(o.total)),
        ].join(","),
      );
    }
    const blob = new Blob(["\uFEFF" + rows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `orders_${new Date().toISOString().slice(0, 10)}.csv`;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Hooks must run on every render in the same order, so the calendar tallies
  // sit ABOVE the loading skeleton below. React counts hooks per render: an
  // early return that skips them makes the next render report "Rendered fewer
  // hooks than expected" (#310) and blow up the whole tab.
  //
  // The tally covers EVERY date, not just the selected one — that is the point
  // of printing it in the calendar: an empty day has to look empty before it
  // is clicked. It is scoped to the community the dialog is open on, so the
  // popup calendar shows which days *this* community had orders. (The main
  // list no longer has a calendar — it uses a compact date picker below.)
  const communityCounts = useMemo(() => {
    const community = communities.find((c) => c.id === selected);
    return community
      ? countOrdersByDay(allOrders.filter((o) => o.community_name === community.name))
      : EMPTY_COUNTS;
  }, [allOrders, communities, selected]);

  // Shop UPI ID for per-bill COD QR codes (Settings tab writes it).
  const { data: adminSettings = {} } = useSettings();
  const upiId = (adminSettings.upi_id || "").trim();
  upiIdForPrintRef.current = upiId;

  if (isLoading)
    return (
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="animate-pulse rounded-lg border bg-card p-4">
            <div className="h-4 w-1/3 rounded bg-muted" />
            <div className="mt-2 h-3 w-1/4 rounded bg-muted" />
          </div>
        ))}
      </div>
    );

  if (ordersError || itemsError || communitiesError) {
    return (
      <AdminQueryError
        message={(ordersError || itemsError || communitiesError)?.message || "Please try again."}
        onRetry={() => { void refetchOrders(); void refetchItems(); void refetchCommunities(); }}
      />
    );
  }

  const selectedCommunity = communities.find((c) => c.id === selected);
  const dateFilteredOrders = allOrders.filter((o) => isSameDay(selectedDate, o.created_at));

  // The community dialog, the blocks listed inside it and every print button
  // there are scoped to the date in the calendar, so a delivery list is always
  // "this community, this day" rather than the community's whole history.
  const communityOrders = selectedCommunity
    ? dateFilteredOrders.filter((o) => o.community_name === selectedCommunity.name)
    : [];

  // Online and cash are two different jobs on delivery day — one is money
  // already in the bank, the other is money to collect at the door — so both
  // lists and both print sheets are split the same way, and the two groups are
  // exact complements of the day (they never overlap and never leave a gap).
  const { online: onlineDateOrders, cash: cashDateOrders } = splitByPayment(dateFilteredOrders);
  const { online: onlineCommunityOrders, cash: cashCommunityOrders } =
    splitByPayment(communityOrders);
  const visibleOrders =
    paymentFilter === "online"
      ? onlineDateOrders
      : paymentFilter === "cash"
        ? cashDateOrders
        : dateFilteredOrders;
  const emptyMessage =
    paymentFilter === "all"
      ? `No orders for ${formatDDMMYYYY(selectedDate)}`
      : `No ${paymentFilter === "online" ? "online-paid" : "cash-on-delivery"} orders for ${formatDDMMYYYY(selectedDate)}`;

  const totalPages = Math.ceil(visibleOrders.length / ORDERS_PER_PAGE);
  const currentPage = Math.min(page, Math.max(0, totalPages - 1));
  const paginatedOrders = visibleOrders.slice(
    currentPage * ORDERS_PER_PAGE,
    (currentPage + 1) * ORDERS_PER_PAGE,
  );

  let printOrders: Order[] = [];
  let printTitle = "";
  if (printScope?.kind === "community") {
    printOrders = allOrders.filter(
      (o) =>
        isSameDay(printScope.date, o.created_at) &&
        o.community_name === printScope.communityName,
    );
    printTitle = `${printScope.communityName} · ${formatDDMMYYYY(printScope.date)}`;
  } else if (printScope?.kind === "block") {
    printOrders = allOrders.filter(
      (o) =>
        isSameDay(printScope.date, o.created_at) &&
        o.community_name === printScope.communityName &&
        o.block_name === printScope.blockName,
    );
    printTitle = `${printScope.communityName} - Block ${printScope.blockName} · ${formatDDMMYYYY(printScope.date)}`;
  } else if (printScope?.kind === "order") {
    printOrders = allOrders.filter((o) => o.order_number === printScope.orderNumber);
    printTitle = "Single Order";
  }

  if (printSnap && printScope) {
    printOrders = printSnap.orders;
    printTitle = printSnap.title;
  }

  // A press from inside one pile (Online paid / Cash on delivery) prints
  // only that pile. Without it the sheets split and print both sections,
  // which is what the buttons above the piles are for.
  if (!printSnap && printScope && printScope.kind !== "order" && printScope.payment) {
    const online = printScope.payment === "online";
    printOrders = printOrders.filter((o) => (online ? isPaidOnline(o) : !isPaidOnline(o)));
    printTitle += online ? " · Online paid" : " · Cash on delivery";
  }

  return (
    <div>
      {/* New Order Alert Banner */}
      {newOrderAlert && (
        <div className="no-print mb-4 animate-pulse rounded-lg border-2 border-green-500 bg-green-50 p-4 dark:bg-green-950">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-lg font-bold text-green-700 dark:text-green-300">
                NEW ORDER RECEIVED!
              </h3>
              <p className="text-sm text-green-600 dark:text-green-400">
                {newOrderAlert.customer_name} - Flat {newOrderAlert.flat_no},{" "}
                {newOrderAlert.community_name} / {newOrderAlert.block_name}
              </p>
              <p className="text-sm font-semibold text-green-700 dark:text-green-300">
                INR {Math.round(Number(newOrderAlert.total))} | {newOrderAlert.phone}
              </p>
              {newOrderAlert.packing_note && (
                <p className="mt-1 text-xs text-yellow-700">Note: {newOrderAlert.packing_note}</p>
              )}
            </div>
            <button
              onClick={() => setNewOrderAlert(null)}
              className="rounded bg-green-200 px-3 py-1 text-sm font-medium text-green-800 hover:bg-green-300"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="no-print mb-5 grid gap-2 grid-cols-2 sm:gap-4 lg:grid-cols-3">
        {communities.map((c) => {
          const count = allOrders.filter((o) => o.community_name === c.name).length;
          return (
            <button
              key={c.id}
              onClick={() => setSelected(c.id)}
              className={`rounded-xl border bg-card p-3 text-left transition hover:shadow-md sm:p-5 ${
                selected === c.id ? "ring-2 ring-primary" : ""
              }`}
            >
              <div className="text-xs text-muted-foreground sm:text-base">Community</div>
              <div className="text-base font-bold sm:text-xl">{c.name}</div>
              <div className="mt-1 text-sm font-semibold text-primary sm:mt-2 sm:text-base">
                {count} orders
              </div>
            </button>
          );
        })}
      </div>

      {selectedCommunity && (
        <div
          className="no-print fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setSelected("")}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selectedCommunity.name}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{selectedCommunity.name}</h2>
              <button
                onClick={() => setSelected("")}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {/* Which day this delivery list is for. Shares state with the
                date picker further down the page, so the dialog, the order list
                and the printed sheet can never disagree about the date. */}
            <div className="mb-4">
              <MonthCalendar
                value={selectedDate}
                onChange={(v) => {
                  setSelectedDate(v);
                  setPage(0);
                }}
                counts={communityCounts}
              />
            </div>

            <div className="mb-4 flex flex-col gap-2 sm:flex-row">
              <button
                onClick={() =>
                  doPrint("a4", {
                    kind: "community",
                    communityName: selectedCommunity.name,
                    date: selectedDate,
                  })
                }
                className="flex items-center justify-center gap-1 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
              >
                <Printer className="h-4 w-4" /> A4
              </button>
              <button
                onClick={() =>
                  doPrint("thermal", {
                    kind: "community",
                    communityName: selectedCommunity.name,
                    date: selectedDate,
                  })
                }
                className="flex items-center justify-center gap-1 rounded-md bg-secondary px-3 py-2 text-sm font-medium"
              >
                <Receipt className="h-4 w-4" /> Thermal (80mm)
              </button>
              {isPrinterConnected() && (
                <button
                  onClick={() => doBtPrintBatch(communityOrders)}
                  className="flex items-center justify-center gap-1 rounded-md bg-green-700 px-3 py-2 text-sm font-medium text-white"
                >
                  <Bluetooth className="h-4 w-4" /> BT Batch
                </button>
              )}
            </div>

            {communityOrders.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No orders in this community on {formatDDMMYYYY(selectedDate)}.
              </p>
            )}

            {/* Two piles, clearly headed: money already taken online, and
                money still to collect at the door. A pile with nothing in it
                is dropped rather than shown as a heading over nothing. */}
            {(
              [
                { key: "online", label: "Online paid", rows: onlineCommunityOrders },
                { key: "cash", label: "Cash on delivery", rows: cashCommunityOrders },
              ] as { key: "online" | "cash"; label: string; rows: Order[] }[]
            )
              .filter((group) => group.rows.length > 0)
              .map((group) => (
                <div key={group.key} className="mb-4">
                  <div
                    className={`mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md px-3 py-1.5 text-xs font-bold ${
                      group.key === "online"
                        ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                    }`}
                  >
                    <span>
                      {group.label} &middot; {group.rows.length} order
                      {group.rows.length !== 1 ? "s" : ""} &middot; INR {sumOf(group.rows)}
                    </span>
                    {/* Printing from inside this pile prints THIS pile only. */}
                    <span className="flex gap-1">
                      <button
                        onClick={() =>
                          doPrint("a4", {
                            kind: "community",
                            communityName: selectedCommunity.name,
                            date: selectedDate,
                            payment: group.key,
                          })
                        }
                        className="rounded bg-primary px-2 py-1 text-xs text-primary-foreground"
                      >
                        A4
                      </button>
                      <button
                        onClick={() =>
                          doPrint("thermal", {
                            kind: "community",
                            communityName: selectedCommunity.name,
                            date: selectedDate,
                            payment: group.key,
                          })
                        }
                        className="rounded bg-secondary px-2 py-1 text-xs text-foreground"
                      >
                        Thermal
                      </button>
                      {isPrinterConnected() && (
                        <button
                          onClick={() => doBtPrintBatch(group.rows)}
                          className="rounded bg-green-700 px-2 py-1 text-xs text-white"
                        >
                          BT
                        </button>
                      )}
                    </span>
                  </div>
                  <div className="grid gap-2 grid-cols-1 sm:grid-cols-2">
                    {Array.from(new Set(group.rows.map((o) => o.block_name)))
                      .sort()
                      .map((blockName) => {
                        const bOrders = group.rows.filter((o) => o.block_name === blockName);
                        return (
                          <div
                            key={blockName}
                            className="flex items-center justify-between rounded-md border bg-background p-3"
                          >
                            <div>
                              <div className="font-semibold">Block {blockName}</div>
                              <div className="text-xs text-muted-foreground">{bOrders.length} orders</div>
                            </div>
                            <div className="flex gap-1">
                              <button
                                onClick={() =>
                                  doPrint("a4", {
                                    kind: "block",
                                    communityName: selectedCommunity.name,
                                    blockName,
                                    date: selectedDate,
                                    payment: group.key,
                                  })
                                }
                                className="rounded bg-primary px-2 py-1 text-xs text-primary-foreground"
                              >
                                A4
                              </button>
                              <button
                                onClick={() =>
                                  doPrint("thermal", {
                                    kind: "block",
                                    communityName: selectedCommunity.name,
                                    blockName,
                                    date: selectedDate,
                                    payment: group.key,
                                  })
                                }
                                className="rounded bg-secondary px-2 py-1 text-xs"
                              >
                                Thermal
                              </button>
                              {isPrinterConnected() && (
                                <button
                                  onClick={() => doBtPrintBatch(bOrders)}
                                  className="rounded bg-green-700 px-2 py-1 text-xs text-white"
                                >
                                  BT
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {!selected && (
        <div className="no-print rounded-lg border bg-card p-6 text-center text-muted-foreground">
          Pick a community, choose a date, then print that day&apos;s orders
          (grouped by block).
        </div>
      )}

      {printScope && printMode === "a4" && (
        <PrintSheet title={printTitle} orders={printOrders} items={printSnap?.items ?? items} upiId={upiId} />
      )}
      {printScope && printMode === "thermal" && (
        <ThermalSheet
          title={printTitle}
          orders={printOrders}
          items={printSnap?.items ?? items}
          groupByBlock={printScope.kind === "community"}
          upiId={upiId}
        />
      )}

      {/* Toggle switches */}
      <div className="no-print mb-4 flex flex-wrap gap-3">
        <div className="flex items-center gap-3 rounded-xl border bg-card px-5 py-3">
          <div className="flex items-center gap-2">
            {ordersOpen ? (
              <ShoppingCart className="h-5 w-5 text-green-500" />
            ) : (
              <ShoppingCart className="h-5 w-5 text-red-500" />
            )}
            <span className="text-base font-semibold">Accept Orders</span>
          </div>
          <button
            onClick={toggleOrdersOpen}
            className={`relative h-8 w-14 rounded-full transition-colors ${
              ordersOpen ? "bg-green-500" : "bg-red-500"
            }`}
          >
            <span
              className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-transform ${
                ordersOpen ? "left-1" : "left-7"
              }`}
            />
          </button>
        </div>
        <div className="flex items-center gap-3 rounded-xl border bg-card px-5 py-3">
          <div className="flex items-center gap-2">
            {!isMaintenance ? (
              <Power className="h-5 w-5 text-green-500" />
            ) : (
              <PowerOff className="h-5 w-5 text-red-500" />
            )}
            <span className="text-base font-semibold">Maintenance</span>
          </div>
          <button
            onClick={toggleMaintenance}
            className={`relative h-8 w-14 rounded-full transition-colors ${
              !isMaintenance ? "bg-green-500" : "bg-red-500"
            }`}
          >
            <span
              className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-transform ${
                !isMaintenance ? "left-1" : "left-7"
              }`}
            />
          </button>
        </div>
      </div>

      <div className="no-print mt-8">
        {/* Compact day picker for the list. The full month calendar lives
            only in the community popup, where the day's print list is
            built; here the list just needs "which day" without the big
            calendar taking the screen. Both controls write the same
            selectedDate, so list, piles and printed sheet never disagree. */}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <label
            htmlFor="orders-date"
            className="text-sm font-semibold text-muted-foreground"
          >
            Orders for
          </label>
          <input
            id="orders-date"
            type="date"
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) {
                setSelectedDate(e.target.value);
                setPage(0);
              }
            }}
            className="rounded-lg border bg-card px-3 py-2 text-sm font-medium text-foreground shadow-sm outline-none focus:ring-2 focus:ring-primary"
          />
          <button
            onClick={() => {
              setSelectedDate(todayDateString());
              setPage(0);
            }}
            className="rounded-lg border bg-card px-3 py-2 text-sm font-medium shadow-sm transition hover:bg-muted active:scale-[0.98]"
          >
            Today
          </button>
        </div>
        <div className="no-print mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-muted-foreground">
            Orders for {formatDDMMYYYY(selectedDate)} ({visibleOrders.length}
            {paymentFilter !== "all" ? ` of ${dateFilteredOrders.length}` : ""})
          </h3>
          {allOrders.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                onClick={downloadOrdersCSV}
                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Download className="h-4 w-4" /> Download CSV
              </button>
              <a
                href="https://dashboard.razorpay.com/app/orders"
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                Razorpay Dashboard
              </a>
              <button
                onClick={handleDeleteAllOrders}
                disabled={deleteAllOrdersMutation.isPending}
                className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                {deleteAllOrdersMutation.isPending ? "Deleting..." : "Delete All"}
              </button>
            </div>
          )}
          {totalPages > 1 && (
            <div className="flex items-center gap-2 text-sm">
              <button
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={currentPage === 0}
                className="rounded border px-2 py-1 text-xs disabled:opacity-50"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="text-xs text-muted-foreground">
                Page {currentPage + 1} of {totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                disabled={currentPage >= totalPages - 1}
                className="rounded border px-2 py-1 text-xs disabled:opacity-50"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        {/* One day can hold two very different kinds of order: money already
            collected online, and money still to collect at the door. Each
            button shows what is in that pile, so the split is readable before
            anything is clicked. */}
        <div className="no-print mb-4 flex flex-wrap gap-2">
          {[
            { key: "all" as const, label: "All orders", rows: dateFilteredOrders },
            { key: "online" as const, label: "Online paid", rows: onlineDateOrders },
            { key: "cash" as const, label: "Cash on delivery", rows: cashDateOrders },
          ].map((g) => {
            const active = paymentFilter === g.key;
            const activeClass =
              g.key === "online"
                ? "border-green-600 bg-green-600 text-white"
                : g.key === "cash"
                  ? "border-amber-500 bg-amber-500 text-white"
                  : "border-primary bg-primary text-primary-foreground";
            return (
              <button
                key={g.key}
                onClick={() => {
                  setPaymentFilter(g.key);
                  setPage(0);
                }}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  active ? activeClass : "border-border bg-card text-muted-foreground hover:bg-accent"
                }`}
              >
                {g.label} &middot; {g.rows.length} &middot; INR {sumOf(g.rows)}
              </button>
            );
          })}
        </div>

        {/* Mobile: card view */}
        <div className="space-y-4 md:hidden">
          {paginatedOrders.map((o) => (
            <div key={o.id} className="rounded-xl border bg-card p-5">
              <div className="flex items-start justify-between">
                <div>
                  <span className="font-mono font-bold text-primary text-lg">{o.order_number}</span>
                  <PaymentBadge order={o} />
                  <span className="ml-3 text-sm text-muted-foreground">
                    {new Date(o.created_at).toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {isPrinterConnected() && (
                    <button
                      onClick={() => doBtPrint(o)}
                      className="flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm text-white"
                    >
                      <Bluetooth className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    onClick={() =>
                      doPrint("thermal", { kind: "order", orderNumber: o.order_number })
                    }
                    className="flex items-center gap-1.5 rounded-lg bg-secondary px-3 py-2 text-sm"
                  >
                    <Receipt className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => handleDeleteOrder(o.id, o.order_number)}
                    disabled={deleteOrderMutation.isPending}
                    className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-sm text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="mt-3 text-base font-medium">{o.customer_name || "-"}</div>
              <div className="text-sm text-muted-foreground">
                Flat {o.flat_no || "-"} | {o.phone}
              </div>
              <div className="text-sm text-muted-foreground">
                {o.community_name} / {o.block_name}
              </div>
              {o.delivery_slot && (
                <div className="text-sm text-muted-foreground">Delivery: {o.delivery_slot}</div>
              )}
              {o.alt_phone && (
                <div className="text-sm text-muted-foreground">Alt: {o.alt_phone}</div>
              )}
              {o.packing_note && (
                <div className="mt-2 rounded-lg bg-yellow-50 px-3 py-2 text-sm">
                  Note: {o.packing_note}
                </div>
              )}
              <div className="mt-3 flex justify-between border-t pt-3 font-bold text-base">
                <span>Total</span>
                <span className="text-primary text-lg">INR {Math.round(Number(o.total))}</span>
              </div>
            </div>
          ))}
          {visibleOrders.length === 0 && (
            <div className="rounded-lg border bg-card p-4 text-center text-muted-foreground">
              {emptyMessage}
            </div>
          )}
        </div>

        {/* Desktop: table view */}
        <div className="no-print hidden overflow-x-auto rounded-xl border bg-card md:block">
          <table className="w-full text-base">
            <thead className="bg-muted text-left">
              <tr>
                <th className="p-3">Order ID</th>
                <th className="p-3">When</th>
                <th className="p-3">Customer</th>
                <th className="p-3">Flat</th>
                <th className="p-3">Phone</th>
                <th className="p-3">Alt Phone</th>
                <th className="p-3">Community</th>
                <th className="p-3">Block</th>
                <th className="p-3">Delivery</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3"></th>
              </tr>
            </thead>
            <tbody>
              {paginatedOrders.map((o) => (
                <tr key={o.id} className="border-t">
                  <td className="p-3 font-mono font-bold">
                    {o.order_number}
                    <PaymentBadge order={o} />
                  </td>
                  <td className="p-3">{new Date(o.created_at).toLocaleString()}</td>
                  <td className="p-3 font-medium">{o.customer_name || "-"}</td>
                  <td className="p-3">{o.flat_no || "-"}</td>
                  <td className="p-3">{o.phone}</td>
                  <td className="p-3">{o.alt_phone || "-"}</td>
                  <td className="p-3">{o.community_name}</td>
                  <td className="p-3">{o.block_name}</td>
                  <td className="p-3">{o.delivery_slot || "-"}</td>
                  <td className="p-3 text-right font-semibold">
                    INR {Math.round(Number(o.total))}
                  </td>
                  <td className="p-3 text-right">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {isPrinterConnected() && (
                        <button
                          onClick={() => doBtPrint(o)}
                          className="flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-sm text-white"
                        >
                          <Bluetooth className="h-4 w-4" /> BT
                        </button>
                      )}
                      <button
                        onClick={() =>
                          doPrint("thermal", { kind: "order", orderNumber: o.order_number })
                        }
                        className="flex items-center gap-1.5 rounded-lg bg-secondary px-3 py-2 text-sm"
                      >
                        <Receipt className="h-4 w-4" /> Thermal
                      </button>
                      <button
                        onClick={() => handleDeleteOrder(o.id, o.order_number)}
                        disabled={deleteOrderMutation.isPending}
                        className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-sm text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" /> Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {visibleOrders.length === 0 && (
                <tr>
                  <td colSpan={10} className="p-5 text-center text-muted-foreground text-base">
                    {emptyMessage}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** Per-bill UPI QR (exact amount encoded) for COD receipts. */
function ProductImageGallery({
  images,
  uploading,
  onChange,
  onUpload,
}: {
  images: string[];
  uploading: boolean;
  onChange: (next: string[]) => void;
  onUpload: (files: File[]) => void;
}) {
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {[0, 1, 2].map((slot) => {
          const url = images[slot];
          if (url) {
            return (
              <div
                key={`${url}-${slot}`}
                className="relative h-20 w-20 overflow-hidden rounded-xl border"
              >
                <img src={url} alt={`Photo ${slot + 1}`} className="h-full w-full object-cover" />
                {slot === 0 && (
                  <span className="absolute left-1 top-1 rounded-full bg-amber-500 px-1.5 py-0.5 text-[9px] font-bold text-white">
                    MAIN
                  </span>
                )}
                <button
                  type="button"
                  aria-label="Remove photo"
                  onClick={() => onChange(images.filter((_, x) => x !== slot))}
                  className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white hover:bg-black/80"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
                {slot > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      onChange([url, ...images.filter((_, x) => x !== slot)])
                    }
                    className="absolute bottom-1 left-1 rounded-full bg-black/60 px-1.5 py-0.5 text-[9px] font-bold text-white"
                  >
                    Make main
                  </button>
                )}
              </div>
            );
          }
          const isNextSlot = slot === images.length;
          return (
            <label
              key={`empty-${slot}`}
              title="Upload a photo"
              className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed bg-muted/30 text-center text-muted-foreground hover:bg-muted"
            >
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) onUpload(Array.from(e.target.files));
                  e.target.value = "";
                }}
              />
              <span className="text-xl leading-none">{isNextSlot ? "+" : ""}</span>
              <span className="px-1 text-[10px] font-medium">
                {isNextSlot ? (uploading ? "Uploading..." : "Add photo") : "Blank"}
              </span>
            </label>
          );
        })}
      </div>
      <p className="mt-1 text-xs font-medium text-muted-foreground">
        {images.length} of 3 uploaded · {3 - images.length} remaining · first
        one is the main photo
      </p>
    </div>
  );
}

function ProductsTab() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("kg");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState("");
  const [category, setCategory] = useState("");
  const [subcategory, setSubcategory] = useState("");
  const [newImages, setNewImages] = useState<string[]>([]);
  const [uploadingNew, setUploadingNew] = useState(false);
  const [formError, setFormError] = useState("");
  const [adding, setAdding] = useState(false);
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [newPriority, setNewPriority] = useState("");
  const [addDescription, setAddDescription] = useState("");
  const [editing, setEditing] = useState<Product | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    unit: "kg",
    price: "",
    stock: "",
    category: "",
    subcategory: "",
    priority: "",
    description: "",
    images: [] as string[],
  });
  const [editError, setEditError] = useState("");
  const [editUploading, setEditUploading] = useState(false);

  const {
    data: products = [],
    isLoading,
    error: productsError,
  } = useQuery<Product[]>({
    queryKey: ["admin", "products"],
    queryFn: async () => {
      // The admin endpoint returns every product (including unpublished ones)
      // with the full column set — no more "missing column" fallback dance.
      try {
        const rows = await adminListProducts();
        return [...rows].sort((a, b) => {
          const pa = a.priority ?? Number.MAX_SAFE_INTEGER;
          const pb = b.priority ?? Number.MAX_SAFE_INTEGER;
          if (pa !== pb) return pa - pb;
          return a.name.localeCompare(b.name);
        }) as unknown as Product[];
      } catch (err) {
        console.error("Failed to load products:", err);
        throw err;
      }
    },
    staleTime: 300_000,
    retry: 1,
  });

  const { data: categories = [], error: categoriesError } = useQuery<Category[]>({
    queryKey: ["admin", "categories"],
    queryFn: async () => {
      const rows = await getCategories();
      return (rows as unknown as Category[]).sort(
        (a, b) => (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      );
    },
    staleTime: 300_000,
    retry: 1,
  });

  const filteredProducts = products
    .filter((p) => filterCategory === "all" || p.category === filterCategory)
    .filter((p) =>
      statusFilter === "all" ? true : statusFilter === "active" ? p.active : !p.active,
    )
    .filter((p) =>
      searchQuery.trim() ? p.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) : true,
    );

  // "Meat" is a storefront grouping of mutton/chicken/fish/prawns, not a
  // product category: keep it out of the product dropdowns and filters so
  // products are tagged with their real category (and subcategory) and land
  // under Meat automatically. The row itself still lives in Admin →
  // Categories, which reads `categories` directly and is where Meat's name,
  // image and priority are edited.
  const categoryOptions = categories
    .filter((item) => String(item.slug || "").toLowerCase() !== "meat")
    .map((item) => ({ slug: item.slug, name: item.name }));

  const { data: subcategories = [] } = useQuery<Subcategory[]>({
    queryKey: ["admin", "subcategories"],
    queryFn: async () => {
      const rows = await getSubcategories();
      return [...rows].sort(
        (a, b) =>
          (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      ) as Subcategory[];
    },
    staleTime: 300_000,
  });

  const subcategoryOptions = subcategories.filter((item) => item.category_slug === category);

  useEffect(() => {
    if (category && categories.length > 0 && !categories.some((item) => item.slug === category)) {
      setCategory("");
      setNewPriority("");
      setSubcategory("");
    }
  }, [categories, category]);

  useEffect(() => {
    if (subcategory && !subcategoryOptions.some((item) => item.slug === subcategory)) {
      setSubcategory("");
    }
  }, [category, subcategory, subcategoryOptions]);

  // Stock levels refresh on an interval instead of a realtime channel.
  useEffect(() => {
    const timer = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    }, 30_000);
    return () => clearInterval(timer);
  }, [queryClient]);

  const addMutation = useMutation({
    mutationFn: async () => {
      await adminInsertProduct({
        data: {
          name: name.trim(),
          unit,
          price: Number(price),
          stock: stock.trim() === "" ? null : stock.trim(),
          image_url: newImages[0] ?? null,
          images: newImages,
          category: category.trim().toLowerCase(),
          subcategory: subcategory || null,
          priority: newPriority.trim() === "" ? null : Number(newPriority),
          description: addDescription.trim() || null,
        },
      });
    },
    onSuccess: () => {
      setName("");
      setPrice("");
      setStock("");
      setAddDescription("");
      // Keep the selected category so rapid multi-adds land in the right category.
      setSubcategory("");
      setNewImages([]);
      setNewPriority("");
      setFormError("");
      setAdding(false);
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["products", "active"] });
    },
    onError: (err: Error) => {
      setFormError(err.message || "Failed to add product");
    },
  });

  const uploadGalleryFiles = async (
    files: File[],
    current: string[],
  ): Promise<string[]> => {
    const room = Math.max(0, 3 - current.length);
    const urls: string[] = [];
    for (const file of files.slice(0, room)) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.split(",")[1];
      // True MIME from the data itself: file.type is empty for some files,
      // and guessing image/jpeg for a PNG fails the server's type check.
      const mime = dataUrl.match(/^data:([^;]+);/)?.[1];
      const result = await adminUploadImage({
        data: {
          fileName: `product_${Date.now()}.jpg`,
          base64,
          contentType: mime || file.type || "image/jpeg",
        },
      });
      urls.push(result.publicUrl);
    }
    return [...current, ...urls];
  };

  const uploadNewGallery = async (files: File[]) => {
    if (newImages.length + files.length > 3) {
      setFormError("Maximum 3 photos per product.");
      return;
    }
    try {
      setUploadingNew(true);
      setFormError("");
      setNewImages(await uploadGalleryFiles(files, newImages));
    } catch (err: unknown) {
      setFormError(
        "Image upload failed: " + (err instanceof Error ? err.message : "Unknown error"),
      );
    } finally {
      setUploadingNew(false);
    }
  };

  const uploadEditGallery = async (files: File[]) => {
    if (editForm.images.length + files.length > 3) {
      setEditError("Maximum 3 photos per product.");
      return;
    }
    try {
      setEditUploading(true);
      setEditError("");
      const next = await uploadGalleryFiles(files, editForm.images);
      setEditForm((f) => ({ ...f, images: next }));
    } catch (err: unknown) {
      setEditError(
        "Image upload failed: " + (err instanceof Error ? err.message : "Unknown error"),
      );
    } finally {
      setEditUploading(false);
    }
  };

  const toggleMutation = useMutation({
    mutationFn: async (p: Product) => {
      await adminUpdateProduct({ data: { id: p.id, updates: { active: !p.active } } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["products", "active"] });
    },
    onError: (err: Error) => {
      alert(`Failed to update status: ${err.message}`);
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (p: Product) => {
      await adminDeleteProduct({ data: { id: p.id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["products", "active"] });
    },
    onError: (err: Error) => {
      alert(`Failed to delete product: ${err.message}`);
    },
  });

  const updateProductMutation = useMutation({
    mutationFn: async ({
      id,
      updates,
    }: {
      id: string;
      updates: {
        name?: string;
        unit?: string;
        price?: number;
        stock?: number | null;
        active?: boolean;
        category?: string;
        subcategory?: string | null;
        image_url?: string | null;
        images?: string[];
        priority?: number | null;
        description?: string | null;
      };
    }) => {
      await adminUpdateProduct({ data: { id, updates } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["products", "active"] });
    },
    onError: (err: Error) => {
      alert(err.message || "Failed to update product");
    },
  });

  const openEdit = (p: Product) => {
    setEditing(p);
    setEditForm({
      name: p.name,
      unit: p.unit,
      price: String(p.price),
      stock: p.stock?.toString() ?? "",
      category: p.category,
      subcategory: p.subcategory ?? "",
      priority: p.priority?.toString() ?? "",
      description: p.description ?? "",
      images: productImages(p),
    });
    setEditError("");
  };

  const closeEdit = () => {
    setEditing(null);
    setEditError("");
  };

  const saveEdit = () => {
    if (!editing) return;
    const nameVal = editForm.name.trim();
    if (!nameVal) {
      setEditError("Product name is required.");
      return;
    }
    const priceNum = Number(editForm.price);
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setEditError("Price must be a number greater than 0.");
      return;
    }
    let stockVal: number | null = null;
    if (editForm.stock.trim() !== "") {
      const s = Number(editForm.stock);
      if (!Number.isFinite(s) || s < 0) {
        setEditError("Stock must be 0 or more (empty = unlimited).");
        return;
      }
      stockVal = s;
    }
    let priorityVal: number | null = null;
    if (editForm.priority.trim() !== "") {
      const n = Number(editForm.priority);
      if (!Number.isInteger(n) || n < 1) {
        setEditError("Priority must be a whole number (1 = first).");
        return;
      }
      priorityVal = n;
    }
    // Drop subcategory if it no longer belongs to the selected category.
    const subValid = subcategories.some(
      (s) => s.category_slug === editForm.category && s.slug === editForm.subcategory,
    );
    updateProductMutation.mutate(
      {
        id: editing.id,
        updates: {
          name: nameVal,
          unit: editForm.unit,
          price: priceNum,
          stock: stockVal,
          category: editForm.category,
          subcategory: subValid ? editForm.subcategory : null,
          priority: priorityVal,
          description: editForm.description.trim() || null,
          images: editForm.images,
          image_url: editForm.images[0] ?? null,
        },
      },
      { onSuccess: () => closeEdit() },
    );
  };

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    if (!name.trim()) {
      setFormError("Product name is required.");
      return;
    }
    if (!category) {
      setFormError("Please select a category first (add one in the Categories tab if empty).");
      return;
    }
    const priceNum = Number(price);
    if (!price.trim() || !Number.isFinite(priceNum) || priceNum <= 0) {
      setFormError("Price must be a number greater than 0.");
      return;
    }
    if (stock.trim() !== "") {
      const stockNum = Number(stock);
      if (!Number.isFinite(stockNum) || stockNum < 0) {
        setFormError("Stock must be 0 or more (empty = unlimited).");
        return;
      }
    }
    if (newPriority.trim() !== "") {
      const pNum = Number(newPriority);
      if (!Number.isInteger(pNum) || pNum < 1) {
        setFormError("Priority must be a positive whole number (1 = first).");
        return;
      }
    }
    addMutation.mutate();
  };

  const toggle = (p: Product) => toggleMutation.mutate(p);
  const togglePendingId = toggleMutation.isPending ? toggleMutation.variables?.id : null;
  const deletePendingId = deleteMutation.isPending ? deleteMutation.variables?.id : null;
  const confirmDlg = useConfirm();
  const del = async (p: Product) => {
    const ok = await confirmDlg({
      title: "Delete Product",
      message: `Delete ${p.name}?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    deleteMutation.mutate(p);
  };
  if (isLoading)
    return (
      <div className="space-y-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="animate-pulse rounded-lg border bg-card p-4">
            <div className="flex gap-4">
              <div className="h-4 flex-1 rounded bg-muted" />
              <div className="h-4 w-16 rounded bg-muted" />
              <div className="h-4 w-20 rounded bg-muted" />
            </div>
          </div>
        ))}
      </div>
    );

  return (
    <div>
      {productsError && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Failed to load products: {(productsError as Error).message}. Check the API
          connection and database.
        </div>
      )}
      {categoriesError && (
        <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Failed to load categories: {(categoriesError as Error).message}. Products cannot be added
          until categories load.
        </div>
      )}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <button
          onClick={() => {
            setFormError("");
            setAdding(true);
          }}
          className="rounded-xl bg-primary px-6 py-3.5 text-base font-semibold text-primary-foreground shadow-sm hover:opacity-90 active:scale-[0.98]"
        >
          + Add Product
        </button>
        <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search products..."
            className="w-full rounded-xl border bg-background py-3 pl-9 pr-3 text-base"
          />
        </div>
        <div className="flex gap-1 rounded-xl border bg-card p-1">
          {(
            [
              { value: "all", label: "All" },
              { value: "active", label: "Active" },
              { value: "inactive", label: "Inactive" },
            ] as const
          ).map((f) => (
            <button
              key={f.value}
              onClick={() => setStatusFilter(f.value)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                statusFilter === f.value
                  ? f.value === "inactive"
                    ? "bg-destructive text-destructive-foreground"
                    : "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {categoryOptions.length === 0 && (
          <p className="text-sm text-red-600">
            No categories found — add one in the Categories tab before adding products.
          </p>
        )}
      </div>

      {/* Category Filter Tabs */}
      <div className="mb-4 flex flex-wrap gap-2">
        {[{ slug: "all", name: "All" }, ...categoryOptions].map((item) => (
          <button
            key={item.slug}
            onClick={() => setFilterCategory(item.slug)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
              filterCategory === item.slug
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:bg-muted/80"
            }`}
          >
            {item.name}
          </button>
        ))}
      </div>

      {/* Desktop Table */}
      <div
        className={`overflow-x-auto rounded-xl border bg-card ${
          filteredProducts.length > 0 ? "hidden md:block" : "hidden"
        }`}
      >
        <table className="w-full text-base">
          <thead className="bg-muted text-left">
            <tr>
              <th className="p-3">Image</th>
              <th className="p-3">Name</th>
              <th className="p-3">Category</th>
              <th className="p-3">Subcategory</th>
              <th className="p-3">Unit</th>
              <th className="p-3">Price</th>
              <th className="p-3">Stock</th>
              {filterCategory !== "all" && <th className="p-3">Priority</th>}
              <th className="p-3">Active</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredProducts.map((p) => (
              <tr key={p.id} className="border-t">
                <td className="p-3">
                  {p.image_url ? (
                    <div className="relative h-14 w-14">
                      <img
                        src={p.image_url}
                        alt={p.name}
                        className="h-14 w-14 rounded-xl object-cover border shadow-sm"
                      />
                      <span className="absolute -bottom-1 -right-1 rounded-full bg-black/70 px-1.5 py-px text-[9px] font-bold text-white">
                        {productImages(p).length}/3
                      </span>
                    </div>
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-xl border bg-muted text-xs text-muted-foreground">
                      No Image
                    </div>
                  )}
                </td>
                <td className="p-3 font-medium">{p.name}</td>
                <td className="p-3">
                  {categoryOptions.find((c) => c.slug === p.category)?.name || p.category}
                </td>
                <td className="p-3">
                  {p.subcategory
                    ? subcategories.find(
                        (s) => s.category_slug === p.category && s.slug === p.subcategory,
                      )?.name || p.subcategory
                    : "—"}
                </td>
                <td className="p-3">{p.unit}</td>
                <td className="p-3 font-medium">INR {p.price}</td>
                <td className="p-3">{p.stock ?? "Unlimited"}</td>
                {filterCategory !== "all" && <td className="p-3">{p.priority ?? "Auto"}</td>}
                <td className="p-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={p.active}
                    aria-label={`${p.name} ${p.active ? "active" : "inactive"}`}
                    onClick={() => toggle(p)}
                    disabled={toggleMutation.isPending}
                    className="flex items-center gap-2 disabled:opacity-60"
                  >
                    <span
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                        togglePendingId === p.id
                          ? "bg-amber-400"
                          : p.active
                            ? "bg-green-600"
                            : "bg-gray-300"
                      }`}
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                          togglePendingId === p.id
                            ? "translate-x-3"
                            : p.active
                              ? "translate-x-5"
                              : "translate-x-0.5"
                        }`}
                      />
                    </span>
                    {togglePendingId === p.id ? (
                      <span className="flex items-center gap-1 text-sm font-semibold text-amber-600">
                        <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                      </span>
                    ) : (
                      <span
                        className={`text-sm font-semibold ${p.active ? "text-green-700" : "text-gray-500"}`}
                      >
                        {p.active ? "Active" : "Inactive"}
                      </span>
                    )}
                  </button>
                </td>
                <td className="p-3 text-right">
                  <div className="flex items-center justify-end gap-2">
                    <button
                      onClick={() => openEdit(p)}
                      className="rounded-xl border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
                    >
                      Edit
                    </button>
                    <button
                      onClick={() => del(p)}
                      disabled={deletePendingId === p.id}
                      className="text-destructive hover:underline text-sm font-medium px-2 py-2 disabled:opacity-60"
                    >
                      {deletePendingId === p.id ? "Deleting..." : "Delete"}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards */}
      <div className="space-y-3 md:hidden">
        {filteredProducts.map((p) => (
          <div key={p.id} className="rounded-xl border bg-card p-4 shadow-sm">
            {/* Product Header with Image and Name */}
            <div className="flex items-start gap-3 mb-3">
              {p.image_url ? (
                <div className="relative h-20 w-20 shrink-0">
                  <img
                    src={p.image_url}
                    alt={p.name}
                    className="h-20 w-20 rounded-xl object-cover border shadow-sm"
                  />
                  <span className="absolute -bottom-1 -right-1 rounded-full bg-black/70 px-1.5 py-px text-[9px] font-bold text-white">
                    {productImages(p).length}/3
                  </span>
                </div>
              ) : (
                <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border bg-muted text-xs text-muted-foreground">
                  No Image
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold break-words">{p.name}</p>
                <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-primary/10 text-primary font-medium">
                    {p.category.charAt(0).toUpperCase() + p.category.slice(1)}
                  </span>
                  {filterCategory !== "all" && p.priority && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber/10 text-amber-700 font-medium">
                      Priority: {p.priority}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-muted text-muted-foreground font-medium">
                    {p.unit}
                  </span>
                </div>

                {/* Active / Inactive toggle under the name */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={p.active}
                  aria-label={`${p.name} ${p.active ? "active" : "inactive"}`}
                  onClick={() => toggle(p)}
                  disabled={toggleMutation.isPending}
                  className="mt-2 inline-flex items-center gap-2 disabled:opacity-60"
                >
                  <span
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition ${
                      togglePendingId === p.id
                        ? "bg-amber-400"
                        : p.active
                          ? "bg-green-600"
                          : "bg-gray-300"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                        togglePendingId === p.id
                          ? "translate-x-3"
                          : p.active
                            ? "translate-x-4"
                            : "translate-x-0.5"
                      }`}
                    />
                  </span>
                  {togglePendingId === p.id ? (
                    <span className="flex items-center gap-1 text-xs font-semibold text-amber-600">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving...
                    </span>
                  ) : (
                    <span
                      className={`text-xs font-semibold ${p.active ? "text-green-700" : "text-gray-500"}`}
                    >
                      {p.active ? "Active" : "Inactive"}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Price & Stock Row */}
            <div className="grid grid-cols-2 gap-3 mb-3">
              <div className="rounded-lg bg-muted/50 p-3">
                <label className="block text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-1">
                  Price (INR)
                </label>
                <p className="text-base font-semibold text-right">{p.price}</p>
              </div>
              <div className="rounded-lg bg-muted/50 p-3">
                <label className="block text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-1">
                  Stock
                </label>
                <p className="text-base font-semibold text-right">{p.stock ?? "Unlimited"}</p>
              </div>
            </div>

            {/* Priority Row */}
            {filterCategory !== "all" && (
              <div className="rounded-lg bg-muted/50 p-3 mb-3">
                <label className="block text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-1">
                  Display Priority (1 = First)
                </label>
                <p className="text-base font-semibold text-right">{p.priority ?? "Auto"}</p>
              </div>
            )}

            {/* Category */}
            <div className="mb-3">
              <label className="block text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-1">
                Category
              </label>
              <p className="text-sm font-medium">
                {categoryOptions.find((c) => c.slug === p.category)?.name || p.category}
                {p.subcategory
                  ? ` · ${subcategories.find((s) => s.category_slug === p.category && s.slug === p.subcategory)?.name || p.subcategory}`
                  : ""}
              </p>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <button
                onClick={() => openEdit(p)}
                className="flex-1 min-w-[100px] rounded-lg border bg-background px-3 py-2 text-sm font-semibold hover:bg-muted"
              >
                Edit
              </button>
              <button
                onClick={() => del(p)}
                disabled={deletePendingId === p.id}
                className="flex-1 min-w-[100px] rounded-lg bg-red-100 text-red-700 px-3 py-2 text-sm font-semibold disabled:opacity-60"
              >
                {deletePendingId === p.id ? "Deleting..." : "Delete"}
              </button>
            </div>
          </div>
        ))}
      </div>

      {filteredProducts.length === 0 && (
        <div className="rounded-xl border bg-card p-8 text-center">
          <p className="text-base font-medium text-muted-foreground">No products found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {searchQuery
              ? `Nothing matches "${searchQuery}"`
              : statusFilter !== "all"
                ? `No ${statusFilter} products`
                : "Try a different category filter"}
          </p>
          {(searchQuery || statusFilter !== "all") && (
            <button
              onClick={() => {
                setSearchQuery("");
                setStatusFilter("all");
              }}
              className="mt-4 rounded-xl border bg-background px-5 py-2.5 text-sm font-medium hover:bg-muted"
            >
              Clear search & filters
            </button>
          )}
        </div>
      )}

      {/* Add Product Popup */}
      {adding && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setAdding(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add product"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Add Product</h3>
              <button
                onClick={() => setAdding(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {formError && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {formError}
              </p>
            )}

            {categoryOptions.length === 0 && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                No categories found — add one in the Categories tab first.
              </p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                add(e);
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Product Name
                </label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Product name"
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Description
                </label>
                <textarea
                  value={addDescription}
                  onChange={(e) => setAddDescription(e.target.value)}
                  placeholder="Product description shown to customers"
                  rows={3}
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Price (INR)
                  </label>
                  <input
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="Price"
                    type="number"
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Stock (empty = unlimited)
                  </label>
                  <input
                    value={stock}
                    onChange={(e) => setStock(e.target.value)}
                    placeholder="Unlimited"
                    type="text"
                    inputMode="decimal"
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Unit
                  </label>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  >
                    <option value="kg">kg</option>
                    <option value="dozen">dozen</option>
                    <option value="piece">piece</option>
                    <option value="tray">Tray (30)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value);
                      setNewPriority("");
                      setSubcategory("");
                    }}
                    required
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  >
                    <option value="" disabled>
                      Select category
                    </option>
                    {categoryOptions.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Subcategory (optional)
                  </label>
                  <select
                    value={subcategory}
                    onChange={(e) => setSubcategory(e.target.value)}
                    disabled={subcategoryOptions.length === 0}
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  >
                    <option value="">
                      {subcategoryOptions.length
                        ? "Select subcategory"
                        : "No subcategories"}
                    </option>
                    {subcategoryOptions.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Priority (1 = first, empty = auto)
                  </label>
                  <input
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value)}
                    placeholder="Auto"
                    type="number"
                    min="1"
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Product Photos (max 3)
                </label>
                <ProductImageGallery
                  images={newImages}
                  uploading={uploadingNew}
                  onChange={setNewImages}
                  onUpload={uploadNewGallery}
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addMutation.isPending || uploadingNew}
                  className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {addMutation.isPending ? "Adding..." : "Add Product"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Product Popup */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={closeEdit}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit product"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Edit Product</h3>
              <button
                onClick={closeEdit}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {editing.image_url && (
              <img
                src={editing.image_url}
                alt={editing.name}
                className="mb-4 h-28 w-28 rounded-xl border object-cover"
              />
            )}

            {editError && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {editError}
              </p>
            )}

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Product Name
                </label>
                <input
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Description
                </label>
                <textarea
                  value={editForm.description}
                  onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))}
                  placeholder="Product description shown to customers"
                  rows={3}
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Price (INR)
                  </label>
                  <input
                    value={editForm.price}
                    onChange={(e) => setEditForm((f) => ({ ...f, price: e.target.value }))}
                    type="number"
                    min="1"
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Stock (empty = unlimited)
                  </label>
                  <input
                    value={editForm.stock}
                    onChange={(e) => setEditForm((f) => ({ ...f, stock: e.target.value }))}
                    type="text"
                    inputMode="decimal"
                    placeholder="Unlimited"
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Unit
                  </label>
                  <select
                    value={editForm.unit}
                    onChange={(e) => setEditForm((f) => ({ ...f, unit: e.target.value }))}
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  >
                    <option value="kg">kg</option>
                    <option value="dozen">dozen</option>
                    <option value="piece">piece</option>
                    <option value="tray">Tray (30)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Category
                  </label>
                  <select
                    value={editForm.category}
                    onChange={(e) =>
                      setEditForm((f) => ({
                        ...f,
                        category: e.target.value,
                        subcategory: "",
                      }))
                    }
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  >
                    {categoryOptions.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Subcategory
                  </label>
                  <select
                    value={editForm.subcategory}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, subcategory: e.target.value }))
                    }
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  >
                    <option value="">No subcategory</option>
                    {subcategories
                      .filter((item) => item.category_slug === editForm.category)
                      .map((item) => (
                        <option key={item.slug} value={item.slug}>
                          {item.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Priority (1 = first, empty = auto)
                  </label>
                  <input
                    value={editForm.priority}
                    onChange={(e) => setEditForm((f) => ({ ...f, priority: e.target.value }))}
                    type="number"
                    min="1"
                    placeholder="Auto"
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  />
                </div>
              </div>
            </div>

            <div className="mt-4">
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Product Photos (max 3)
              </label>
              <ProductImageGallery
                images={editForm.images}
                uploading={editUploading}
                onChange={(next) => setEditForm((f) => ({ ...f, images: next }))}
                onUpload={uploadEditGallery}
              />
            </div>

            <div className="mt-6 flex gap-3">
              <button
                onClick={closeEdit}
                className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
              >
                Cancel
              </button>
              <button
                onClick={saveEdit}
                disabled={updateProductMutation.isPending}
                className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {updateProductMutation.isPending ? (
                  <span className="flex items-center justify-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                  </span>
                ) : (
                  "Save"
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Categories ---------------- */
function CategoriesTab() {
  const queryClient = useQueryClient();
  const confirmDlg = useConfirm();
  const [name, setName] = useState("");
  const [priority, setPriority] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [editForm, setEditForm] = useState({ name: "", priority: "" });
  const [editError, setEditError] = useState("");

  const { data: categories = [], isLoading } = useQuery<Category[]>({
    queryKey: ["admin", "categories"],
    queryFn: async () => {
      const rows = await getCategories();
      return (rows as unknown as Category[]).sort(
        (a, b) =>
          (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      );
    },
    staleTime: 300_000,
  });

  const addMutation = useMutation({
    mutationFn: () =>
      adminInsertCategory({ data: { name: name.trim(), priority, image_url: imageUrl.trim() } }),
    onSuccess: () => {
      setName("");
      setPriority("");
      setImageUrl("");
      setAdding(false);
      queryClient.invalidateQueries({ queryKey: ["admin", "categories"] });
    },
    onError: (err: Error) => {
      alert(err.message || "Failed to add category");
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      name,
      priority,
      image_url,
    }: {
      id: string;
      name?: string;
      priority?: string;
      image_url?: string | null;
    }) => adminUpdateCategory({ data: { id, name, priority, image_url } }),
    onSuccess: () => {
      setEditing(null);
      setEditError("");
      queryClient.invalidateQueries({ queryKey: ["admin", "categories"] });
    },
    onError: (err: Error) => {
      setEditError(err.message || "Failed to update category");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => adminDeleteCategory({ data: { id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "categories"] }),
    onError: (err: Error) => alert(`Failed to delete category: ${err.message}`),
  });

  const add = (event: React.FormEvent) => {
    event.preventDefault();
    if (name.trim()) addMutation.mutate();
  };

  const openEdit = (item: Category) => {
    setEditing(item);
    setEditForm({ name: item.name, priority: item.priority?.toString() ?? "" });
    setEditError("");
  };

  const closeEdit = () => {
    setEditing(null);
    setEditError("");
  };

  const saveEdit = () => {
    if (!editing) return;
    const nameVal = editForm.name.trim();
    if (!nameVal) {
      setEditError("Category name is required.");
      return;
    }
    let priorityVal = "";
    if (editForm.priority.trim() !== "") {
      const n = Number(editForm.priority);
      if (!Number.isInteger(n) || n < 1) {
        setEditError("Priority must be a whole number (1 = first).");
        return;
      }
      priorityVal = String(n);
    }
    updateMutation.mutate({
      id: editing.id,
      name: nameVal,
      priority: priorityVal,
    });
  };

  const uploadImage = async (category: Category, file: File) => {
    try {
      setUploadingId(category.id);
      const extension = file.name.split(".").pop() || "jpg";
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("Failed to read image"));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.split(",")[1];
      const mime = dataUrl.match(/^data:([^;]+);/)?.[1];
      const result = await adminUploadImage({
        data: {
          fileName: `category_${category.id}_${Date.now()}.${extension}`,
          base64,
          contentType: mime || file.type || "image/jpeg",
        },
      });
      await updateMutation.mutateAsync({ id: category.id, image_url: result.publicUrl });
      // Keep the edit popup open after an image upload.
      setEditing((prev) =>
        prev && prev.id === category.id ? { ...prev, image_url: result.publicUrl } : prev,
      );
    } catch (error) {
      alert(
        "Category image upload failed: " +
          (error instanceof Error ? error.message : "Unknown error"),
      );
    } finally {
      setUploadingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => {
            setName("");
            setPriority("");
            setImageUrl("");
            setAdding(true);
          }}
          className="rounded-xl bg-primary px-6 py-3.5 text-base font-semibold text-primary-foreground shadow-sm hover:opacity-90 active:scale-[0.98]"
        >
          + Add Category
        </button>
      </div>

      {isLoading ? (
        <div className="rounded-xl border bg-card p-6 text-muted-foreground">
          Loading categories...
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-base">
            <thead className="bg-muted text-left">
              <tr>
                <th className="p-3">Name</th>
                <th className="p-3">Image</th>
                <th className="p-3">Priority</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((item) => (
                <tr key={item.id} className="border-t">
                  <td className="p-3 font-medium">{item.name}</td>
                  <td className="p-3">
                    <div className="flex items-center gap-2">
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt={item.name}
                          className="h-12 w-12 rounded-lg object-cover"
                        />
                      ) : (
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg border bg-muted text-xs text-muted-foreground">
                          None
                        </div>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        id={`category-image-${item.id}`}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          if (file) uploadImage(item, file);
                        }}
                      />
                      <label
                        htmlFor={`category-image-${item.id}`}
                        className="cursor-pointer rounded-lg border px-3 py-2 text-sm hover:bg-muted"
                      >
                        {uploadingId === item.id ? "Uploading..." : "Upload"}
                      </label>
                    </div>
                  </td>
                  <td className="p-3">{item.priority ?? "Auto"}</td>
                  <td className="p-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(item)}
                        className="rounded-xl border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirmDlg({
                            title: "Delete Category",
                            message: `Delete ${item.name}?`,
                            confirmLabel: "Delete",
                            danger: true,
                          });
                          if (ok) deleteMutation.mutate(item.id);
                        }}
                        disabled={deleteMutation.isPending}
                        className="px-2 py-2 text-sm font-medium text-destructive hover:underline disabled:opacity-50"
                      >
                        {deleteMutation.isPending && deleteMutation.variables === item.id
                          ? "Deleting..."
                          : "Delete"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Category Popup */}
      {adding && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setAdding(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add category"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Add Category</h3>
              <button
                onClick={() => setAdding(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                add(event);
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Category Name
                </label>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Category name"
                  autoFocus
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Priority (1 = first, empty = auto)
                </label>
                <input
                  value={priority}
                  onChange={(event) => setPriority(event.target.value)}
                  placeholder="Auto"
                  type="number"
                  min="1"
                  step="1"
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!name.trim() || addMutation.isPending}
                  className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {addMutation.isPending ? "Adding..." : "Add Category"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Category Popup */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={closeEdit}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit category"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Edit Category</h3>
              <button
                onClick={closeEdit}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {editError && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {editError}
              </p>
            )}

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Category Name
                </label>
                <input
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Priority (1 = first, empty = auto)
                </label>
                <input
                  value={editForm.priority}
                  onChange={(e) => setEditForm((f) => ({ ...f, priority: e.target.value }))}
                  type="number"
                  min="1"
                  placeholder="Auto"
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Category Image
                </label>
                <div className="flex items-center gap-3">
                  {editing.image_url ? (
                    <img
                      src={editing.image_url}
                      alt={editing.name}
                      className="h-16 w-16 rounded-lg border object-cover"
                    />
                  ) : (
                    <div className="flex h-16 w-16 items-center justify-center rounded-lg border bg-muted text-xs text-muted-foreground">
                      None
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    id="edit-category-image"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) uploadImage(editing, file);
                      event.target.value = "";
                    }}
                  />
                  <label
                    htmlFor="edit-category-image"
                    className="cursor-pointer rounded-xl border bg-background px-4 py-2.5 text-sm font-medium hover:bg-muted"
                  >
                    {uploadingId === editing.id ? "Uploading..." : "Change Image"}
                  </label>
                </div>
              </div>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                onClick={closeEdit}
                className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
              >
                Cancel
              </button>
              <button
                onClick={saveEdit}
                disabled={updateMutation.isPending}
                className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {updateMutation.isPending ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Communities & Blocks ---------------- */
function SubcategoriesTab() {
  const queryClient = useQueryClient();
  const confirmDlg = useConfirm();
  const [name, setName] = useState("");
  const [categorySlug, setCategorySlug] = useState("");
  const [priority, setPriority] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Subcategory | null>(null);
  const [editForm, setEditForm] = useState({ name: "", category_slug: "", priority: "" });
  const [editError, setEditError] = useState("");

  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ["admin", "categories"],
    queryFn: async () => {
      const rows = await getCategories();
      return (rows as unknown as Category[]).sort(
        (a, b) =>
          (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      );
    },
    staleTime: 300_000,
  });

  const { data: subcategories = [], isLoading } = useQuery<Subcategory[]>({
    queryKey: ["admin", "subcategories"],
    queryFn: async () => {
      const rows = await getSubcategories();
      return [...rows].sort(
        (a, b) =>
          (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      ) as Subcategory[];
    },
    staleTime: 300_000,
  });

  const addMutation = useMutation({
    mutationFn: () =>
      adminInsertSubcategory({ data: { name, category_slug: categorySlug, priority } }),
    onSuccess: () => {
      setName("");
      setPriority("");
      setAdding(false);
      queryClient.invalidateQueries({ queryKey: ["admin", "subcategories"] });
    },
    onError: (err: Error) => {
      alert(err.message || "Failed to add subcategory");
    },
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => adminDeleteSubcategory({ data: { id } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "subcategories"] }),
    onError: (err: Error) => alert(`Failed to delete subcategory: ${err.message}`),
  });

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      name,
      category_slug,
      priority,
    }: {
      id: string;
      name?: string;
      category_slug?: string;
      priority?: string;
    }) => adminUpdateSubcategory({ data: { id, name, category_slug, priority } }),
    onSuccess: () => {
      setEditing(null);
      setEditError("");
      queryClient.invalidateQueries({ queryKey: ["admin", "subcategories"] });
    },
    onError: (err: Error) => {
      setEditError(err.message || "Failed to update subcategory");
    },
  });

  const openEdit = (item: Subcategory) => {
    setEditing(item);
    setEditForm({
      name: item.name,
      category_slug: item.category_slug,
      priority: item.priority?.toString() ?? "",
    });
    setEditError("");
  };

  const closeEdit = () => {
    setEditing(null);
    setEditError("");
  };

  const saveEdit = () => {
    if (!editing) return;
    const nameVal = editForm.name.trim();
    if (!nameVal) {
      setEditError("Subcategory name is required.");
      return;
    }
    if (!editForm.category_slug) {
      setEditError("Parent category is required.");
      return;
    }
    let priorityVal = "";
    if (editForm.priority.trim() !== "") {
      const n = Number(editForm.priority);
      if (!Number.isInteger(n) || n < 1) {
        setEditError("Priority must be a whole number (1 = first).");
        return;
      }
      priorityVal = String(n);
    }
    updateMutation.mutate({
      id: editing.id,
      name: nameVal,
      category_slug: editForm.category_slug,
      priority: priorityVal,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => {
            setName("");
            setCategorySlug("");
            setPriority("");
            setAdding(true);
          }}
          className="rounded-xl bg-primary px-6 py-3.5 text-base font-semibold text-primary-foreground shadow-sm hover:opacity-90 active:scale-[0.98]"
        >
          + Add Subcategory
        </button>
      </div>

      {isLoading ? (
        <div className="rounded-xl border bg-card p-6 text-muted-foreground">
          Loading subcategories...
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-base">
            <thead className="bg-muted text-left">
              <tr>
                <th className="p-3">Subcategory</th>
                <th className="p-3">Category</th>
                <th className="p-3">Priority</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {subcategories.map((item) => (
                <tr key={item.id} className="border-t">
                  <td className="p-3 font-medium">{item.name}</td>
                  <td className="p-3">
                    {categories.find((category) => category.slug === item.category_slug)?.name ||
                      item.category_slug}
                  </td>
                  <td className="p-3">{item.priority ?? "Auto"}</td>
                  <td className="p-3 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openEdit(item)}
                        className="rounded-xl border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirmDlg({
                            title: "Delete Subcategory",
                            message: `Delete ${item.name}?`,
                            confirmLabel: "Delete",
                            danger: true,
                          });
                          if (ok) deleteMutation.mutate(item.id);
                        }}
                        disabled={deleteMutation.isPending}
                        className="px-2 py-2 text-sm font-medium text-destructive hover:underline disabled:opacity-50"
                      >
                        {deleteMutation.isPending && deleteMutation.variables === item.id
                          ? "Deleting..."
                          : "Delete"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Subcategory Popup */}
      {adding && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setAdding(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add subcategory"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Add Subcategory</h3>
              <button
                onClick={() => setAdding(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            <form
              onSubmit={(event) => {
                event.preventDefault();
                if (name.trim() && categorySlug) addMutation.mutate();
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Parent Category
                </label>
                <select
                  value={categorySlug}
                  onChange={(event) => {
                    setCategorySlug(event.target.value);
                    setPriority("");
                  }}
                  required
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                >
                  <option value="" disabled>
                    Select parent category
                  </option>
                  {categories.map((item) => (
                    <option key={item.slug} value={item.slug}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Subcategory Name
                </label>
                <input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Subcategory name"
                  autoFocus
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
              {categorySlug && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Priority (1 = first, empty = auto)
                  </label>
                  <input
                    value={priority}
                    onChange={(event) => setPriority(event.target.value)}
                    placeholder="Auto"
                    type="number"
                    min="1"
                    className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                  />
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setAdding(false)}
                  className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!name.trim() || !categorySlug || addMutation.isPending}
                  className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {addMutation.isPending ? "Adding..." : "Add Subcategory"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Subcategory Popup */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={closeEdit}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit subcategory"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Edit Subcategory</h3>
              <button
                onClick={closeEdit}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {editError && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {editError}
              </p>
            )}

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Subcategory Name
                </label>
                <input
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Parent Category
                </label>
                <select
                  value={editForm.category_slug}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, category_slug: e.target.value }))
                  }
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                >
                  <option value="" disabled>
                    Select parent category
                  </option>
                  {categories.map((item) => (
                    <option key={item.slug} value={item.slug}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Priority (1 = first, empty = auto)
                </label>
                <input
                  value={editForm.priority}
                  onChange={(e) => setEditForm((f) => ({ ...f, priority: e.target.value }))}
                  type="number"
                  min="1"
                  placeholder="Auto"
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                onClick={closeEdit}
                className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
              >
                Cancel
              </button>
              <button
                onClick={saveEdit}
                disabled={updateMutation.isPending}
                className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {updateMutation.isPending ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CommunitiesTab() {
  const queryClient = useQueryClient();
  const confirmDlg = useConfirm();

  // Popup states
  const [addingCommunity, setAddingCommunity] = useState(false);
  const [editingCommunity, setEditingCommunity] = useState<Community | null>(null);
  const [communityName, setCommunityName] = useState("");
  const [addingBlockFor, setAddingBlockFor] = useState<Community | null>(null);
  const [blockName, setBlockName] = useState("");
  const [editingBlock, setEditingBlock] = useState<Block | null>(null);
  const [editBlockName, setEditBlockName] = useState("");
  const [popupError, setPopupError] = useState("");

  const {
    data: communities = [],
    isLoading: loadingCommunities,
    error: communitiesError,
    refetch: refetchCommunities,
  } = useQuery<Community[]>({
    queryKey: ["admin", "communities"],
    queryFn: async () => (await getCommunities()) as Community[],
    staleTime: 300_000,
  });

  const { data: blocks = [], isLoading: loadingBlocks } = useQuery<Block[]>({
    queryKey: ["admin", "blocks"],
    queryFn: async () => (await getBlocks()) as Block[],
    staleTime: 300_000,
  });

  const addCommunityMutation = useMutation({
    mutationFn: async (name: string) => {
      await adminInsertCommunity({ data: { name } });
    },
    onSuccess: () => {
      setCommunityName("");
      setAddingCommunity(false);
      setPopupError("");
      queryClient.invalidateQueries({ queryKey: ["admin", "communities"] });
    },
    onError: (err: Error) => setPopupError(err.message || "Failed to add community"),
  });

  const updateCommunityMutation = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      await adminUpdateCommunity({ data: { id, name } });
    },
    onSuccess: () => {
      setEditingCommunity(null);
      setPopupError("");
      queryClient.invalidateQueries({ queryKey: ["admin", "communities"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "blocks"] });
    },
    onError: (err: Error) => setPopupError(err.message || "Failed to update community"),
  });

  const deleteCommunityMutation = useMutation({
    mutationFn: async (id: string) => {
      await adminDeleteCommunity({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "communities"] });
      queryClient.invalidateQueries({ queryKey: ["admin", "blocks"] });
    },
    onError: (err: Error) => alert(`Failed to delete community: ${err.message}`),
  });

  const addBlockMutation = useMutation({
    mutationFn: async ({ community_id, name }: { community_id: string; name: string }) => {
      await adminInsertBlock({ data: { community_id, name } });
    },
    onSuccess: () => {
      setBlockName("");
      setAddingBlockFor(null);
      setPopupError("");
      queryClient.invalidateQueries({ queryKey: ["admin", "blocks"] });
    },
    onError: (err: Error) => setPopupError(err.message || "Failed to add block"),
  });

  const updateBlockMutation = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      await adminUpdateBlock({ data: { id, name } });
    },
    onSuccess: () => {
      setEditingBlock(null);
      setPopupError("");
      queryClient.invalidateQueries({ queryKey: ["admin", "blocks"] });
    },
    onError: (err: Error) => setPopupError(err.message || "Failed to update block"),
  });

  const deleteBlockMutation = useMutation({
    mutationFn: async (id: string) => {
      await adminDeleteBlock({ data: { id } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "blocks"] });
    },
    onError: (err: Error) => alert(`Failed to delete block: ${err.message}`),
  });

  if (communitiesError) {
    return (
      <AdminQueryError
        message={communitiesError.message || "Please try again."}
        onRetry={() => void refetchCommunities()}
      />
    );
  }

  if (loadingCommunities || loadingBlocks)
    return (
      <div className="space-y-3">
        {[1, 2].map((i) => (
          <div key={i} className="animate-pulse rounded-lg border bg-card p-4">
            <div className="h-4 w-1/3 rounded bg-muted" />
            <div className="mt-2 flex gap-2">
              <div className="h-6 w-16 rounded-full bg-muted" />
              <div className="h-6 w-16 rounded-full bg-muted" />
            </div>
          </div>
        ))}
      </div>
    );

  const closePopups = () => {
    setAddingCommunity(false);
    setEditingCommunity(null);
    setAddingBlockFor(null);
    setEditingBlock(null);
    setPopupError("");
  };

  const delCommunity = async (c: Community) => {
    const ok = await confirmDlg({
      title: "Delete Community",
      message: `Delete ${c.name} and its blocks?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    deleteCommunityMutation.mutate(c.id);
  };
  const delBlock = async (b: Block) => {
    const ok = await confirmDlg({
      title: "Delete Block",
      message: `Delete block ${b.name}?`,
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    deleteBlockMutation.mutate(b.id);
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <button
          onClick={() => {
            setCommunityName("");
            setPopupError("");
            setAddingCommunity(true);
          }}
          className="rounded-xl bg-primary px-6 py-3.5 text-base font-semibold text-primary-foreground shadow-sm hover:opacity-90 active:scale-[0.98]"
        >
          + Add Community
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {communities.map((c) => {
          const bs = blocks.filter((b) => b.community_id === c.id);
          return (
            <div key={c.id} className="rounded-xl border bg-card p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">{c.name}</h3>
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => {
                      setEditingCommunity(c);
                      setCommunityName(c.name);
                      setPopupError("");
                    }}
                    className="rounded-lg border bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted"
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => delCommunity(c)}
                    disabled={
                      deleteCommunityMutation.isPending &&
                      deleteCommunityMutation.variables === c.id
                    }
                    className="text-sm text-destructive font-medium px-3 py-1.5 disabled:opacity-50"
                  >
                    {deleteCommunityMutation.isPending &&
                    deleteCommunityMutation.variables === c.id
                      ? "Deleting..."
                      : "Delete"}
                  </button>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {bs.map((b) => (
                  <span
                    key={b.id}
                    className="inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1.5 text-sm"
                  >
                    {b.name}
                    <button
                      onClick={() => {
                        setEditingBlock(b);
                        setEditBlockName(b.name);
                        setPopupError("");
                      }}
                      aria-label={`Edit ${b.name}`}
                      className="font-medium text-primary hover:underline"
                    >
                      edit
                    </button>
                    <button
                      onClick={() => delBlock(b)}
                      aria-label={`Delete ${b.name}`}
                      disabled={
                        deleteBlockMutation.isPending && deleteBlockMutation.variables === b.id
                      }
                      className="text-destructive font-bold disabled:opacity-50"
                    >
                      x
                    </button>
                  </span>
                ))}
                {bs.length === 0 && (
                  <span className="text-sm text-muted-foreground">No blocks yet</span>
                )}
              </div>
              <div className="mt-4">
                <button
                  onClick={() => {
                    setAddingBlockFor(c);
                    setBlockName("");
                    setPopupError("");
                  }}
                  className="rounded-xl border bg-background px-4 py-2.5 text-sm font-medium hover:bg-muted"
                >
                  + Add Block
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add Community Popup */}
      {addingCommunity && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={closePopups}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add community"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Add Community</h3>
              <button
                onClick={closePopups}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {popupError && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {popupError}
              </p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (communityName.trim()) addCommunityMutation.mutate(communityName.trim());
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Community Name
                </label>
                <input
                  value={communityName}
                  onChange={(e) => setCommunityName(e.target.value)}
                  placeholder="Community name"
                  autoFocus
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={closePopups}
                  className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!communityName.trim() || addCommunityMutation.isPending}
                  className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {addCommunityMutation.isPending ? "Adding..." : "Add Community"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Community Popup */}
      {editingCommunity && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={closePopups}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit community"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Edit Community</h3>
              <button
                onClick={closePopups}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {popupError && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {popupError}
              </p>
            )}

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Community Name
                </label>
                <input
                  value={communityName}
                  onChange={(e) => setCommunityName(e.target.value)}
                  autoFocus
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                onClick={closePopups}
                className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  if (!communityName.trim()) {
                    setPopupError("Community name is required.");
                    return;
                  }
                  updateCommunityMutation.mutate({
                    id: editingCommunity.id,
                    name: communityName.trim(),
                  });
                }}
                disabled={updateCommunityMutation.isPending}
                className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {updateCommunityMutation.isPending ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Block Popup */}
      {addingBlockFor && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={closePopups}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add block"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Add Block</h3>
              <button
                onClick={closePopups}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            <p className="mb-3 text-sm text-muted-foreground">
              Community: <span className="font-semibold text-foreground">{addingBlockFor.name}</span>
            </p>

            {popupError && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {popupError}
              </p>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (blockName.trim())
                  addBlockMutation.mutate({
                    community_id: addingBlockFor.id,
                    name: blockName.trim(),
                  });
              }}
              className="space-y-4"
            >
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Block Name (e.g. A, Tower 1)
                </label>
                <input
                  value={blockName}
                  onChange={(e) => setBlockName(e.target.value)}
                  placeholder="Block name"
                  autoFocus
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={closePopups}
                  className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!blockName.trim() || addBlockMutation.isPending}
                  className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {addBlockMutation.isPending ? "Adding..." : "Add Block"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Block Popup */}
      {editingBlock && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={closePopups}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit block"
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Edit Block</h3>
              <button
                onClick={closePopups}
                aria-label="Close"
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </button>
            </div>

            {popupError && (
              <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {popupError}
              </p>
            )}

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Block Name
                </label>
                <input
                  value={editBlockName}
                  onChange={(e) => setEditBlockName(e.target.value)}
                  autoFocus
                  className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
                />
              </div>
            </div>

            <div className="mt-6 flex gap-3">
              <button
                onClick={closePopups}
                className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  if (!editBlockName.trim()) {
                    setPopupError("Block name is required.");
                    return;
                  }
                  updateBlockMutation.mutate({
                    id: editingBlock.id,
                    name: editBlockName.trim(),
                  });
                }}
                disabled={updateBlockMutation.isPending}
                className="flex-1 rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
              >
                {updateBlockMutation.isPending ? "Saving..." : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Settings ---------------- */
function SettingsTab() {
  const queryClient = useQueryClient();
  const [maintenanceMsg, setMaintenanceMsg] = useState("");
  const [saved, setSaved] = useState(false);
  const [popupSheep, setPopupSheep] = useState("");
  const [popupUsers, setPopupUsers] = useState("");
  const [popupMsg, setPopupMsg] = useState("");
  const [popupSaved, setPopupSaved] = useState(false);
  const [posters, setPosters] = useState<string[]>([]);
  const [posterUploading, setPosterUploading] = useState(false);
  const [posterError, setPosterError] = useState("");
  const [posterSaved, setPosterSaved] = useState(false);
  const [upiId, setUpiId] = useState("");
  const [upiSaved, setUpiSaved] = useState(false);
  const [deliveryCutoff, setDeliveryCutoff] = useState("13:00");
  const [morningStart, setMorningStart] = useState("06:00");
  const [morningEnd, setMorningEnd] = useState("10:00");
  const [eveningStart, setEveningStart] = useState("17:30");
  const [eveningEnd, setEveningEnd] = useState("19:30");
  const [deliverySaved, setDeliverySaved] = useState(false);
  const [deliveryError, setDeliveryError] = useState("");
  const { data: settings = {}, isLoading, error: settingsError, refetch: refetchSettings } = useSettings();
  const isMaintenance = settings.maintenance_mode === "true";
  const ordersOpen = settings.orders_open !== "false";

  useEffect(() => {
    setMaintenanceMsg(settings.maintenance_message || "");
    setPopupSheep(settings.popup_sheep || "");
    setPopupUsers(settings.popup_users || "");
    setPopupMsg(settings.popup_message || "Grab it faster!");
    try {
      const parsed = settings.popup_posters ? JSON.parse(settings.popup_posters) : [];
      setPosters(Array.isArray(parsed) ? parsed.slice(0, 3) : []);
    } catch {
      setPosters([]);
    }
    setUpiId(settings.upi_id || "");
    setDeliveryCutoff(settings.delivery_cutoff || "13:00");
    setMorningStart(settings.delivery_morning_start || "06:00");
    setMorningEnd(settings.delivery_morning_end || "10:00");
    setEveningStart(settings.delivery_evening_start || "17:30");
    setEveningEnd(settings.delivery_evening_end || "19:30");
  }, [
    settings.maintenance_message,
    settings.popup_sheep,
    settings.popup_users,
    settings.popup_message,
    settings.popup_posters,
    settings.upi_id,
    settings.delivery_cutoff,
    settings.delivery_morning_start,
    settings.delivery_morning_end,
    settings.delivery_evening_start,
    settings.delivery_evening_end,
  ]);

  const toggleMaintenance = async () => {
    const newValue = isMaintenance ? "false" : "true";
    await adminUpdateSettings({ data: { key: "maintenance_mode", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const toggleOrdersOpen = async () => {
    const newValue = ordersOpen ? "false" : "true";
    await adminUpdateSettings({ data: { key: "orders_open", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const walletEnabled = settings.wallet_enabled === "true";

  const toggleWallet = async () => {
    const newValue = walletEnabled ? "false" : "true";
    await adminUpdateSettings({ data: { key: "wallet_enabled", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const resetDeliveryDefaults = () => {
    setDeliveryCutoff("13:00");
    setMorningStart("06:00");
    setMorningEnd("10:00");
    setEveningStart("17:30");
    setEveningEnd("19:30");
    setDeliveryError("");
  };

  const saveDeliverySlots = async () => {
    setDeliveryError("");
    const entries: Array<[string, string, string]> = [
      ["delivery_cutoff", deliveryCutoff, "Cutoff time"],
      ["delivery_morning_start", morningStart, "Morning delivery from"],
      ["delivery_morning_end", morningEnd, "Morning delivery till"],
      ["delivery_evening_start", eveningStart, "Evening delivery from"],
      ["delivery_evening_end", eveningEnd, "Evening delivery till"],
    ];
    for (const [, value, label] of entries) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
        setDeliveryError(
          `"${label}" is not a valid time ("${value}"). Use 24-hour HH:MM, e.g. 17:30.`,
        );
        return;
      }
    }
    try {
      for (const [key, value] of entries) {
        await adminUpdateSettings({ data: { key, value } });
      }
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      setDeliverySaved(true);
      setTimeout(() => setDeliverySaved(false), 2000);
    } catch (err) {
      setDeliveryError(
        "Failed to save delivery timings: " + (err instanceof Error ? err.message : "Unknown error"),
      );
    }
  };

  const saveUpiId = async () => {
    await adminUpdateSettings({ data: { key: "upi_id", value: upiId.trim() } });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
    setUpiSaved(true);
    setTimeout(() => setUpiSaved(false), 2000);
  };

  const saveMessage = async () => {
    await adminUpdateSettings({ data: { key: "maintenance_message", value: maintenanceMsg } });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const savePopup = async () => {
    await adminUpdateSettings({ data: { key: "popup_sheep", value: popupSheep } });
    await adminUpdateSettings({ data: { key: "popup_users", value: popupUsers } });
    await adminUpdateSettings({
      data: { key: "popup_message", value: popupMsg || "Grab it faster!" },
    });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
    setPopupSaved(true);
    setTimeout(() => setPopupSaved(false), 2000);
  };

  const persistPosters = async (next: string[]) => {
    setPosters(next);
    await adminUpdateSettings({
      data: { key: "popup_posters", value: JSON.stringify(next) },
    });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
    queryClient.invalidateQueries({ queryKey: ["popup", "posters"] });
    setPosterSaved(true);
    setTimeout(() => setPosterSaved(false), 2000);
  };

  const addPoster = async (file: File) => {
    setPosterError("");
    if (posters.length >= 3) {
      setPosterError("Maximum 3 posters. Remove one before adding another.");
      return;
    }
    setPosterUploading(true);
    try {
      const ext = file.name.split(".").pop() || "jpg";
      const fileName = `poster_${Date.now()}.${ext}`;
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.split(",")[1];
      const mime = dataUrl.match(/^data:([^;]+);/)?.[1];
      const result = await adminUploadImage({
        data: { fileName, base64, contentType: mime || file.type || "image/jpeg" },
      });
      await persistPosters([...posters, result.publicUrl]);
    } catch (err: unknown) {
      setPosterError(
        "Upload failed: " + (err instanceof Error ? err.message : "Unknown error"),
      );
    } finally {
      setPosterUploading(false);
    }
  };

  const removePoster = async (url: string) => {
    setPosterError("");
    try {
      // Also delete the file from disk (only for uploaded files).
      if (url.includes("/product-images/")) {
        await adminDeleteStorageImage({ data: { imageUrl: url } });
      }
      await persistPosters(posters.filter((p) => p !== url));
    } catch (err: unknown) {
      setPosterError(
        "Remove failed: " + (err instanceof Error ? err.message : "Unknown error"),
      );
    }
  };

  if (settingsError) {
    return (
      <AdminQueryError
        message={settingsError.message || "Please try again."}
        onRetry={() => void refetchSettings()}
      />
    );
  }

  if (isLoading)
    return (
      <div className="animate-pulse rounded-lg border bg-card p-4">
        <div className="h-4 w-1/3 rounded bg-muted" />
      </div>
    );

  return (
    <div className="space-y-6">
      {/* Accept Orders */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1">
            <h3 className="flex items-center gap-2 text-lg font-semibold sm:text-xl">
              {ordersOpen ? (
                <ShoppingCart className="h-5 w-5 text-green-500 sm:h-6 sm:w-6" />
              ) : (
                <ShoppingCart className="h-5 w-5 text-red-500 sm:h-6 sm:w-6" />
              )}
              Accept Orders
            </h3>
            <p className="mt-2 text-sm text-muted-foreground sm:text-base">
              {ordersOpen
                ? "Orders are OPEN. Users can place orders."
                : "Orders are CLOSED. Users cannot place orders."}
            </p>
          </div>
          <button
            onClick={toggleOrdersOpen}
            className={`relative h-10 w-16 shrink-0 rounded-full transition-colors ${
              ordersOpen ? "bg-green-500" : "bg-red-500"
            }`}
          >
            <span
              className={`absolute top-1.5 h-7 w-7 rounded-full bg-white shadow transition-transform ${
                ordersOpen ? "left-1.5" : "left-8"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Customer Wallet (on/off) */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1">
            <h3 className="flex items-center gap-2 text-lg font-semibold sm:text-xl">
              {walletEnabled ? (
                <Wallet className="h-5 w-5 text-green-500 sm:h-6 sm:w-6" />
              ) : (
                <Wallet className="h-5 w-5 text-red-500 sm:h-6 sm:w-6" />
              )}
              Customer Wallet
            </h3>
            <p className="mt-2 text-sm text-muted-foreground sm:text-base">
              {walletEnabled
                ? "Wallet is ON. Customers can top up and pay from wallet (WhatsApp OTP at checkout)."
                : "Wallet is OFF. Customers cannot top up or pay from wallet. Existing balances stay safe and refunds still work."}
            </p>
          </div>
          <button
            onClick={toggleWallet}
            aria-label={walletEnabled ? "Turn wallet off" : "Turn wallet on"}
            className={`relative h-10 w-16 shrink-0 rounded-full transition-colors ${
              walletEnabled ? "bg-green-500" : "bg-red-500"
            }`}
          >
            <span
              className={`absolute top-1.5 h-7 w-7 rounded-full bg-white shadow transition-transform ${
                walletEnabled ? "left-8" : "left-1.5"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Delivery Slots (auto-assigned by order time, IST) */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="mb-1 flex items-center gap-2 text-lg font-semibold sm:text-xl">
          <Truck className="h-5 w-5 text-green-600 sm:h-6 sm:w-6" />
          Delivery Slots
        </h3>
        <p className="mb-4 text-sm text-muted-foreground sm:text-base">
          The delivery time is picked automatically from the time the order is
          placed. Customers do not choose it. Edit the times below, then press
          Save. Times are IST.
        </p>

        {/* Live explanation of the two cases, updating as the admin edits. */}
        <div className="mb-5 grid gap-2 sm:grid-cols-2">
          <div className="rounded-xl border border-green-200 bg-green-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-green-800">
              Order before {formatDeliveryTime(deliveryCutoff, "13:00")}
            </p>
            <p className="mt-1 font-semibold">Delivered today evening</p>
            <p className="text-sm text-muted-foreground">
              {formatDeliveryTime(eveningStart, "17:30")} – {formatDeliveryTime(eveningEnd, "19:30")}
            </p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-amber-800">
              Order at/after {formatDeliveryTime(deliveryCutoff, "13:00")}
            </p>
            <p className="mt-1 font-semibold">Delivered tomorrow morning</p>
            <p className="text-sm text-muted-foreground">
              {formatDeliveryTime(morningStart, "06:00")} – {formatDeliveryTime(morningEnd, "10:00")}
            </p>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">Cutoff time</label>
            <input
              type="time"
              value={deliveryCutoff}
              onChange={(e) => setDeliveryCutoff(e.target.value)}
              className="w-full max-w-xs rounded-xl border bg-background px-3 py-2.5 text-base"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              {formatDeliveryTime(deliveryCutoff, "13:00")} = after this time, delivery moves to
              the next morning.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <div className="col-span-2 text-sm font-semibold">Morning delivery</div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">From</label>
              <input
                type="time"
                value={morningStart}
                onChange={(e) => setMorningStart(e.target.value)}
                className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {formatDeliveryTime(morningStart, "06:00")}
              </p>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">Till</label>
              <input
                type="time"
                value={morningEnd}
                onChange={(e) => setMorningEnd(e.target.value)}
                className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {formatDeliveryTime(morningEnd, "10:00")}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <div className="col-span-2 text-sm font-semibold">Evening delivery</div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">From</label>
              <input
                type="time"
                value={eveningStart}
                onChange={(e) => setEveningStart(e.target.value)}
                className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {formatDeliveryTime(eveningStart, "17:30")}
              </p>
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-medium">Till</label>
              <input
                type="time"
                value={eveningEnd}
                onChange={(e) => setEveningEnd(e.target.value)}
                className="w-full rounded-xl border bg-background px-3 py-2.5 text-base"
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {formatDeliveryTime(eveningEnd, "19:30")}
              </p>
            </div>
          </div>
        </div>

        <p className="mt-4 rounded-xl bg-muted/60 px-3 py-2.5 text-sm">
          <span className="font-semibold">Right now a customer would see: </span>
          {computeDeliverySlotLabel({
            delivery_cutoff: deliveryCutoff,
            delivery_morning_start: morningStart,
            delivery_morning_end: morningEnd,
            delivery_evening_start: eveningStart,
            delivery_evening_end: eveningEnd,
          })}
          <span className="block text-xs text-muted-foreground">
            Example only, updates as you edit. This exact slot is saved on the order.
          </span>
        </p>

        {deliveryError && (
          <p className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {deliveryError}
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={saveDeliverySlots}
            className="rounded-xl bg-primary px-6 py-3 text-base font-medium text-primary-foreground hover:opacity-90"
          >
            {deliverySaved ? "Saved!" : "Save Delivery Timings"}
          </button>
          <button
            onClick={resetDeliveryDefaults}
            className="rounded-xl border bg-background px-4 py-3 text-base font-medium hover:bg-muted"
          >
            Reset to default
          </button>
        </div>
      </div>

      {/* Login Popup Message */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold sm:text-xl">
          <Megaphone className="h-5 w-5 text-primary sm:h-6 sm:w-6" />
          Login Popup
        </h3>
        <p className="mb-4 text-sm text-muted-foreground sm:text-base">
          This message appears as a popup when customers log in.
        </p>
        <div className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-medium">No of Sheeps</label>
            <input
              value={popupSheep}
              onChange={(e) => setPopupSheep(e.target.value)}
              placeholder="e.g. 50 sheeps available"
              type="text"
              className="w-full rounded-xl border bg-background px-4 py-3 text-base"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Active Users</label>
            <input
              value={popupUsers}
              onChange={(e) => setPopupUsers(e.target.value)}
              placeholder="e.g. 12 active users"
              type="text"
              className="w-full rounded-xl border bg-background px-4 py-3 text-base"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-medium">Popup Message</label>
            <input
              value={popupMsg}
              onChange={(e) => setPopupMsg(e.target.value)}
              placeholder="Grab it faster!"
              type="text"
              className="w-full rounded-xl border bg-background px-4 py-3 text-base"
            />
          </div>
          <button
            onClick={savePopup}
            className="rounded-xl bg-primary px-6 py-3 text-base font-medium text-primary-foreground hover:opacity-90"
          >
            {popupSaved ? "Saved!" : "Save Popup"}
          </button>
        </div>
      </div>

      {/* Popup Posters (customer login popup images) */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="flex items-center gap-2 text-lg font-semibold sm:text-xl">
          <Megaphone className="h-5 w-5 text-primary sm:h-6 sm:w-6" />
          Popup Posters
        </h3>
        <p className="mt-2 text-sm text-muted-foreground sm:text-base">
          Images shown in the customer popup. Maximum 3.
        </p>

        {posterError && (
          <p className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {posterError}
          </p>
        )}

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((slot) => {
            const url = posters[slot];
            return (
              <div
                key={slot}
                className="overflow-hidden rounded-xl border bg-background"
              >
                <div className="flex aspect-[4/3] items-center justify-center bg-muted">
                  {url ? (
                    <img
                      src={url}
                      alt={`Poster ${slot + 1}`}
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <span className="text-sm text-muted-foreground">Empty</span>
                  )}
                </div>
                <div className="flex gap-2 p-2">
                  <label
                    className={`flex-1 cursor-pointer rounded-lg border px-3 py-2 text-center text-sm font-medium transition hover:bg-muted ${
                      posterUploading ? "pointer-events-none opacity-50" : ""
                    }`}
                  >
                    {posterUploading
                      ? "Uploading..."
                      : url
                        ? "Replace"
                        : "Add Image"}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) addPoster(file);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {url && (
                    <button
                      onClick={() => removePoster(url)}
                      disabled={posterUploading}
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700 transition hover:bg-red-100 disabled:opacity-50"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            onClick={async () => {
              await persistPosters([]);
              setPosterError("");
            }}
            disabled={posters.length === 0 || posterUploading}
            className="rounded-xl border bg-background px-5 py-2.5 text-sm font-medium hover:bg-muted disabled:opacity-50"
          >
            Remove All
          </button>
          {posterSaved && (
            <span className="text-sm font-medium text-green-600">Saved!</span>
          )}
          {posters.length === 0 && (
            <span className="text-sm text-muted-foreground">
              No posters — the customer popup will be hidden.
            </span>
          )}
        </div>
      </div>

      {/* UPI ID for COD bill QR codes */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="text-lg font-semibold sm:text-xl">UPI ID (COD bill QR)</h3>
        <p className="mt-2 text-sm text-muted-foreground sm:text-base">
          COD bills print a scan-to-pay QR with the exact bill amount when
          this is set. Example: manapalleproducts@okhdfcbank. Leave empty to
          hide the QR.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <input
            value={upiId}
            onChange={(e) => setUpiId(e.target.value)}
            placeholder="yourname@okbank"
            className="min-w-0 flex-1 rounded-xl border bg-background px-4 py-3 text-base outline-none focus:ring-2 focus:ring-primary"
          />
          <button
            onClick={saveUpiId}
            className="shrink-0 rounded-xl bg-primary px-5 py-3 text-base font-medium text-primary-foreground hover:opacity-90"
          >
            {upiSaved ? "Saved!" : "Save UPI ID"}
          </button>
        </div>
      </div>

      {/* Maintenance Mode */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex-1">
            <h3 className="flex items-center gap-2 text-lg font-semibold sm:text-xl">
              {isMaintenance ? (
                <PowerOff className="h-5 w-5 text-red-500 sm:h-6 sm:w-6" />
              ) : (
                <Power className="h-5 w-5 text-green-500 sm:h-6 sm:w-6" />
              )}
              Maintenance Mode
            </h3>
            <p className="mt-2 text-sm text-muted-foreground sm:text-base">
              {isMaintenance
                ? "Website is OFFLINE. Users see maintenance message."
                : "Website is LIVE. All users can access."}
            </p>
          </div>
          <button
            onClick={toggleMaintenance}
            className={`relative h-10 w-16 shrink-0 rounded-full transition-colors ${
              isMaintenance ? "bg-red-500" : "bg-green-500"
            }`}
          >
            <span
              className={`absolute top-1.5 h-7 w-7 rounded-full bg-white shadow transition-transform ${
                isMaintenance ? "left-8" : "left-1.5"
              }`}
            />
          </button>
        </div>

        <div className="mt-6">
          <label className="block text-base font-medium">Maintenance Message</label>
          <textarea
            value={maintenanceMsg}
            onChange={(e) => setMaintenanceMsg(e.target.value)}
            className="mt-2 w-full rounded-xl border bg-background px-4 py-3 text-base"
            rows={3}
            placeholder="Message users will see when site is down..."
          />
          <button
            onClick={saveMessage}
            className="mt-3 rounded-xl bg-primary px-6 py-3 text-base font-medium text-primary-foreground hover:opacity-90"
          >
            {saved ? "Saved!" : "Save Message"}
          </button>
        </div>
      </div>

      {/* Quick Info */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="mb-4 text-base font-semibold sm:text-lg">Quick Info</h3>
        <div className="space-y-2 text-sm sm:space-y-3 sm:text-base">
          <p>
            <b>API base URL:</b> {process.env.NEXT_PUBLIC_API_ORIGIN || "(same origin)"}
          </p>
          <p>
            <b>Database:</b> PostgreSQL (self-hosted)
          </p>
        </div>
      </div>
    </div>
  );
}
