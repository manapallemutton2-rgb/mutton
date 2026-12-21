"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { IndianRupee, TrendingUp, Users, BarChart3 } from "lucide-react";
import { useAdminOrderItems, useAdminOrders, useAdminProducts } from "@/lib/admin-data";
import { AdminQueryError } from "./shared";
import type { Order } from "@/lib/admin-types";
import { CHART_COLORS, unitCount } from "@/lib/admin-helpers";
import { unitToKg } from "@/lib/cart";

export function StatsTab() {
  const {
    data: allOrders = [],
    isLoading: loadingOrders,
    error: ordersError,
    refetch: refetchOrders,
  } = useAdminOrders();
  const {
    data: items = [],
    isLoading: loadingItems,
    error: itemsError,
    refetch: refetchItems,
  } = useAdminOrderItems(allOrders);
  const {
    data: productsRaw = [],
    isLoading: loadingProducts,
    error: productsError,
    refetch: refetchProducts,
  } = useAdminProducts();
  const products = [...productsRaw].sort((a, b) => a.name.localeCompare(b.name));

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
