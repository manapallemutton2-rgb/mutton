"use client";

/**
 * Shared admin data layer: ONE query (and cache entry) per dataset for
 * every admin tab. Tabs derive their filtered/sorted views locally.
 * Errors propagate to react-query (`error`/`refetch`) — never swallowed
 * into empty arrays, which made outages look like "no data".
 */

import { useQuery } from "@tanstack/react-query";
import { adminListOrderItems, adminListOrders, adminListProducts } from "@/lib/api";
import type { Order, OrderItem, Product } from "@/lib/admin-types";

/** Live orders only: settled (paid) or COD (unpaid), never cancelled. */
export function isLiveOrder(o: Order): boolean {
  return (
    (o.payment_status === "paid" || o.payment_status === "unpaid") &&
    o.fulfillment_status !== "cancelled"
  );
}

type OrdersOpts = { refetchInterval?: number; staleTime?: number };

export function useAdminOrders(opts: OrdersOpts = {}) {
  return useQuery<Order[]>({
    queryKey: ["admin", "orders"],
    queryFn: async () => {
      const rows = await adminListOrders();
      return rows.filter(isLiveOrder) as Order[];
    },
    staleTime: opts.staleTime ?? 60_000,
    refetchInterval: opts.refetchInterval,
  });
}

/**
 * Items for a given order set, keyed on count + newest id (embedding
 * thousands of ids in the key would re-serialise on every render, and
 * guessing cache entries caused the blank-receipt bug — see OrdersTab).
 */
export function adminOrderItemsQuery(orders: Order[]) {
  return {
    queryKey: ["admin", "order_items", orders.length, orders[0]?.id ?? ""] as const,
    queryFn: async (): Promise<OrderItem[]> => {
      const orderIds = orders.map((o) => o.id);
      if (orderIds.length === 0) return [];
      return (await adminListOrderItems({ orderIds })) as OrderItem[];
    },
  };
}

export function useAdminOrderItems(orders: Order[], opts: OrdersOpts = {}) {
  const { queryKey, queryFn } = adminOrderItemsQuery(orders);
  return useQuery<OrderItem[]>({
    queryKey,
    queryFn,
    staleTime: opts.staleTime ?? 60_000,
  });
}

export function useAdminProducts() {
  return useQuery<Product[]>({
    queryKey: ["admin", "products"],
    queryFn: async () => (await adminListProducts()) as Product[],
    staleTime: 300_000,
  });
}
