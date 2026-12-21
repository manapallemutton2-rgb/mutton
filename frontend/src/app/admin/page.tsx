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
  TrendingUp,
  Users,
  IndianRupee,
  Power,
  PowerOff,
  Bluetooth,
  ShoppingCart,
  Megaphone,
  Trash2,
  Download,
  Package,
  ArrowUpDown,
  Calendar,
  Search,
  Loader2,
  X,
} from "lucide-react";
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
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
  adminListOrders,
  adminListOrderItems,
  adminListProducts,
  productImages,
  adminDailyStats,
  adminCustomers,
  getSettings,
  getCategories,
  getSubcategories,
  getCommunities,
  getBlocks,
} from "@/lib/api";
import { usePageTitle } from "@/lib/use-page-title";

type Product = {
  id: string;
  name: string;
  unit: string;
  price: number;
  active: boolean;
  category: string;
  subcategory?: string | null;
  image_url?: string | null;
  images?: string | null;
  stock?: number | null;
  priority?: number | null;
  description?: string | null;
};
type Category = {
  id: string;
  name: string;
  slug: string;
  priority?: number | null;
  image_url?: string | null;
  created_at?: string;
};
type Subcategory = {
  id: string;
  category_slug: string;
  name: string;
  slug: string;
  priority?: number | null;
};

type Community = { id: string; name: string };
type Block = { id: string; community_id: string; name: string };
type Order = {
  id: string;
  order_number: string;
  phone: string;
  customer_name: string;
  flat_no: string;
  alt_phone: string | null;
  packing_note: string | null;
  community_name: string;
  block_name: string;
  total: number;
  status: string;
  payment_status: string;
  email: string | null;
  fulfillment_status: string;
  created_at: string;
};
type OrderItem = {
  id: string;
  order_id: string;
  product_id?: string | null;
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

const ORDERS_PER_PAGE = 50;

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

function unitToKg(unit: string, quantity: number): number {
  if (unit === "1kg") return quantity;
  if (unit === "500g") return quantity * 0.5;
  if (unit === "750g") return quantity * 0.75;
  if (unit === "kg") return quantity;
  if (unit === "piece" || unit === "dozen" || unit === "tray") return 0;
  return quantity;
}

function unitLabel(unit: string): string {
  if (unit === "piece") return "pcs";
  if (unit === "dozen") return "dozen";
  if (unit === "tray") return "tray";
  return "kg";
}

function unitCount(unit: string, quantity: number): number {
  if (unit === "piece") return quantity;
  if (unit === "dozen") return quantity * 12;
  if (unit === "tray") return quantity * 30;
  return 0;
}

const CHART_COLORS = [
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
function StatsTab() {
  const { data: allOrders = [], isLoading: loadingOrders } = useQuery<Order[]>({
    queryKey: ["admin", "orders"],
    queryFn: async () => {
      try {
        const rows = await adminListOrders();
        // Cancelled orders are excluded from every headline number: they
        // produced no revenue and their stock was returned.
        return rows.filter(
          (o) =>
            (o.payment_status === "paid" || o.payment_status === "unpaid") &&
            o.fulfillment_status !== "cancelled",
        ) as Order[];
      } catch (err) {
        console.error("Failed to load orders:", err);
        return [];
      }
    },
    staleTime: 60_000,
  });

  const { data: items = [], isLoading: loadingItems } = useQuery<OrderItem[]>({
    // Keyed on the order set (count + newest id) so a newly polled order
    // triggers a refetch — without embedding thousands of ids in the key,
    // which React Query would re-serialise on every render.
    queryKey: ["admin", "order_items", allOrders.length, allOrders[0]?.id ?? ""],
    queryFn: async () => {
      const orderIds = allOrders.map((o) => o.id);
      if (orderIds.length === 0) return [];
      try {
        return (await adminListOrderItems({ orderIds })) as OrderItem[];
      } catch (err) {
        console.error("Failed to load order items:", err);
        return [];
      }
    },
    staleTime: 60_000,
  });

  const { data: products = [], isLoading: loadingProducts } = useQuery<Product[]>({
    queryKey: ["admin", "products"],
    queryFn: async () => {
      try {
        const rows = await adminListProducts();
        return [...rows].sort((a, b) => a.name.localeCompare(b.name)) as Product[];
      } catch (err) {
        console.error("Failed to load products:", err);
        return [];
      }
    },
    staleTime: 300_000,
  });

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

  // Overall stats
  const totalOrders = allOrders.length;
  const totalRevenue = Math.round(allOrders.reduce((s, o) => s + Number(o.total), 0));
  const uniqueCustomers = new Set(allOrders.map((o) => o.phone)).size;
  const avgOrderValue = totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0;

  // Per community stats
  const communityMap = new Map<string, Order[]>();
  allOrders.forEach((o) => {
    const existing = communityMap.get(o.community_name) || [];
    existing.push(o);
    communityMap.set(o.community_name, existing);
  });

  const communityStats = Array.from(communityMap.entries())
    .map(([name, orders]) => ({
      name,
      orders: orders.length,
      revenue: Math.round(orders.reduce((s, o) => s + Number(o.total), 0)),
      customers: new Set(orders.map((o) => o.phone)).size,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  // Per block stats (across all communities)
  const blockMap = new Map<string, Order[]>();
  allOrders.forEach((o) => {
    const key = `${o.community_name} / ${o.block_name}`;
    const existing = blockMap.get(key) || [];
    existing.push(o);
    blockMap.set(key, existing);
  });

  const blockStats = Array.from(blockMap.entries())
    .map(([name, orders]) => ({
      name,
      orders: orders.length,
      revenue: Math.round(orders.reduce((s, o) => s + Number(o.total), 0)),
      customers: new Set(orders.map((o) => o.phone)).size,
    }))
    .sort((a, b) => b.revenue - a.revenue);

  // Today's stats
  const today = new Date().toDateString();
  const todayOrders = allOrders.filter((o) => new Date(o.created_at).toDateString() === today);
  const todayRevenue = Math.round(todayOrders.reduce((s, o) => s + Number(o.total), 0));

  // --- Chart Data ---

  // Daily revenue for last 14 days - split by Mutton / Chicken / Other (Line Chart)
  const dailyRevenueMap = new Map<
    string,
    {
      mutton: number;
      chicken: number;
      other: number;
      mOrders: number;
      cOrders: number;
      oOrders: number;
    }
  >();
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
    dailyRevenueMap.set(key, {
      mutton: 0,
      chicken: 0,
      other: 0,
      mOrders: 0,
      cOrders: 0,
      oOrders: 0,
    });
  }
  allOrders.forEach((o) => {
    const d = new Date(o.created_at);
    const key = d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
    const entry = dailyRevenueMap.get(key);
    if (!entry) return;
    const oItems = items.filter((i) => i.order_id === o.id);
    let mTotal = 0,
      cTotal = 0,
      oTotal = 0;
    oItems.forEach((it) => {
      const amt = Number(it.price) * Number(it.quantity);
      if (it.product_name.toLowerCase().startsWith("mutton")) mTotal += amt;
      else if (it.product_name.toLowerCase().startsWith("chicken")) cTotal += amt;
      else oTotal += amt;
    });
    if (mTotal > 0) {
      entry.mutton += mTotal;
      entry.mOrders += 1;
    }
    if (cTotal > 0) {
      entry.chicken += cTotal;
      entry.cOrders += 1;
    }
    if (oTotal > 0) {
      entry.other += oTotal;
      entry.oOrders += 1;
    }
  });
  const dailyRevenueData = Array.from(dailyRevenueMap.entries()).map(([date, v]) => ({
    date,
    mutton: Math.round(v.mutton),
    chicken: Math.round(v.chicken),
    other: Math.round(v.other),
  }));

  // Top selling products split by Mutton / Chicken (Bar Chart)
  const orderIdsForStats = new Set(allOrders.map((o) => o.id));
  const itemsForStats = items.filter((it) => orderIdsForStats.has(it.order_id));
  const muttonProductMap = new Map<string, { name: string; qty: number; revenue: number }>();
  const chickenProductMap = new Map<string, { name: string; qty: number; revenue: number }>();
  itemsForStats.forEach((it) => {
    const isMutton = it.product_name.toLowerCase().startsWith("mutton");
    const isChicken = it.product_name.toLowerCase().startsWith("chicken");
    if (!isMutton && !isChicken) return;
    const map = isMutton ? muttonProductMap : chickenProductMap;
    const existing = map.get(it.product_name);
    if (existing) {
      existing.qty += it.quantity;
      existing.revenue += it.price * it.quantity;
    } else {
      map.set(it.product_name, {
        name: it.product_name,
        qty: it.quantity,
        revenue: it.price * it.quantity,
      });
    }
  });
  const topMuttonProducts = Array.from(muttonProductMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8)
    .map((p) => ({ ...p, revenue: Math.round(p.revenue) }));
  const topChickenProducts = Array.from(chickenProductMap.values())
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8)
    .map((p) => ({ ...p, revenue: Math.round(p.revenue) }));

  // Mutton / Chicken revenue by community
  const muttonByCommunity = new Map<string, number>();
  const chickenByCommunity = new Map<string, number>();
  allOrders.forEach((o) => {
    const oItems = items.filter((i) => i.order_id === o.id);
    oItems.forEach((it) => {
      const amt = Number(it.price) * Number(it.quantity);
      if (it.product_name.toLowerCase().startsWith("mutton")) {
        muttonByCommunity.set(
          o.community_name,
          (muttonByCommunity.get(o.community_name) || 0) + amt,
        );
      } else if (it.product_name.toLowerCase().startsWith("chicken")) {
        chickenByCommunity.set(
          o.community_name,
          (chickenByCommunity.get(o.community_name) || 0) + amt,
        );
      }
    });
  });
  const allCommunityNames = Array.from(
    new Set([...muttonByCommunity.keys(), ...chickenByCommunity.keys()]),
  );
  const muttonChickenByCommunity = allCommunityNames.map((name) => ({
    name,
    mutton: Math.round(muttonByCommunity.get(name) || 0),
    chicken: Math.round(chickenByCommunity.get(name) || 0),
  }));

  // Orders by community (Pie Chart)
  const communityPieData = communityStats.map((c) => ({
    name: c.name,
    value: c.revenue,
  }));

  // Mutton / Chicken sold (handle pieces separately)
  const muttonKg = items
    .filter((i) => i.product_name.toLowerCase().startsWith("mutton"))
    .reduce((s, i) => s + unitToKg(i.unit, i.quantity), 0);
  const muttonPcs = items
    .filter((i) => i.product_name.toLowerCase().startsWith("mutton"))
    .reduce((s, i) => s + unitCount(i.unit, i.quantity), 0);
  const chickenKg = items
    .filter((i) => i.product_name.toLowerCase().startsWith("chicken"))
    .reduce((s, i) => s + unitToKg(i.unit, i.quantity), 0);
  const chickenPcs = items
    .filter((i) => i.product_name.toLowerCase().startsWith("chicken"))
    .reduce((s, i) => s + unitCount(i.unit, i.quantity), 0);

  return (
    <div className="space-y-6">
      {/* Overall Summary */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            <BarChart3 className="h-5 w-5 shrink-0" /> Total Orders
          </div>
          <div className="mt-2 text-2xl font-bold sm:text-3xl">{totalOrders}</div>
        </div>
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            <IndianRupee className="h-5 w-5 shrink-0" /> Total Revenue
          </div>
          <div className="mt-2 break-all text-2xl font-bold sm:text-3xl">INR {totalRevenue}</div>
        </div>
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            <Users className="h-5 w-5 shrink-0" /> Customers
          </div>
          <div className="mt-2 text-2xl font-bold sm:text-3xl">{uniqueCustomers}</div>
        </div>
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            <TrendingUp className="h-5 w-5 shrink-0" /> Avg Order
          </div>
          <div className="mt-2 break-all text-2xl font-bold sm:text-3xl">INR {avgOrderValue}</div>
        </div>
      </div>

      {/* Mutton / Chicken sold */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">Mutton Sold</div>
          <div className="mt-2 text-2xl font-bold text-primary sm:text-3xl">
            {muttonKg > 0 && (
              <>
                {muttonKg % 1 === 0 ? muttonKg.toFixed(0) : muttonKg.toFixed(2)}{" "}
                <span className="text-lg font-normal text-muted-foreground">kg</span>
              </>
            )}
            {muttonKg > 0 && muttonPcs > 0 && <span className="mx-2 text-muted-foreground">/</span>}
            {muttonPcs > 0 && (
              <>
                {muttonPcs} <span className="text-lg font-normal text-muted-foreground">pcs</span>
              </>
            )}
            {muttonKg === 0 && muttonPcs === 0 && (
              <span className="text-lg text-muted-foreground">0</span>
            )}
          </div>
        </div>
        <div className="rounded-xl border bg-card p-4 sm:p-6">
          <div className="flex items-center gap-2 text-sm text-muted-foreground sm:text-base">
            Chicken Sold
          </div>
          <div className="mt-2 text-2xl font-bold text-primary sm:text-3xl">
            {chickenKg > 0 && (
              <>
                {chickenKg % 1 === 0 ? chickenKg.toFixed(0) : chickenKg.toFixed(2)}{" "}
                <span className="text-lg font-normal text-muted-foreground">kg</span>
              </>
            )}
            {chickenKg > 0 && chickenPcs > 0 && (
              <span className="mx-2 text-muted-foreground">/</span>
            )}
            {chickenPcs > 0 && (
              <>
                {chickenPcs} <span className="text-lg font-normal text-muted-foreground">pcs</span>
              </>
            )}
            {chickenKg === 0 && chickenPcs === 0 && (
              <span className="text-lg text-muted-foreground">0</span>
            )}
          </div>
        </div>
      </div>

      {/* Today */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="mb-3 text-base font-semibold sm:text-lg">Today's Summary</h3>
        <div className="flex flex-wrap gap-4 text-base sm:gap-8">
          <span className="font-medium">{todayOrders.length} orders</span>
          <span className="font-bold text-primary">INR {todayRevenue} revenue</span>
        </div>
      </div>

      {/* Line Chart - Daily Revenue by Mutton / Chicken */}
      {dailyRevenueData.length > 0 && (
        <div className="rounded-xl border bg-card p-6">
          <h3 className="mb-4 text-lg font-semibold">
            Daily Revenue - Mutton vs Chicken (Last 14 Days)
          </h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={dailyRevenueData}>
                <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e5e7eb" }} />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="mutton"
                  stroke="#e11d48"
                  strokeWidth={2}
                  dot={false}
                  name="Mutton"
                />
                <Line
                  type="monotone"
                  dataKey="chicken"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  dot={false}
                  name="Chicken"
                />
                <Line
                  type="monotone"
                  dataKey="other"
                  stroke="#6b7280"
                  strokeWidth={2}
                  dot={false}
                  name="Other"
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Bar Charts - Top Products Mutton & Chicken Side by Side */}
      <div className="grid gap-4 lg:grid-cols-2">
        {topMuttonProducts.length > 0 && (
          <div className="rounded-xl border bg-card p-6">
            <h3 className="mb-4 text-lg font-semibold text-red-600">Top Mutton Products</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topMuttonProducts} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={110} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e5e7eb" }} />
                  <Bar
                    dataKey="revenue"
                    fill="#e11d48"
                    radius={[0, 6, 6, 0]}
                    name="Revenue (INR)"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
        {topChickenProducts.length > 0 && (
          <div className="rounded-xl border bg-card p-6">
            <h3 className="mb-4 text-lg font-semibold text-amber-600">Top Chicken Products</h3>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topChickenProducts} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                  <XAxis type="number" tick={{ fontSize: 11 }} />
                  <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={110} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e5e7eb" }} />
                  <Bar
                    dataKey="revenue"
                    fill="#f59e0b"
                    radius={[0, 6, 6, 0]}
                    name="Revenue (INR)"
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </div>

      {/* Bar Chart - Mutton vs Chicken by Community */}
      {muttonChickenByCommunity.length > 0 && (
        <div className="rounded-xl border bg-card p-6">
          <h3 className="mb-4 text-lg font-semibold">Mutton vs Chicken by Community</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={muttonChickenByCommunity}>
                <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e5e7eb" }} />
                <Legend />
                <Bar dataKey="mutton" fill="#e11d48" radius={[6, 6, 0, 0]} name="Mutton" />
                <Bar dataKey="chicken" fill="#f59e0b" radius={[6, 6, 0, 0]} name="Chicken" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Pie Chart - Revenue by Community */}
      {communityPieData.length > 0 && (
        <div className="rounded-xl border bg-card p-6">
          <h3 className="mb-4 text-lg font-semibold">Revenue by Community</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={communityPieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={110}
                  paddingAngle={3}
                  dataKey="value"
                  label={({ name, percent }) => `${name} ${((percent ?? 0) * 100).toFixed(0)}%`}
                >
                  {communityPieData.map((_, index) => (
                    <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e5e7eb" }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Bar Chart - Revenue by Community */}
      {communityStats.length > 0 && (
        <div className="rounded-xl border bg-card p-6">
          <h3 className="mb-4 text-lg font-semibold">Community Comparison</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={communityStats}>
                <CartesianGrid strokeDasharray="3 3" className="opacity-30" />
                <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e5e7eb" }} />
                <Legend />
                <Bar dataKey="revenue" fill="#e11d48" radius={[6, 6, 0, 0]} name="Revenue" />
                <Bar dataKey="orders" fill="#2563eb" radius={[6, 6, 0, 0]} name="Orders" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Community Stats Table */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="mb-4 text-base font-semibold sm:text-lg">By Community</h3>
        {communityStats.length === 0 ? (
          <p className="text-sm text-muted-foreground">No orders yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left">
                <tr>
                  <th className="p-2">Community</th>
                  <th className="p-2 text-right">Orders</th>
                  <th className="p-2 text-right">Customers</th>
                  <th className="p-2 text-right">Revenue</th>
                  <th className="p-2 text-right">Avg Order</th>
                </tr>
              </thead>
              <tbody>
                {communityStats.map((c) => (
                  <tr key={c.name} className="border-t">
                    <td className="p-2 font-medium">{c.name}</td>
                    <td className="p-2 text-right">{c.orders}</td>
                    <td className="p-2 text-right">{c.customers}</td>
                    <td className="p-2 text-right font-medium">INR {c.revenue}</td>
                    <td className="p-2 text-right">INR {Math.round(c.revenue / c.orders)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Block Stats */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="mb-4 text-base font-semibold sm:text-lg">By Block</h3>
        {blockStats.length === 0 ? (
          <p className="text-sm text-muted-foreground">No orders yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted text-left">
                <tr>
                  <th className="p-2">Community / Block</th>
                  <th className="p-2 text-right">Orders</th>
                  <th className="p-2 text-right">Customers</th>
                  <th className="p-2 text-right">Revenue</th>
                  <th className="p-2 text-right">Avg Order</th>
                </tr>
              </thead>
              <tbody>
                {blockStats.map((b) => (
                  <tr key={b.name} className="border-t">
                    <td className="p-2 font-medium">{b.name}</td>
                    <td className="p-2 text-right">{b.orders}</td>
                    <td className="p-2 text-right">{b.customers}</td>
                    <td className="p-2 text-right font-medium">INR {b.revenue}</td>
                    <td className="p-2 text-right">INR {Math.round(b.revenue / b.orders)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Product Stats */}
      <div className="rounded-xl border bg-card p-4 sm:p-6">
        <h3 className="mb-4 text-base font-semibold sm:text-lg">Products</h3>
        <div className="flex gap-4 text-base">
          <span>{products.length} total</span>
          <span>{products.filter((p) => p.active).length} active</span>
          <span>{products.filter((p) => !p.active).length} inactive</span>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Item Sales ---------------- */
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

function categorizeProduct(name: string): "mutton" | "chicken" | "yabe" {
  const n = name.toLowerCase();
  if (n.startsWith("mutton")) return "mutton";
  if (n.startsWith("chicken")) return "chicken";
  return "yabe";
}

function todayDateString(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDDMMYYYY(yyyymmdd: string): string {
  if (!yyyymmdd) return "DD/MM/YYYY";
  const parts = yyyymmdd.split("-");
  if (parts.length !== 3) return "DD/MM/YYYY";
  const [y, m, d] = parts;
  return `${d}/${m}/${y}`;
}

/** True when an ISO date (YYYY-MM-DD) and a timestamp fall on the same local day. */
function isSameDay(isoDate: string, timestamp: string): boolean {
  if (!isoDate) return true;
  const d = new Date(timestamp);
  const [y, m, dd] = isoDate.split("-").map(Number);
  if (Number.isNaN(y) || Number.isNaN(m) || Number.isNaN(dd)) return true;
  return d.toDateString() === new Date(y, m - 1, dd).toDateString();
}

/** Local YYYY-MM-DD. toISOString() is UTC and would shift evening orders back a day. */
function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Inverse of toISODate; null when the string is empty or malformed. */
function parseISODate(iso: string): Date | null {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  const date = new Date(y, m - 1, d);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Tally orders per local day, keyed by YYYY-MM-DD. */
function countOrdersByDay(orders: Order[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const o of orders) {
    const key = toISODate(new Date(o.created_at));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

const EMPTY_COUNTS = new Map<string, number>();

/**
 * An order settled through Razorpay.
 *
 * Everything else is cash on delivery: the legacy app often left
 * payment_method NULL, and the new checkout writes `cod`, so grouping on
 * payment_status === "paid" is the one rule that covers both eras. The two
 * groups are exact complements — no order can land in both or neither.
 */
function isPaidOnline(o: Order): boolean {
  return o.payment_status === "paid";
}

/** Rounded rupee total for a set of orders. */
function sumOf(orders: Order[]): number {
  return Math.round(orders.reduce((s, o) => s + Number(o.total), 0));
}

/** Neutralise spreadsheet formula injection in CSV cells. */
function csvSafe(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

/** Items subtotal + platform-fee remainder so receipt lines add up to the total. */
function feeBreakdown(o: Order, oItems: OrderItem[]): { subtotal: number; fee: number } {
  const subtotal = Math.round(
    oItems.reduce((sum, it) => sum + Number(it.price) * Number(it.quantity), 0),
  );
  const fee = Math.max(0, Math.round(Number(o.total)) - subtotal);
  return { subtotal, fee };
}

/** Split orders into the two payment groups, in a stable order. */
function splitByPayment(orders: Order[]): { online: Order[]; cash: Order[] } {
  return {
    online: orders.filter(isPaidOnline),
    cash: orders.filter((o) => !isPaidOnline(o)),
  };
}

/** Marks one row as money already taken or money still to collect. */
function PaymentBadge({ order }: { order: Order }) {
  const online = isPaidOnline(order);
  return (
    <span
      className={`ml-2 inline-block rounded px-1.5 py-0.5 align-middle text-[10px] font-bold ${
        online
          ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"
          : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
      }`}
    >
      {online ? "PAID" : "CASH"}
    </span>
  );
}

function DateCalendarPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);

  const openPicker = (e: React.MouseEvent<HTMLInputElement>) => {
    // Try the programmatic opener first (best coverage in Chrome/Edge/Firefox).
    const el = inputRef.current;
    if (el && typeof el.showPicker === "function") {
      try {
        el.showPicker();
        return;
      } catch {
        // Ignore; fall back to the input's native click-to-open below.
      }
    }
    // Last resort: ensure the input is focused; a visible date input opens its
    // native picker on click in every browser (incl. Safari).
    e.currentTarget.focus();
  };

  return (
    <div className="relative flex cursor-pointer select-none items-center gap-3 rounded-2xl border-2 border-primary/50 bg-card px-5 py-3 shadow-sm transition hover:border-primary">
      <span className="pointer-events-none flex items-center gap-3 text-lg font-bold text-foreground">
        <Calendar className="h-6 w-6 text-primary" />
        {value ? formatDDMMYYYY(value) : "DD/MM/YYYY"}
      </span>
      {/* Visible native date input layered on top. Its text is transparent so our
          DD/MM/YYYY label shows through, but it stays clickable so the native
          picker opens reliably in every browser (incl. Safari). */}
      <input
        ref={inputRef}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={openPicker}
        aria-label="Select date"
        className="absolute inset-0 z-10 h-full w-full cursor-pointer appearance-none bg-transparent text-transparent caret-transparent outline-none [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0"
      />
    </div>
  );
}

/**
 * Month grid calendar with the day's order count printed on it.
 *
 * The native date field above is fine for one-off input, but the order views
 * are really about *which day was busy*, so the tally belongs on the day
 * itself: a day with orders is shaded and numbered, an empty day is not.
 *
 * Sunday-first, like a wall calendar. `counts` is keyed by local YYYY-MM-DD
 * (see toISODate) and is optional so the calendar still works without data.
 */
function MonthCalendar({
  value,
  onChange,
  counts = EMPTY_COUNTS,
}: {
  value: string;
  onChange: (v: string) => void;
  counts?: ReadonlyMap<string, number>;
}) {
  const initial = parseISODate(value) ?? new Date();
  const [view, setView] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1));

  const todayISO = toISODate(new Date());
  const firstWeekday = new Date(view.getFullYear(), view.getMonth(), 1).getDay();
  const daysInMonth = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const monthLabel = view.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const selectedCount = value ? counts.get(value) ?? 0 : 0;

  const shift = (delta: number) =>
    setView((v) => new Date(v.getFullYear(), v.getMonth() + delta, 1));

  return (
    <div className="rounded-2xl border-2 border-primary/50 bg-card p-3 shadow-sm sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => shift(-1)}
          aria-label="Previous month"
          className="rounded-lg p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2 text-base font-bold sm:text-lg">
          <Calendar className="h-5 w-5 text-primary" aria-hidden="true" />
          {monthLabel}
        </div>
        <button
          type="button"
          onClick={() => shift(1)}
          aria-label="Next month"
          className="rounded-lg p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      <div
        aria-hidden="true"
        className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground sm:text-xs"
      >
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
          <div key={`${d}-${i}`}>{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: firstWeekday }, (_, i) => (
          <div key={`blank-${i}`} />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const iso = `${view.getFullYear()}-${String(view.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const count = counts.get(iso) ?? 0;
          const isSelected = iso === value;
          const isToday = iso === todayISO;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => onChange(iso)}
              aria-pressed={isSelected}
              aria-label={`${day} ${monthLabel}${count ? `, ${count} orders` : ", no orders"}`}
              className={[
                "flex aspect-square flex-col items-center justify-center rounded-lg border text-sm transition",
                isSelected
                  ? "border-primary bg-primary font-bold text-primary-foreground"
                  : isToday
                    ? "border-primary/60 bg-primary/10 font-semibold text-foreground"
                    : count > 0
                      ? "border-transparent bg-muted/60 text-foreground hover:border-primary/40"
                      : "border-transparent text-muted-foreground hover:bg-muted",
              ].join(" ")}
            >
              <span className="leading-none">{day}</span>
              {/* Always render the second line so every cell lines up, even when
                  there is no count to show. */}
              <span
                className={[
                  "mt-0.5 text-[10px] leading-none",
                  isSelected
                    ? "text-primary-foreground/90"
                    : count > 0
                      ? "text-primary"
                      : "text-transparent",
                ].join(" ")}
              >
                {count > 0 ? count : "0"}
              </span>
            </button>
          );
        })}
      </div>

      <p className="mt-2 text-center text-[11px] text-muted-foreground" aria-live="polite">
        {value
          ? `${formatDDMMYYYY(value)} — ${selectedCount} order${selectedCount === 1 ? "" : "s"}`
          : "Pick a day"}
      </p>
    </div>
  );
}

/* ---------------- Customers (logged in, never ordered) ---------------- */
function CustomersTab() {
  const [search, setSearch] = useState("");
  const { data, isLoading, error } = useQuery({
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

  const { data: orders = [], isLoading: loadingOrders } = useQuery<Order[]>({
    // Separate key from StatsTab/OrdersTab: this maps rows down to
    // {id, created_at}, and React Query would otherwise hand this tab whatever
    // shape the first tab to mount happened to cache under the same key.
    queryKey: ["admin", "orders", "ids"],
    queryFn: async () => {
      try {
        const rows = await adminListOrders();
        return rows
          .filter(
            (o) =>
              (o.payment_status === "paid" || o.payment_status === "unpaid") &&
              o.fulfillment_status !== "cancelled",
          )
          .map((o) => ({ id: o.id, created_at: o.created_at })) as unknown as Order[];
      } catch {
        return [];
      }
    },
    staleTime: 60_000,
  });

  const { data: items = [], isLoading: loadingItems } = useQuery<OrderItem[]>({
    queryKey: ["admin", "order_items", orders.length, orders[0]?.id ?? ""],
    queryFn: async () => {
      const orderIds = orders.map((o) => o.id);
      if (orderIds.length === 0) return [];
      try {
        return (await adminListOrderItems({ orderIds })) as OrderItem[];
      } catch {
        return [];
      }
    },
    staleTime: 60_000,
  });

  const { data: products = [], isLoading: loadingProducts } = useQuery<Product[]>({
    queryKey: ["admin", "products"],
    queryFn: async () => {
      try {
        const rows = await adminListProducts();
        return [...rows].sort((a, b) => a.name.localeCompare(b.name)) as Product[];
      } catch {
        return [];
      }
    },
    staleTime: 300_000,
  });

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
type PrintMode = "a4" | "thermal";
type PrintScope =
  | {
      kind: "community";
      communityName: string;
      date: string;
      // Set when the press came from inside one payment pile: the sheet
      // then prints ONLY that pile, not both sections.
      payment?: "online" | "cash";
    }
  | {
      kind: "block";
      communityName: string;
      blockName: string;
      date: string;
      payment?: "online" | "cash";
    }
  | { kind: "order"; orderNumber: string }
  | null;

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
  const { data: settings = {} } = useQuery<Record<string, string>>({
    queryKey: ["settings"],
    queryFn: async () => {
      try {
        return await getSettings();
      } catch (err) {
        console.error("Failed to load settings:", err);
        return {};
      }
    },
    staleTime: 30_000,
  });

  const ordersOpen = settings.orders_open !== "false";
  const isMaintenance = settings.maintenance_mode === "true";

  const toggleOrdersOpen = async () => {
    const newValue = ordersOpen ? "false" : "true";
    await adminUpdateSettings({ data: { key: "orders_open", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["admin", "orders-settings"] });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const toggleMaintenance = async () => {
    const newValue = isMaintenance ? "false" : "true";
    await adminUpdateSettings({ data: { key: "maintenance_mode", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["admin", "orders-settings"] });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
    queryClient.invalidateQueries({ queryKey: ["settings"] });
  };

  const { data: communities = [], isLoading: loadingCommunities } = useQuery<Community[]>({
    queryKey: ["admin", "communities"],
    queryFn: async () => {
      try {
        return (await getCommunities()) as Community[];
      } catch (err) {
        console.error("Failed to load communities:", err);
        return [];
      }
    },
    staleTime: 60_000,
  });

  const { data: allOrders = [], isLoading: loadingOrders } = useQuery<Order[]>({
    queryKey: ["admin", "orders"],
    queryFn: async () => {
      try {
        const rows = await adminListOrders();
        return rows.filter(
          (o) =>
            (o.payment_status === "paid" || o.payment_status === "unpaid") &&
            o.fulfillment_status !== "cancelled",
        ) as Order[];
      } catch (err) {
        console.error("Failed to load orders:", err);
        return [];
      }
    },
    staleTime: 30_000,
    // Replaces the old realtime subscription: new orders show up (and buzz)
    // within 10 seconds instead of instantly.
    refetchInterval: 10_000,
  });

  const orderItemsKey = [
    "admin",
    "order_items",
    allOrders.length,
    allOrders[0]?.id ?? "",
  ] as const;
  const fetchOrderItems = async (): Promise<OrderItem[]> => {
    const orderIds = allOrders.map((o) => o.id);
    if (orderIds.length === 0) return [];
    try {
      return (await adminListOrderItems({ orderIds })) as OrderItem[];
    } catch (err) {
      console.error("Failed to load order items:", err);
      return [];
    }
  };
  const { data: items = [], isLoading: loadingItems } = useQuery<OrderItem[]>({
    queryKey: orderItemsKey,
    queryFn: fetchOrderItems,
    staleTime: 30_000,
  });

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
  const { data: adminSettings = {} } = useQuery<Record<string, string>>({
    queryKey: ["settings"],
    queryFn: async () => {
      try {
        return await getSettings();
      } catch {
        return {};
      }
    },
    staleTime: 60_000,
  });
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
function CodQr({
  upiId,
  amount,
  imgClassName,
}: {
  upiId: string;
  amount: number;
  imgClassName: string;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!upiId) return;
    let live = true;
    const text = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
      "Manapalle Products",
    )}&am=${amount.toFixed(2)}&cu=INR`;
    import("qrcode")
      .then((mod) => mod.default.toDataURL(text, { width: 256, margin: 1 }))
      .then((url) => {
        if (live) setSrc(url);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [upiId, amount]);
  if (!src) return null;
  return <img src={src} alt="Scan to pay" className={imgClassName} />;
}

function PrintSheet({
  title,
  orders,
  items,
  upiId,
}: {
  title: string;
  orders: Order[];
  items: OrderItem[];
  upiId: string;
}) {
  // One sheet, two clearly separated sections: money already collected online
  // is not money to collect at the door, so whoever delivers should never have
  // to work out which is which. Empty sections are dropped rather than printed
  // as a header over nothing.
  const { online, cash } = splitByPayment(orders);
  const sections = [
    { heading: "ONLINE PAID", note: "already settled", rows: online },
    { heading: "CASH ON DELIVERY", note: "collect on delivery", rows: cash },
  ].filter((s) => s.rows.length > 0);
  const grandTotal = sumOf(orders);

  return (
    <div
      className="print-page a4-only bg-white p-6 text-black"
      style={{ border: "none", borderRadius: 0 }}
    >
      <div className="mb-4 flex items-center gap-4 border-b-2 border-black pb-3">
        <img src="/MM.jpeg" alt="Logo" className="h-14 w-14 object-contain" />
        <div>
          <h1 className="text-2xl font-bold leading-tight">
            Manapalle
            <span className="block text-sm font-medium">Mutton & Chicken</span>
          </h1>
          <p className="mt-1 text-xs text-gray-500">
            Fresh from the Village, Straight to Your Home &mdash; 9030901233
          </p>
          <p className="mt-1 text-sm font-bold">{title}</p>
          <p className="text-[10px] text-gray-600">Printed: {new Date().toLocaleString()}</p>
        </div>
      </div>

      {sections.length === 0 && <p>No orders.</p>}

      {sections.map((section) => (
        <div key={section.heading} className="mb-6">
          <div className="mb-2 flex items-baseline justify-between gap-2 border-2 border-black bg-black px-2 py-1 text-sm font-bold text-white">
            <span>
              {section.heading}
              <span className="ml-2 font-normal">({section.note})</span>
            </span>
            <span className="whitespace-nowrap">
              {section.rows.length} order{section.rows.length !== 1 ? "s" : ""} &mdash; INR{" "}
              {sumOf(section.rows)}
            </span>
          </div>

          {Array.from(new Set(section.rows.map((o) => o.block_name)))
            .sort()
            .map((blockName) => {
              const blockOrders = section.rows.filter((o) => o.block_name === blockName);
              const blockTotal = sumOf(blockOrders);
              return (
                <div key={blockName} className="mb-5 avoid-break">
                  <h2 className="mb-1.5 border-b-2 border-black px-2 py-0.5 text-sm font-bold bg-gray-100">
                    Block {blockName} &mdash; {blockOrders.length} order
                    {blockOrders.length !== 1 ? "s" : ""}
                  </h2>
                  {blockOrders.map((o) => {
                    const oItems = items.filter((i) => i.order_id === o.id);
                    const showAlt = o.alt_phone && o.alt_phone !== o.phone;
                    return (
                      <div
                        key={o.id}
                        className="mb-3 avoid-break border border-gray-400 p-2 text-xs"
                        style={{ borderRadius: 0 }}
                      >
                        <div className="flex items-baseline justify-between gap-2 border-b border-gray-300 pb-1 font-semibold">
                          <span className="truncate">
                            {o.order_number} &mdash; {o.customer_name}, {o.flat_no || "-"}
                          </span>
                          <span className="whitespace-nowrap text-[10px] text-gray-600">
                            {o.phone}
                            {showAlt ? ` / ${o.alt_phone}` : ""}
                          </span>
                        </div>
                        {o.packing_note && (
                          <div className="mt-1 px-1.5 py-0.5 text-[10px] font-semibold border border-gray-400 inline-block">
                            Note: {o.packing_note}
                          </div>
                        )}
                        <table className="mt-1.5 w-full border-collapse">
                          <thead>
                            <tr className="border-b border-gray-400 text-[10px] text-gray-600">
                              <th className="py-0.5 text-left w-[60%]">Item</th>
                              <th className="py-0.5 text-center w-[20%]">Qty</th>
                              <th className="py-0.5 text-right w-[20%]">Amount</th>
                            </tr>
                          </thead>
                          <tbody>
                            {oItems.map((it) => {
                              const lineAmt = Math.round(Number(it.price) * Number(it.quantity));
                              const qtyDisplay = it.unit + " x" + it.quantity;
                              return (
                                <tr key={it.id} className="border-b border-gray-200">
                                  <td className="py-0.5">{it.product_name}</td>
                                  <td className="py-0.5 text-center">{qtyDisplay}</td>
                                  <td className="py-0.5 text-right">INR {lineAmt}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        {(() => {
                          const fb = feeBreakdown(o, oItems);
                          return fb.fee > 0 ? (
                            <>
                              <div className="mt-0.5 flex justify-between text-[11px] text-gray-600">
                                <span>Subtotal</span>
                                <span>INR {fb.subtotal}</span>
                              </div>
                              <div className="flex justify-between text-[11px] text-gray-600">
                                <span>Platform fee (2%)</span>
                                <span>INR {fb.fee}</span>
                              </div>
                            </>
                          ) : null;
                        })()}
                        <div className="mt-0.5 flex justify-between border-t-2 border-black pt-0.5 font-bold text-xs">
                          <span>
                            Total
                            {section.heading === "CASH ON DELIVERY" ? " (COD — collect)" : ""}
                          </span>
                          <span>INR {Math.round(Number(o.total))}</span>
                        </div>
                        {section.heading === "CASH ON DELIVERY" && upiId && (
                          <div className="mt-2 flex justify-end">
                            <div className="text-center">
                              <CodQr
                                upiId={upiId}
                                amount={Number(o.total)}
                                imgClassName="h-24 w-24"
                              />
                              <p className="mt-1 text-[10px] text-gray-600">
                                Scan to pay · INR {Math.round(Number(o.total))}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <div className="flex justify-between border-t-2 border-black px-2 py-0.5 text-xs font-bold">
                    <span>Block {blockName} Subtotal</span>
                    <span>INR {blockTotal}</span>
                  </div>
                </div>
              );
            })}

          <div className="flex justify-between border-t-2 border-black px-2 py-0.5 text-xs font-bold">
            <span>{section.heading} SUBTOTAL</span>
            <span>INR {sumOf(section.rows)}</span>
          </div>
        </div>
      ))}
      <div className="flex justify-between border-t-4 border-double border-black px-2 py-1 text-sm font-bold">
        <span>
          GRAND TOTAL &mdash; {orders.length} order{orders.length !== 1 ? "s" : ""}
        </span>
        <span>INR {grandTotal}</span>
      </div>
    </div>
  );
}

function ThermalSheet({
  title,
  orders,
  items,
  groupByBlock,
  upiId,
}: {
  title: string;
  orders: Order[];
  items: OrderItem[];
  groupByBlock: boolean;
  upiId: string;
}) {
  const { online, cash } = splitByPayment(orders);
  const sections = [
    { heading: "ONLINE PAID", rows: online },
    { heading: "CASH ON DELIVERY", rows: cash },
  ].filter((s) => s.rows.length > 0);

  // Flatten sections into one list of block groups so every receipt keeps the
  // exact shape it had before; each group remembers which pile it belongs to,
  // and the first group of each pile carries a separator slip when both are
  // printed, so two stacks of paper can never be mixed up.
  const groups = sections.flatMap((section, si) => {
    const blockNames = groupByBlock
      ? Array.from(new Set(section.rows.map((o) => o.block_name))).sort()
      : [null];
    return blockNames.map((blockName, bi) => ({
      key: `${si}-${blockName ?? "all"}`,
      blockName,
      blocks: blockNames,
      section: section.heading,
      banner: sections.length > 1 && bi === 0 ? section : null,
      rows: blockName ? section.rows.filter((o) => o.block_name === blockName) : section.rows,
    }));
  });

  return (
    <div className="thermal-only">
      {groups.map((group) => {
        const { rows: bOrders, blockName } = group;
        const bTotal = sumOf(bOrders);
        return (
          <div key={group.key}>
            {group.banner && (
              <div className="thermal-page">
                <div className="thermal-receipt">
                  <div style={{ textAlign: "center" }}>
                    <img src="/MM.jpeg" alt="Logo" style={{ height: 48, margin: "0 auto" }} />
                  </div>
                  <div
                    style={{
                      textAlign: "center",
                      fontWeight: 800,
                      fontSize: 15,
                      letterSpacing: 1,
                      marginTop: "2mm",
                    }}
                  >
                    {group.banner.heading}
                  </div>
                  <div style={{ textAlign: "center", fontSize: 11, marginTop: "1mm" }}>
                    {group.banner.rows.length} orders &mdash; INR {sumOf(group.banner.rows)}
                  </div>
                  <div style={{ textAlign: "center", fontSize: 10, marginTop: "1mm" }}>
                    {title}
                  </div>
                </div>
              </div>
            )}
            {/* Each order gets its own full receipt */}
            {bOrders.map((o, idx) => {
              const oItems = items.filter((i) => i.order_id === o.id);
              const showAlt = o.alt_phone && o.alt_phone !== o.phone;
              return (
                <div
                  key={o.id}
                  className={"thermal-order" + (idx < bOrders.length - 1 ? " thermal-page" : "")}
                >
                  <div className="thermal-receipt">
                    <div style={{ textAlign: "center" }}>
                      <img src="/MM.jpeg" alt="Logo" style={{ height: 48, margin: "0 auto" }} />
                    </div>
                    <h1 style={{ textAlign: "center", fontSize: 16, letterSpacing: 1 }}>
                      MANAPALLE PRODUCTS
                    </h1>
                    <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                      {new Date(o.created_at).toLocaleString()}
                    </div>
                    <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                      Call: 9030 90 1233
                    </div>
                    <div className="divider-solid" />
                    <div
                      className="row"
                      style={{ borderBottom: "1px solid #000", paddingBottom: "1mm" }}
                    >
                      <b style={{ fontSize: 13 }}>{o.customer_name}</b>
                      <b style={{ fontSize: 12 }}>{o.order_number}</b>
                    </div>
                    <div style={{ fontSize: 11 }}>
                      Flat: {o.flat_no || "-"} | {o.phone}
                    </div>
                    {showAlt && <div style={{ fontSize: 11 }}>Alt: {o.alt_phone}</div>}
                    <div style={{ fontSize: 11, marginBottom: "1mm" }}>
                      {o.community_name} / Block {o.block_name}
                    </div>
                    {!isPaidOnline(o) && (
                      <div
                        style={{
                          border: "2px solid #000",
                          padding: "1.5mm 2mm",
                          marginBottom: "1mm",
                          textAlign: "center",
                        }}
                      >
                        <div style={{ fontSize: 14, fontWeight: 800, letterSpacing: 1 }}>
                          CASH ON DELIVERY
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 800 }}>
                          COLLECT: INR {Math.round(Number(o.total))}
                        </div>
                        {upiId && (
                          <div style={{ marginTop: "2mm" }}>
                            <CodQr
                              upiId={upiId}
                              amount={Number(o.total)}
                              imgClassName="mx-auto block h-[30mm] w-[30mm]"
                            />
                            <div style={{ fontSize: 10, marginTop: "1mm" }}>
                              Scan to pay
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {o.packing_note && (
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          marginTop: "1mm",
                          marginBottom: "1mm",
                        }}
                      >
                        Note: {o.packing_note}
                      </div>
                    )}
                    <table style={{ marginTop: "1mm" }}>
                      <thead>
                        <tr style={{ borderBottom: "1px dashed #000" }}>
                          <th style={{ fontSize: 11, textAlign: "left", paddingBottom: "0.5mm" }}>
                            Item
                          </th>
                          <th style={{ fontSize: 11, textAlign: "center", paddingBottom: "0.5mm" }}>
                            Qty
                          </th>
                          <th style={{ fontSize: 11, textAlign: "right", paddingBottom: "0.5mm" }}>
                            Amt
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {oItems.map((it) => {
                          const lineAmt = Math.round(Number(it.price) * Number(it.quantity));
                          const qtyDisplay = it.unit + " x" + it.quantity;
                          return (
                            <tr key={it.id}>
                              <td style={{ fontSize: 11, paddingTop: "0.5mm" }}>
                                {it.product_name}
                              </td>
                              <td
                                style={{ textAlign: "center", fontSize: 11, paddingTop: "0.5mm" }}
                              >
                                {qtyDisplay}
                              </td>
                              <td style={{ textAlign: "right", fontSize: 11, paddingTop: "0.5mm" }}>
                                INR {lineAmt}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {(() => {
                      const fb = feeBreakdown(o, oItems);
                      return fb.fee > 0 ? (
                        <>
                          <div className="row" style={{ fontSize: 11, marginTop: "1mm" }}>
                            <span>Subtotal</span>
                            <span>INR {fb.subtotal}</span>
                          </div>
                          <div className="row" style={{ fontSize: 11 }}>
                            <span>Platform fee (2%)</span>
                            <span>INR {fb.fee}</span>
                          </div>
                        </>
                      ) : null;
                    })()}
                    <div
                      className="row"
                      style={{
                        borderTop: "2px solid #000",
                        marginTop: "1mm",
                        paddingTop: "1mm",
                        fontWeight: 800,
                        fontSize: 13,
                      }}
                    >
                      <span>TOTAL</span>
                      <span>INR {Math.round(Number(o.total))}</span>
                    </div>
                    <div
                      style={{
                        textAlign: "center",
                        marginTop: "2mm",
                        fontSize: 10,
                        borderTop: "1px dashed #000",
                        paddingTop: "1mm",
                      }}
                    >
                      Thank you! Visit again
                    </div>
                  </div>
                </div>
              );
            })}
            {/* Block summary page */}
            {group.blocks.length > 1 && bOrders.length > 1 && (
              <div className="thermal-page">
                <div className="thermal-receipt">
                  <div style={{ textAlign: "center" }}>
                    <img src="/MM.jpeg" alt="Logo" style={{ height: 48, margin: "0 auto" }} />
                  </div>
                  <h1 style={{ textAlign: "center", fontSize: 16, letterSpacing: 1 }}>
                    MANAPALLE MUTTON
                  </h1>
                  <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                    {new Date().toLocaleString()}
                  </div>
                  <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                    Call: 9030 90 1233
                  </div>
                  <div className="divider-solid" />
                  <div style={{ textAlign: "center", fontWeight: 800, fontSize: 13 }}>
                    {group.section} &mdash; {blockName ? `Block ${blockName}` : "ALL BLOCKS"}
                  </div>
                  <div style={{ fontSize: 11 }}>Orders: {bOrders.length}</div>
                  <div className="divider-solid" />
                  {bOrders.map((o) => (
                    <div key={o.id} className="row" style={{ fontSize: 11, marginBottom: "0.5mm" }}>
                      <span>
                        {o.customer_name} &mdash; {o.order_number}
                      </span>
                      <span>INR {Math.round(Number(o.total))}</span>
                    </div>
                  ))}
                  <div className="divider-solid" />
                  <div className="row" style={{ fontWeight: 800, fontSize: 13 }}>
                    <span>{blockName ? `Block ${blockName}` : group.section} TOTAL</span>
                    <span>INR {bTotal}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Products ---------------- */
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
      try {
        const rows = await getSubcategories();
        return [...rows].sort(
          (a, b) =>
            (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
        ) as Subcategory[];
      } catch {
        return [];
      }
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
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });
      const result = await adminUploadImage({
        data: {
          fileName: `product_${Date.now()}.jpg`,
          base64,
          contentType: file.type || "image/jpeg",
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
  const updatePrice = (p: Product, newPrice: string) => {
    const v = Number(newPrice);
    if (!Number.isFinite(v) || v <= 0) return;
    if (v === p.price) return;
    updateProductMutation.mutate({ id: p.id, updates: { price: v } });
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
      try {
        const rows = await getCategories();
        return (rows as unknown as Category[]).sort(
          (a, b) =>
            (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
        );
      } catch (err) {
        console.error("Failed to load categories:", err);
        return [];
      }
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
      const base64 = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = () => reject(new Error("Failed to read image"));
        reader.readAsDataURL(file);
      });
      const result = await adminUploadImage({
        data: {
          fileName: `category_${category.id}_${Date.now()}.${extension}`,
          base64,
          contentType: file.type,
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
      try {
        const rows = await getCategories();
        return (rows as unknown as Category[]).sort(
          (a, b) =>
            (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
        );
      } catch {
        return [];
      }
    },
    staleTime: 300_000,
  });

  const { data: subcategories = [], isLoading } = useQuery<Subcategory[]>({
    queryKey: ["admin", "subcategories"],
    queryFn: async () => {
      try {
        const rows = await getSubcategories();
        return [...rows].sort(
          (a, b) =>
            (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
        ) as Subcategory[];
      } catch {
        return [];
      }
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
  const [newCommunity, setNewCommunity] = useState("");

  // Popup states
  const [addingCommunity, setAddingCommunity] = useState(false);
  const [editingCommunity, setEditingCommunity] = useState<Community | null>(null);
  const [communityName, setCommunityName] = useState("");
  const [addingBlockFor, setAddingBlockFor] = useState<Community | null>(null);
  const [blockName, setBlockName] = useState("");
  const [editingBlock, setEditingBlock] = useState<Block | null>(null);
  const [editBlockName, setEditBlockName] = useState("");
  const [popupError, setPopupError] = useState("");

  const { data: communities = [], isLoading: loadingCommunities } = useQuery<Community[]>({
    queryKey: ["admin", "communities"],
    queryFn: async () => {
      try {
        return (await getCommunities()) as Community[];
      } catch (err) {
        console.error("Failed to load communities:", err);
        return [];
      }
    },
    staleTime: 300_000,
  });

  const { data: blocks = [], isLoading: loadingBlocks } = useQuery<Block[]>({
    queryKey: ["admin", "blocks"],
    queryFn: async () => {
      try {
        return (await getBlocks()) as Block[];
      } catch (err) {
        console.error("Failed to load blocks:", err);
        return [];
      }
    },
    staleTime: 300_000,
  });

  const addCommunityMutation = useMutation({
    mutationFn: async (name: string) => {
      await adminInsertCommunity({ data: { name } });
    },
    onSuccess: () => {
      setNewCommunity("");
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
  const { data: settings = {}, isLoading } = useQuery<Record<string, string>>({
    queryKey: ["settings"],
    queryFn: async () => {
      try {
        return await getSettings();
      } catch (err) {
        console.error("Failed to load settings:", err);
        return {};
      }
    },
    staleTime: 60_000,
  });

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
  }, [
    settings.maintenance_message,
    settings.popup_sheep,
    settings.popup_users,
    settings.popup_message,
    settings.popup_posters,
    settings.upi_id,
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
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });
      const result = await adminUploadImage({
        data: { fileName, base64, contentType: file.type || "image/jpeg" },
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
