import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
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
  CreditCard,
  Banknote,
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
import { supabase } from "@/integrations/supabase/client";
import { getPhone, getRole, getAdminToken } from "@/lib/session";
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
  adminRemoveProductImage,
  adminDeleteOrder,
  adminDeleteAllOrders,
  getSiteVisitorCount,
} from "@/lib/admin-operations.server";
import { adminUploadImage } from "@/lib/upload-image.server";
import { adminDeleteStorageImage } from "@/lib/admin-operations.server";

type Product = {
  id: string;
  name: string;
  unit: string;
  price: number;
  active: boolean;
  category: string;
  subcategory?: string | null;
  image_url?: string | null;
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
type CategoryQueryClient = {
  from: (table: "categories") => {
    select: (columns: string) => Promise<{ data: unknown[] | null; error: unknown | null }>;
  };
};

const categoryQueryClient = supabase as unknown as CategoryQueryClient;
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
  payment_method: string | null;
  created_at: string;
};
type OrderItem = {
  id: string;
  order_id: string;
  product_name: string;
  unit: string;
  price: number;
  quantity: number;
};

const ORDERS_PER_PAGE = 50;

export const Route = createFileRoute("/admin")({
  component: AdminPage,
  head: () => ({ meta: [{ title: "Admin - Manapalle Products" }] }),
});

type Tab =
  | "stats"
  | "orders"
  | "items"
  | "products"
  | "categories"
  | "subcategories"
  | "communities"
  | "settings";

function AdminPage() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>("orders");
  const [authed, setAuthed] = useState(false);

  useEffect(() => {
    const p = getPhone();
    const role = getRole();
    const token = getAdminToken();
    if (!p || role !== "admin") {
      navigate({ to: "/login" });
    } else if (!token) {
      // Signed admin token missing or cleared (e.g. pre-auth session) -> re-login.
      navigate({ to: "/admin-login" });
    } else {
      setAuthed(true);
    }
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
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .in("payment_status", ["paid", "unpaid"])
        .order("created_at", { ascending: false });
      if (error) {
        console.error("Failed to load orders:", error);
        return [];
      }
      return (data as Order[]) || [];
    },
    staleTime: 60_000,
  });

  const { data: items = [], isLoading: loadingItems } = useQuery<OrderItem[]>({
    queryKey: ["admin", "order_items"],
    queryFn: async () => {
      const { data, error } = await supabase.from("order_items").select("*");
      if (error) {
        console.error("Failed to load order items:", error);
        return [];
      }
      return (data as OrderItem[]) || [];
    },
    staleTime: 60_000,
  });

  const { data: products = [], isLoading: loadingProducts } = useQuery<Product[]>({
    queryKey: ["admin", "products"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id, name, unit, price, image_url, active, category, created_at, stock")
        .order("name");
      if (error) {
        console.error("Failed to load products:", error);
        return [];
      }
      return (data as Product[]) || [];
    },
    staleTime: 300_000,
  });

  const { data: siteVisitCount = 0 } = useQuery<number>({
    queryKey: ["admin", "site_visitor_count"],
    queryFn: async () => {
      const res = await getSiteVisitorCount();
      return res.count || 0;
    },
    staleTime: 60_000,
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
            <TrendingUp className="h-5 w-5 shrink-0" /> Website Visits
          </div>
          <div className="mt-2 text-2xl font-bold sm:text-3xl">{siteVisitCount}</div>
        </div>
        <div className="rounded-xl border bg-primary/10 p-4 ring-2 ring-primary sm:p-6">
          <div className="flex items-center gap-2 text-sm font-semibold text-primary sm:text-base">
            <Users className="h-5 w-5 shrink-0" /> Visits Without Order
          </div>
          <div className="mt-2 text-3xl font-extrabold text-primary sm:text-4xl">
            {Math.max(0, siteVisitCount - uniqueCustomers)}
          </div>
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

/** Local YYYY-MM-DD key for a date (matches todayDateString's format). */
function toDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** True when an order was placed on the given YYYY-MM-DD (local time). */
function isOrderOnDate(createdAt: string, yyyymmdd: string): boolean {
  if (!yyyymmdd) return false;
  return toDateKey(new Date(createdAt)) === yyyymmdd;
}

/** Splits orders of a day into Pay Online vs Cash on Delivery. */
function splitByPayment(orders: Order[]): { online: Order[]; cod: Order[] } {
  const cod = orders.filter((o) => o.payment_method === "cod");
  const online = orders.filter((o) => o.payment_method !== "cod");
  return { online, cod };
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
 * Month-grid calendar used inside the community popup. Shows how many orders
 * fell on each date (badge); dates with no orders are greyed out.
 */
function OrderCalendarPicker({
  orders,
  value,
  onChange,
}: {
  orders: Order[];
  value: string;
  onChange: (v: string) => void;
}) {
  const seed = value ? new Date(`${value}T00:00:00`) : new Date();
  const [month, setMonth] = useState(() => new Date(seed.getFullYear(), seed.getMonth(), 1));

  const counts = new Map<string, number>();
  for (const o of orders) {
    const key = toDateKey(new Date(o.created_at));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const year = month.getFullYear();
  const mIdx = month.getMonth();
  const leadingBlanks = new Date(year, mIdx, 1).getDay(); // 0 = Sunday
  const daysInMonth = new Date(year, mIdx + 1, 0).getDate();
  const monthKey = `${year}-${String(mIdx + 1).padStart(2, "0")}`;
  const todayKey = todayDateString();

  const cells: (number | null)[] = [
    ...Array.from({ length: leadingBlanks }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  return (
    <div className="rounded-2xl border bg-background p-3 sm:p-4">
      <div className="mb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setMonth(new Date(year, mIdx - 1, 1))}
          aria-label="Previous month"
          className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2 text-sm font-bold sm:text-base">
          <Calendar className="h-4 w-4 text-primary" />
          {month.toLocaleString("en-IN", { month: "long", year: "numeric" })}
        </div>
        <button
          type="button"
          onClick={() => setMonth(new Date(year, mIdx + 1, 1))}
          aria-label="Next month"
          className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      <div className="grid grid-cols-7 gap-1 pb-1 text-center text-[11px] font-semibold text-muted-foreground sm:text-xs">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
          <div key={`${d}-${i}`} className="py-0.5">
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {cells.map((day, i) => {
          if (day === null) return <div key={`blank-${i}`} />;
          const key = `${monthKey}-${String(day).padStart(2, "0")}`;
          const count = counts.get(key) ?? 0;
          const isSelected = value === key;
          const isToday = key === todayKey;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onChange(key)}
              aria-pressed={isSelected}
              title={count > 0 ? `${count} order${count !== 1 ? "s" : ""}` : "No orders"}
              className={`flex aspect-square flex-col items-center justify-center gap-0.5 rounded-lg border text-sm font-medium transition sm:text-base ${
                isSelected
                  ? "border-primary bg-primary text-primary-foreground shadow-sm"
                  : count > 0
                    ? "border-primary/40 bg-card text-foreground hover:border-primary hover:shadow-sm"
                    : "border-transparent text-muted-foreground/45 hover:bg-muted"
              } ${isToday && !isSelected ? "ring-1 ring-primary/50" : ""}`}
            >
              <span className="leading-none">{day}</span>
              {count > 0 && (
                <span
                  className={`rounded-full px-1 text-[9px] font-bold leading-tight sm:text-[10px] ${
                    isSelected ? "bg-primary-foreground/25 text-primary-foreground" : "bg-green-100 text-green-700"
                  }`}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <p className="mt-2 text-center text-[11px] text-muted-foreground sm:text-xs">
        Green number = orders that day · greyed = no orders
      </p>
    </div>
  );
}

function ItemSalesTab() {
  const [selectedDate, setSelectedDate] = useState<string>(todayDateString());
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [sortBy, setSortBy] = useState<"revenue" | "quantity">("revenue");

  const { data: orders = [], isLoading: loadingOrders } = useQuery<Order[]>({
    queryKey: ["admin", "orders"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("id, created_at")
        .in("payment_status", ["paid", "unpaid"])
        .order("created_at", { ascending: false });
      if (error) return [];
      return (data as Order[]) || [];
    },
    staleTime: 60_000,
  });

  const { data: items = [], isLoading: loadingItems } = useQuery<OrderItem[]>({
    queryKey: ["admin", "order_items"],
    queryFn: async () => {
      const { data, error } = await supabase.from("order_items").select("*");
      if (error) return [];
      return (data as OrderItem[]) || [];
    },
    staleTime: 60_000,
  });

  const { data: products = [], isLoading: loadingProducts } = useQuery<Product[]>({
    queryKey: ["admin", "products"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id, name, unit, price, active, image_url, category, stock")
        .order("name");
      if (error) return [];
      return (data as Product[]) || [];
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

  // Get current stock from products
  const productStockMap = new Map<string, number | null>();
  products.forEach((p) => productStockMap.set(p.name, p.stock ?? null));

  // Aggregate by product
  const productMap = new Map<string, ItemStat>();
  filteredItems.forEach((it) => {
    const existing = productMap.get(it.product_name);
    const amt = Number(it.price) * Number(it.quantity);
    const kg = unitToKg(it.unit, it.quantity);
    const pcs = unitCount(it.unit, it.quantity);
    if (existing) {
      existing.qty += it.quantity;
      existing.kgSold += kg;
      existing.pcsSold += pcs;
      existing.revenue += amt;
      existing.orderCount += 1;
    } else {
      productMap.set(it.product_name, {
        name: it.product_name,
        unit: it.unit,
        qty: it.quantity,
        kgSold: kg,
        pcsSold: pcs,
        revenue: amt,
        orderCount: 1,
        currentStock: productStockMap.get(it.product_name) ?? null,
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
            {category === "all" ? "All" : category.charAt(0).toUpperCase() + category.slice(1)} â€”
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

      {/* Tables â€” show split or combined */}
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
type PaymentFilter = "online" | "cod";
type PrintScope =
  | { kind: "community"; communityName: string }
  | { kind: "block"; communityName: string; blockName: string }
  | { kind: "order"; orderNumber: string }
  | { kind: "community-date"; communityName: string; date: string; payment: PaymentFilter }
  | null;

function OrdersTab() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string>("");
  const [modalDate, setModalDate] = useState<string>("");
  const [printMode, setPrintMode] = useState<PrintMode>("a4");
  const [printScope, setPrintScope] = useState<PrintScope>(null);
  const [page, setPage] = useState(0);
  const [selectedDate, setSelectedDate] = useState<string>(todayDateString());
  const [newOrderAlert, setNewOrderAlert] = useState<Order | null>(null);
  const { data: settings = {} } = useQuery<Record<string, string>>({
    queryKey: ["admin", "orders-settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("settings").select("*");
      if (error) return {};
      const map: Record<string, string> = {};
      (data || []).forEach((s) => {
        map[s.key] = s.value;
      });
      return map;
    },
    staleTime: 30_000,
  });

  const ordersOpen = settings.orders_open !== "false";
  const isMaintenance = settings.maintenance_mode === "true";

  const toggleOrdersOpen = async () => {
    const newValue = ordersOpen ? "false" : "true";
    await adminUpdateSettings({ data: { key: "orders_open", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["admin", "orders-settings"] });
    queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
  };

  const toggleMaintenance = async () => {
    const newValue = isMaintenance ? "false" : "true";
    await adminUpdateSettings({ data: { key: "maintenance_mode", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["admin", "orders-settings"] });
    queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
  };

  const { data: communities = [], isLoading: loadingCommunities } = useQuery<Community[]>({
    queryKey: ["admin", "communities"],
    queryFn: async () => {
      const { data, error } = await supabase.from("communities").select("*").order("name");
      if (error) {
        console.error("Failed to load communities:", error);
        return [];
      }
      return (data as Community[]) || [];
    },
    staleTime: 60_000,
  });

  const { data: allOrders = [], isLoading: loadingOrders } = useQuery<Order[]>({
    queryKey: ["admin", "orders"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .in("payment_status", ["paid", "unpaid"])
        .order("created_at", { ascending: false });
      if (error) {
        console.error("Failed to load orders:", error);
        return [];
      }
      return (data as Order[]) || [];
    },
    staleTime: 30_000,
  });

  const { data: items = [], isLoading: loadingItems } = useQuery<OrderItem[]>({
    queryKey: ["admin", "order_items"],
    queryFn: async () => {
      const { data, error } = await supabase.from("order_items").select("*");
      if (error) {
        console.error("Failed to load order items:", error);
        return [];
      }
      return (data as OrderItem[]) || [];
    },
    staleTime: 30_000,
  });

  // Buzzer sound for new orders - try Web Audio API, fallback to HTMLAudioElement
  const audioCtxRef = useRef<AudioContext | null>(null);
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

  // Real-time listener for new orders
  useEffect(() => {
    const channel = supabase
      .channel("orders-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, (payload) => {
        const newOrder = payload.new as Order | null;
        const eventType = payload.eventType;
        if (newOrder) {
          // Only buzz for REAL orders: cash orders on insert, and online
          // orders the moment their payment flips to "paid". Pre-payment
          // placeholders (payment_status "pending"/"failed") must not alert.
          const isRealInsert =
            eventType === "INSERT" &&
            (newOrder.payment_status === "paid" || newOrder.payment_status === "unpaid");
          const justPaid = eventType === "UPDATE" && newOrder.payment_status === "paid";
          if (isRealInsert || justPaid) {
            playBuzzer();
            setNewOrderAlert(newOrder);
            setTimeout(() => setNewOrderAlert(null), 5000);
          }
        }
        queryClient.invalidateQueries({ queryKey: ["admin", "orders"] });
        queryClient.invalidateQueries({ queryKey: ["admin", "order_items"] });
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient, playBuzzer]);

  const isLoading = loadingCommunities || loadingOrders || loadingItems;

  const doPrint = useCallback((mode: PrintMode, scope: PrintScope) => {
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
        }, 1000);
      }, 500);
    }, 500);
  }, []);

  const doBtPrint = useCallback(
    async (order: Order) => {
      const orderItems = items.filter((i) => i.order_id === order.id);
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
        date: new Date(order.created_at).toLocaleString(),
      };
      const ok = await btPrintReceipt(receipt);
      if (!ok) alert("Print failed. Check printer connection.");
    },
    [items],
  );

  const doBtPrintBatch = useCallback(
    async (orders: Order[]) => {
      const receipts: ReceiptData[] = orders.map((o) => {
        const oItems = items.filter((i) => i.order_id === o.id);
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
      await adminDeleteAllOrders({ data: {} });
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
      const escape = (s: string) => `"${(s || "").replace(/"/g, '""')}"`;
      rows.push(
        [
          o.order_number,
          escape(date),
          escape(o.customer_name),
          escape(o.flat_no),
          o.phone,
          o.alt_phone || "",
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
  const communityOrders = selectedCommunity
    ? allOrders.filter((o) => o.community_name === selectedCommunity.name)
    : [];

  const dateFilteredOrders = selectedDate
    ? allOrders.filter((o) => {
        const d = new Date(o.created_at);
        const [y, m, dd] = selectedDate.split("-").map(Number);
        const sel = new Date(y, m - 1, dd);
        return d.toDateString() === sel.toDateString();
      })
    : allOrders;

  const totalPages = Math.ceil(dateFilteredOrders.length / ORDERS_PER_PAGE);
  const currentPage = Math.min(page, Math.max(0, totalPages - 1));
  const paginatedOrders = dateFilteredOrders.slice(
    currentPage * ORDERS_PER_PAGE,
    (currentPage + 1) * ORDERS_PER_PAGE,
  );

  // Orders of the picked date inside the community popup (all three derived
  // from communityOrders only, so nothing from other days/dates leaks in).
  const dayOrders = modalDate
    ? communityOrders.filter((o) => isOrderOnDate(o.created_at, modalDate))
    : [];
  const { online: dayOnline, cod: dayCod } = splitByPayment(dayOrders);
  const dayBlocks = Array.from(new Set(dayOrders.map((o) => o.block_name))).sort();

  let printOrders: Order[] = [];
  let printTitle = "";
  if (printScope?.kind === "community") {
    printOrders = allOrders.filter((o) => o.community_name === printScope.communityName);
    printTitle = printScope.communityName;
  } else if (printScope?.kind === "community-date") {
    printOrders = allOrders.filter(
      (o) =>
        o.community_name === printScope.communityName &&
        isOrderOnDate(o.created_at, printScope.date) &&
        (printScope.payment === "cod"
          ? o.payment_method === "cod"
          : o.payment_method !== "cod"),
    );
    printTitle = `${printScope.communityName} · ${formatDDMMYYYY(printScope.date)} · ${
      printScope.payment === "cod" ? "Cash on Delivery" : "Pay Online"
    }`;
  } else if (printScope?.kind === "block") {
    printOrders = allOrders.filter(
      (o) => o.community_name === printScope.communityName && o.block_name === printScope.blockName,
    );
    printTitle = `${printScope.communityName} - Block ${printScope.blockName}`;
  } else if (printScope?.kind === "order") {
    printOrders = allOrders.filter((o) => o.order_number === printScope.orderNumber);
    printTitle = "Single Order";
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
              onClick={() => {
                setSelected(c.id);
                setModalDate("");
              }}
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
              <div>
                <h2 className="text-lg font-semibold">{selectedCommunity.name}</h2>
                <p className="text-xs text-muted-foreground">
                  {communityOrders.length} order{communityOrders.length !== 1 ? "s" : ""} in total —
                  pick a date
                </p>
              </div>
              <button
                onClick={() => {
                  setSelected("");
                  setModalDate("");
                }}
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

            {/* Step 1 — pick a date (only this community's orders) */}
            <OrderCalendarPicker
              orders={communityOrders}
              value={modalDate}
              onChange={setModalDate}
            />

            {!modalDate && (
              <p className="mt-3 rounded-xl border border-dashed p-3 text-center text-sm text-muted-foreground">
                Select a date above to view and print only that day's orders.
              </p>
            )}

            {/* Step 2 — that date's orders, with separate Online / COD prints */}
            {modalDate && (
              <div className="mt-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold sm:text-base">
                    Orders on {formatDDMMYYYY(modalDate)} — {dayOrders.length}
                  </h3>
                  <button
                    onClick={() => setModalDate("")}
                    className="text-xs text-muted-foreground underline hover:text-foreground"
                  >
                    Clear date
                  </button>
                </div>

                {dayOrders.length === 0 ? (
                  <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
                    No orders in {selectedCommunity.name} on {formatDDMMYYYY(modalDate)}.
                  </p>
                ) : (
                  <>
                    <div className="mb-4 grid gap-3 sm:grid-cols-2">
                      <PrintGroup
                        label="Pay Online"
                        icon={<CreditCard className="h-4 w-4" />}
                        count={dayOnline.length}
                        tone="text-primary"
                        onPrint={(mode) =>
                          doPrint(mode, {
                            kind: "community-date",
                            communityName: selectedCommunity.name,
                            date: modalDate,
                            payment: "online",
                          })
                        }
                        onBt={() => doBtPrintBatch(dayOnline)}
                      />
                      <PrintGroup
                        label="Cash on Delivery"
                        icon={<Banknote className="h-4 w-4" />}
                        count={dayCod.length}
                        tone="text-amber-600"
                        onPrint={(mode) =>
                          doPrint(mode, {
                            kind: "community-date",
                            communityName: selectedCommunity.name,
                            date: modalDate,
                            payment: "cod",
                          })
                        }
                        onBt={() => doBtPrintBatch(dayCod)}
                      />
                    </div>

                    <div className="mb-3 grid gap-2 sm:grid-cols-2">
                      {dayBlocks.map((blockName) => {
                        const bOrders = dayOrders.filter((o) => o.block_name === blockName);
                        return (
                          <div
                            key={blockName}
                            className="flex items-center justify-between rounded-md border bg-background px-3 py-2"
                          >
                            <div className="text-sm font-semibold">Block {blockName}</div>
                            <div className="text-xs text-muted-foreground">
                              {bOrders.length} order{bOrders.length !== 1 ? "s" : ""}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="space-y-2">
                      {dayOrders.map((o) => (
                        <div
                          key={o.id}
                          className="flex items-center justify-between gap-2 rounded-lg border bg-background px-3 py-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-sm font-bold text-primary">
                                {o.order_number}
                              </span>
                              {o.payment_method === "cod" && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-700">
                                  COD
                                </span>
                              )}
                            </div>
                            <div className="truncate text-xs text-muted-foreground">
                              {o.customer_name} · Flat {o.flat_no || "-"} · Block {o.block_name}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="text-sm font-bold">
                              INR {Math.round(Number(o.total))}
                            </span>
                            <button
                              onClick={() =>
                                doPrint("thermal", { kind: "order", orderNumber: o.order_number })
                              }
                              title="Print this receipt"
                              className="rounded bg-secondary px-2 py-1 text-xs"
                            >
                              <Receipt className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {!selected && (
        <div className="no-print rounded-lg border bg-card p-6 text-center text-muted-foreground">
          Select a community above to view and print its orders (grouped by block).
        </div>
      )}

      {printScope && printMode === "a4" && (
        <PrintSheet title={printTitle} orders={printOrders} items={items} />
      )}
      {printScope && printMode === "thermal" && (
        <ThermalSheet
          title={printTitle}
          orders={printOrders}
          items={items}
          groupByBlock={printScope.kind === "community" || printScope.kind === "community-date"}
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
        <div className="mb-4">
          <DateCalendarPicker
            value={selectedDate}
            onChange={(v) => {
              setSelectedDate(v);
              setPage(0);
            }}
          />
        </div>
        <div className="no-print mb-4 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-muted-foreground">
            Orders for {formatDDMMYYYY(selectedDate)} ({dateFilteredOrders.length})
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

        {/* Mobile: card view */}
        <div className="space-y-4 md:hidden">
          {paginatedOrders.map((o) => (
            <div key={o.id} className="rounded-xl border bg-card p-5">
              <div className="flex items-start justify-between">
                <div>
                  <span className="font-mono font-bold text-primary text-lg">{o.order_number}</span>
                  {o.payment_method === "cod" && (
                    <span className="ml-2 rounded bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-700">
                      COD
                    </span>
                  )}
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
          {dateFilteredOrders.length === 0 && (
            <div className="rounded-lg border bg-card p-4 text-center text-muted-foreground">
              No orders for {formatDDMMYYYY(selectedDate)}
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
                    {o.payment_method === "cod" && (
                      <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-700">
                        COD
                      </span>
                    )}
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
                    <div className="flex justify-end gap-2">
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
              {dateFilteredOrders.length === 0 && (
                <tr>
                  <td colSpan={10} className="p-5 text-center text-muted-foreground text-base">
                    No orders for {formatDDMMYYYY(selectedDate)}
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

/** A4 / Thermal / BT print buttons for one payment group (Online vs COD). */
function PrintGroup({
  label,
  icon,
  count,
  tone,
  onPrint,
  onBt,
}: {
  label: string;
  icon: React.ReactNode;
  count: number;
  tone: string;
  onPrint: (mode: PrintMode) => void;
  onBt: () => void;
}) {
  const empty = count === 0;
  return (
    <div className={`rounded-xl border p-3 ${empty ? "opacity-60" : ""}`}>
      <div className="mb-2 flex items-center gap-2 text-sm font-bold">
        <span className={tone}>{icon}</span>
        <span>{label}</span>
        <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">
          {count}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={empty}
          onClick={() => onPrint("a4")}
          className="flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Printer className="h-3.5 w-3.5" /> A4
        </button>
        <button
          type="button"
          disabled={empty}
          onClick={() => onPrint("thermal")}
          className="flex items-center gap-1 rounded-md bg-secondary px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Receipt className="h-3.5 w-3.5" /> Thermal
        </button>
        {isPrinterConnected() && (
          <button
            type="button"
            disabled={empty}
            onClick={onBt}
            className="flex items-center gap-1 rounded-md bg-green-700 px-3 py-1.5 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Bluetooth className="h-3.5 w-3.5" /> BT
          </button>
        )}
      </div>
      {empty && (
        <p className="mt-1.5 text-[11px] text-muted-foreground">No orders in this group</p>
      )}
    </div>
  );
}

function PrintSheet({
  title,
  orders,
  items,
}: {
  title: string;
  orders: Order[];
  items: OrderItem[];
}) {
  const blocks = Array.from(new Set(orders.map((o) => o.block_name))).sort();
  const grandTotal = Math.round(orders.reduce((s, o) => s + Number(o.total), 0));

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
            Fresh from the Village, Straight to Your Home â€” 9030901233
          </p>
          <p className="mt-1 text-sm font-bold">{title}</p>
          <p className="text-[10px] text-gray-600">Printed: {new Date().toLocaleString()}</p>
        </div>
      </div>

      {blocks.length === 0 && <p>No orders.</p>}

      {blocks.map((blockName) => {
        const blockOrders = orders.filter((o) => o.block_name === blockName);
        const blockTotal = Math.round(blockOrders.reduce((s, o) => s + Number(o.total), 0));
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
                  {o.payment_method === "cod" && (
                    <div className="mt-1 ml-1 inline-block border border-black px-1.5 py-0.5 text-[10px] font-bold">
                      COD — collect INR {Math.round(Number(o.total))} cash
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
                  <div className="mt-0.5 flex justify-between border-t-2 border-black pt-0.5 font-bold text-xs">
                    <span>Total</span>
                    <span>INR {Math.round(Number(o.total))}</span>
                  </div>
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
}: {
  title: string;
  orders: Order[];
  items: OrderItem[];
  groupByBlock: boolean;
}) {
  const blocks = groupByBlock
    ? Array.from(new Set(orders.map((o) => o.block_name))).sort()
    : [null];

  return (
    <div className="thermal-only">
      {blocks.map((blockName) => {
        const bOrders = blockName ? orders.filter((o) => o.block_name === blockName) : orders;
        const bTotal = Math.round(bOrders.reduce((s, o) => s + Number(o.total), 0));
        return (
          <div key={blockName ?? "all"}>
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
                    {o.payment_method === "cod" && (
                      <div style={{ fontSize: 12, fontWeight: 800, marginBottom: "1mm" }}>
                        COD — Collect INR {Math.round(Number(o.total))} cash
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
            {blocks.length > 1 && bOrders.length > 1 && (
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
                    {title} â€” {blockName ? `Block ${blockName}` : ""}
                  </div>
                  <div style={{ fontSize: 11 }}>Orders: {bOrders.length}</div>
                  <div className="divider-solid" />
                  {bOrders.map((o) => (
                    <div key={o.id} className="row" style={{ fontSize: 11, marginBottom: "0.5mm" }}>
                      <span>
                        {o.customer_name} â€” {o.order_number}
                      </span>
                      <span>INR {Math.round(Number(o.total))}</span>
                    </div>
                  ))}
                  <div className="divider-solid" />
                  <div className="row" style={{ fontWeight: 800, fontSize: 13 }}>
                    <span>{blockName ? `Block ${blockName}` : "GRAND"} TOTAL</span>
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
function ProductsTab() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("kg");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState("");
  const [category, setCategory] = useState("");
  const [subcategory, setSubcategory] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [uploadingId, setUploadingId] = useState<string | null>(null);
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
  });
  const [editError, setEditError] = useState("");

  const {
    data: products = [],
    isLoading,
    error: productsError,
  } = useQuery<Product[]>({
    queryKey: ["admin", "products"],
    queryFn: async () => {
      // Try full column set first; fall back to minimal columns if the hosted DB
      // is missing newer migrations (stock/priority/subcategory). Previously this
      // returned [] silently and the shop looked empty.
      const full = await supabase
        .from("products")
        .select(
          "id, name, unit, price, image_url, active, category, subcategory, created_at, stock, priority, description",
        )
        .order("priority", { ascending: true, nullsFirst: false });
      if (!full.error) return (full.data as unknown as Product[]) || [];
      console.error("Failed to load products (full):", full.error);
      const minimal = await supabase
        .from("products")
        .select("id, name, unit, price, image_url, active, category")
        .order("name");
      if (minimal.error) {
        console.error("Failed to load products (minimal):", minimal.error);
        throw minimal.error;
      }
      return ((minimal.data as Product[]) || []).map((p) => ({
        ...p,
        subcategory: null,
        stock: null,
        priority: null,
      }));
    },
    staleTime: 300_000,
    retry: 1,
  });

  const { data: categories = [], error: categoriesError } = useQuery<Category[]>({
    queryKey: ["admin", "categories"],
    queryFn: async () => {
      const { data, error } = await categoryQueryClient
        .from("categories")
        .select("id, name, slug, priority");
      if (error) throw error;
      return ((data as unknown as Category[]) || []).sort(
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

  const categoryOptions = categories.map((item) => ({ slug: item.slug, name: item.name }));

  const { data: subcategories = [] } = useQuery<Subcategory[]>({
    queryKey: ["admin", "subcategories"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subcategories")
        .select("id, category_slug, name, slug, priority")
        .order("priority", { ascending: true, nullsFirst: false });
      if (error) return [];
      return (data as Subcategory[]) || [];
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

  useEffect(() => {
    const channel = supabase
      .channel("admin-products-stock")
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => {
        queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const addMutation = useMutation({
    mutationFn: async () => {
      await adminInsertProduct({
        data: {
          name: name.trim(),
          unit,
          price: Number(price),
          stock: stock.trim() === "" ? null : stock.trim(),
          image_url: imageUrl.trim() || null,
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
      setImageUrl("");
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

  const uploadNewProductImage = async (file: File) => {
    try {
      setUploadingNew(true);
      setFormError("");
      const ext = file.name.split(".").pop() || "jpg";
      const fileName = `new_${Date.now()}.${ext}`;
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve((reader.result as string).split(",")[1]);
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });
      const result = await adminUploadImage({
        data: { fileName, base64, contentType: file.type || "image/jpeg" },
      });
      setImageUrl(result.publicUrl);
    } catch (err: unknown) {
      setFormError(
        "Image upload failed: " + (err instanceof Error ? err.message : "Unknown error"),
      );
    } finally {
      setUploadingNew(false);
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
        },
      },
      { onSuccess: () => closeEdit() },
    );
  };

  const updateImageMutation = useMutation({
    mutationFn: async ({ id, image_url }: { id: string; image_url: string | null }) => {
      await adminUpdateProduct({ data: { id, updates: { image_url } } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["products", "active"] });
    },
  });

  const removeImageMutation = useMutation({
    mutationFn: async ({ productId, imageUrl }: { productId: string; imageUrl: string }) => {
      await adminRemoveProductImage({ data: { productId, imageUrl } });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "products"] });
      queryClient.invalidateQueries({ queryKey: ["products", "active"] });
    },
  });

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

  const handleFileUpload = async (p: Product, file: File) => {
    try {
      setUploadingId(p.id);
      const ext = file.name.split(".").pop();
      const fileName = `${p.id}_${Date.now()}.${ext}`;

      const reader = new FileReader();
      const base64 = await new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const result = reader.result as string;
          resolve(result.split(",")[1]);
        };
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });

      const result = await adminUploadImage({
        data: { fileName, base64, contentType: file.type },
      });

      await updateImageMutation.mutateAsync({ id: p.id, image_url: result.publicUrl });
    } catch (err: unknown) {
      alert("Image upload failed: " + (err instanceof Error ? err.message : "Unknown error"));
    } finally {
      setUploadingId(null);
    }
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
          Failed to load products: {(productsError as Error).message}. Check Supabase migrations and
          env vars.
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
              <th className="p-3">Image Options</th>
              <th className="p-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filteredProducts.map((p) => (
              <tr key={p.id} className="border-t">
                <td className="p-3">
                  {p.image_url ? (
                    <img
                      src={p.image_url}
                      alt={p.name}
                      className="h-14 w-14 rounded-xl object-cover border shadow-sm"
                    />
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
                <td className="p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      id={`image-upload-${p.id}`}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleFileUpload(p, file);
                      }}
                    />
                    <label
                      htmlFor={`image-upload-${p.id}`}
                      className="cursor-pointer rounded-xl border bg-background px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
                    >
                      {uploadingId === p.id ? "Uploading..." : "Upload File"}
                    </label>
                    {p.image_url && (
                      <button
                        onClick={() =>
                          removeImageMutation.mutate({ productId: p.id, imageUrl: p.image_url! })
                        }
                        disabled={removeImageMutation.isPending}
                        className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 hover:bg-red-100 disabled:opacity-50"
                      >
                        {removeImageMutation.isPending ? "Removing..." : "Remove Image"}
                      </button>
                    )}
                  </div>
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
                <img
                  src={p.image_url}
                  alt={p.name}
                  className="h-20 w-20 shrink-0 rounded-xl object-cover border shadow-sm"
                />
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

            {/* Image Upload */}
            <div className="mb-3">
              <label className="block text-[10px] font-medium text-muted-foreground uppercase tracking-wider mb-1">
                Product Image
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  id={`image-upload-m-${p.id}`}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileUpload(p, file);
                  }}
                />
                <label
                  htmlFor={`image-upload-m-${p.id}`}
                  className="flex-1 cursor-pointer rounded-lg border bg-background px-3 py-2 text-sm font-medium text-center hover:bg-muted transition"
                >
                  {uploadingId === p.id
                    ? "Uploading..."
                    : p.image_url
                      ? "Change Image"
                      : "Upload Image"}
                </label>
                {p.image_url && (
                  <button
                    onClick={() =>
                      removeImageMutation.mutate({ productId: p.id, imageUrl: p.image_url! })
                    }
                    disabled={removeImageMutation.isPending}
                    className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 hover:bg-red-100 disabled:opacity-50 flex items-center gap-1"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="2"
                        d="M6 18L18 6M6 6l12 12"
                      />
                    </svg>
                    Remove
                  </button>
                )}
              </div>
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
                  Product Image
                </label>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border bg-background px-4 py-3 text-sm font-medium hover:bg-muted">
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) uploadNewProductImage(file);
                      e.target.value = "";
                    }}
                  />
                  {uploadingNew
                    ? "Uploading..."
                    : imageUrl
                      ? "Replace uploaded image"
                      : "Upload image from device"}
                </label>
                {imageUrl && (
                  <img
                    src={imageUrl}
                    alt="Preview"
                    className="mt-3 h-24 w-24 rounded-xl border object-cover"
                  />
                )}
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
      const { data, error } = await categoryQueryClient
        .from("categories")
        .select("id, name, slug, priority, image_url");
      if (error) {
        console.error("Failed to load categories:", error);
        return [];
      }
      return ((data as unknown as Category[]) || []).sort(
        (a, b) => (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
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
      const { data, error } = await categoryQueryClient
        .from("categories")
        .select("id, name, slug, priority");
      if (error) return [];
      return ((data as unknown as Category[]) || []).sort(
        (a, b) => (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
      );
    },
    staleTime: 300_000,
  });

  const { data: subcategories = [], isLoading } = useQuery<Subcategory[]>({
    queryKey: ["admin", "subcategories"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subcategories")
        .select("id, category_slug, name, slug, priority")
        .order("priority", { ascending: true, nullsFirst: false });
      if (error) return [];
      return (data as Subcategory[]) || [];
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
      const { data, error } = await supabase.from("communities").select("*").order("name");
      if (error) {
        console.error("Failed to load communities:", error);
        return [];
      }
      return (data as Community[]) || [];
    },
    staleTime: 300_000,
  });

  const { data: blocks = [], isLoading: loadingBlocks } = useQuery<Block[]>({
    queryKey: ["admin", "blocks"],
    queryFn: async () => {
      const { data, error } = await supabase.from("blocks").select("*").order("name");
      if (error) {
        console.error("Failed to load blocks:", error);
        return [];
      }
      return (data as Block[]) || [];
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

  const { data: settings = {}, isLoading } = useQuery<Record<string, string>>({
    queryKey: ["admin", "settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("settings").select("*");
      if (error) {
        console.error("Failed to load settings:", error);
        return {};
      }
      const map: Record<string, string> = {};
      (data || []).forEach((s) => {
        map[s.key] = s.value;
      });
      return map;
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
  }, [
    settings.maintenance_message,
    settings.popup_sheep,
    settings.popup_users,
    settings.popup_message,
    settings.popup_posters,
  ]);

  const toggleMaintenance = async () => {
    const newValue = isMaintenance ? "false" : "true";
    await adminUpdateSettings({ data: { key: "maintenance_mode", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
  };

  const toggleOrdersOpen = async () => {
    const newValue = ordersOpen ? "false" : "true";
    await adminUpdateSettings({ data: { key: "orders_open", value: newValue } });
    queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
  };

  const saveMessage = async () => {
    await adminUpdateSettings({ data: { key: "maintenance_message", value: maintenanceMsg } });
    queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const savePopup = async () => {
    await adminUpdateSettings({ data: { key: "popup_sheep", value: popupSheep } });
    await adminUpdateSettings({ data: { key: "popup_users", value: popupUsers } });
    await adminUpdateSettings({
      data: { key: "popup_message", value: popupMsg || "Grab it faster!" },
    });
    queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
    setPopupSaved(true);
    setTimeout(() => setPopupSaved(false), 2000);
  };

  const persistPosters = async (next: string[]) => {
    setPosters(next);
    await adminUpdateSettings({
      data: { key: "popup_posters", value: JSON.stringify(next) },
    });
    queryClient.invalidateQueries({ queryKey: ["admin", "settings"] });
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
      // Also delete the file from Supabase storage (only for uploaded files).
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
            <b>Supabase URL:</b> {import.meta.env.VITE_SUPABASE_URL || "Not set"}
          </p>
          <p>
            <b>Project ID:</b> uivgrgcucfmgktbwjqhg
          </p>
        </div>
      </div>
    </div>
  );
}
