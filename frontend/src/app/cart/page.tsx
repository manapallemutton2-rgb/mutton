"use client";

import { Link, useNavigate } from "@/lib/router";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Minus, Plus, Trash2, ShoppingBag } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { OrdersClosedBanner } from "@/components/OrdersClosedBanner";
import {
  CartItem,
  cartTotal,
  getCart,
  removeFromCart,
  unitToKg,
  updateQty,
  stockQty,
} from "@/lib/cart";
import { calculatePriceBreakdown } from "@/lib/pricing";
import { getPhone } from "@/lib/session";
import { getProducts } from "@/lib/api";
import { useSettings } from "@/lib/use-settings";
import { usePageTitle } from "@/lib/use-page-title";

function groupItems(items: CartItem[]) {
  const groups = new Map<string, CartItem[]>();
  for (const item of items) {
    const g = groups.get(item.name) || [];
    g.push(item);
    groups.set(item.name, g);
  }
  return Array.from(groups.entries());
}

export default function CartPage() {
  const navigate = useNavigate();
  usePageTitle("Cart - Manapalle Products");
  const [items, setItems] = useState<CartItem[]>([]);

  const { data: settings = {}, isLoading: settingsLoading } = useSettings();

  // Fail closed while settings load: never promise ordering on a guess.
  const ordersOpen = !settingsLoading && settings.orders_open !== "false";

  const productIds = Array.from(new Set(items.map((i) => i.product_id)));
  const { data: productMeta = { images: {} as Record<string, string>, stock: {} as Record<string, { stock: number | null; unit: string }> } } =
    useQuery<{ images: Record<string, string>; stock: Record<string, { stock: number | null; unit: string }> }>({
    queryKey: ["cart-images", productIds],
    queryFn: async () => {
      if (productIds.length === 0) return { images: {}, stock: {} };
      try {
        const products = await getProducts();
        const images: Record<string, string> = {};
        const stock: Record<string, { stock: number | null; unit: string }> = {};
        products.forEach((p) => {
          if (productIds.includes(p.id)) {
            if (p.image_url) images[p.id] = p.image_url;
            stock[p.id] = { stock: p.stock ?? null, unit: p.unit };
          }
        });
        return { images, stock };
      } catch {
        return { images: {}, stock: {} };
      }
    },
    enabled: productIds.length > 0,
    staleTime: 300_000,
  });

  useEffect(() => {
    const update = () => {
      if (!getPhone()) {
        navigate({ to: "/login" });
        return;
      }
      setItems(getCart());
    };
    update();
    window.addEventListener("cart-updated", update);
    window.addEventListener("session-updated", update);
    return () => {
      window.removeEventListener("cart-updated", update);
      window.removeEventListener("session-updated", update);
    };
  }, [navigate]);

  const subtotal = cartTotal(items);
  const priceBreakdown = calculatePriceBreakdown(subtotal);
  const total = priceBreakdown.total;
  const itemCount = items.reduce((s, i) => s + i.quantity, 0);

  return (
    <div className="min-h-screen bg-background">
      <AppHeader title="Cart" />
      <main className="mx-auto max-w-3xl px-3 py-4 sm:px-4 sm:py-6">
        <OrdersClosedBanner />
        <Link
          to="/shop"
          className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground sm:mb-6 sm:text-base"
        >
          <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5" /> Back to Shop
        </Link>
        <h1 className="mb-5 text-2xl font-bold sm:mb-6 sm:text-3xl">Your Cart</h1>

        {items.length === 0 ? (
          <div className="rounded-2xl border bg-card py-16 text-center sm:py-20">
            <ShoppingBag className="mx-auto mb-5 h-16 w-16 text-muted-foreground/30 sm:h-20 sm:w-20" />
            <p className="text-lg font-medium text-muted-foreground sm:text-xl">
              Your cart is empty
            </p>
            <p className="mt-2 text-sm text-muted-foreground/70 sm:text-base">
              Add some fresh products to get started
            </p>
            <Link
              to="/shop"
              className="mt-6 inline-flex items-center gap-2 rounded-xl bg-primary px-6 py-3 text-base font-semibold text-primary-foreground transition hover:opacity-90 sm:mt-8 sm:px-8 sm:py-4 sm:text-lg"
            >
              Browse Products
            </Link>
          </div>
        ) : (
          <div className="flex flex-col gap-5 lg:flex-row lg:gap-6">
            {/* Items List */}
            <div className="flex-1 space-y-3 sm:space-y-4">
              {groupItems(items).map(([name, nameItems]) => {
                const totalKg = nameItems.reduce((s, i) => s + unitToKg(i.unit, i.quantity), 0);
                const groupTotal = nameItems.reduce((s, i) => s + i.price * i.quantity, 0);
                const showKg = nameItems.some((i) => unitToKg(i.unit, i.quantity) !== i.quantity);
                const image = productMeta.images[nameItems[0].product_id];
                return (
                  <div key={name} className="rounded-2xl border bg-card p-3 sm:p-5">
                    <div className="mb-3 flex items-center gap-3 border-b pb-3">
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-muted sm:h-20 sm:w-20">
                        {image ? (
                          <img
                            src={image}
                            alt={name}
                            className="h-full w-full object-cover"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center text-lg font-bold text-muted-foreground/50 sm:text-2xl">
                            {name.charAt(0)}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold sm:text-lg">{name}</p>
                        <p className="text-xs font-semibold text-primary sm:text-base">
                          {showKg ? `${totalKg.toFixed(1)}kg · ` : ""}INR {Math.round(groupTotal)}
                        </p>
                      </div>
                    </div>
                    {nameItems.map((item) => {
                      const key = item.product_id + "|" + item.unit;
                      const itemKg = unitToKg(item.unit, item.quantity);
                      const meta = productMeta.stock[item.product_id];
                      const inStockUnits = items
                        .filter((i) => i.product_id === item.product_id)
                        .reduce((sum, i) => sum + stockQty(meta?.unit ?? "kg", i.unit, i.quantity), 0);
                      const atStockCap = meta?.stock != null && inStockUnits >= Number(meta.stock);
                      return (
                        <div
                          key={key}
                          className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 sm:gap-x-4"
                        >
                          <div className="min-w-0 flex-1 basis-full xs:basis-auto">
                            <p className="text-xs text-muted-foreground sm:text-sm">
                              {item.unit} · INR {item.price}/{item.unit}
                            </p>
                            {atStockCap && (
                              <p className="text-[11px] font-semibold text-destructive">
                                Max available stock reached
                              </p>
                            )}
                          </div>
                          <div className="ml-auto flex items-center gap-2 sm:gap-3">
                            <div className="flex items-center gap-1 rounded-lg border bg-background p-0.5 sm:gap-1.5 sm:p-1">
                              <button
                                onClick={() =>
                                  updateQty(item.product_id, item.unit, item.quantity - 1)
                                }
                                aria-label="Decrease quantity"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground sm:h-8 sm:w-8"
                              >
                                <Minus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                              </button>
                              <span className="min-w-[1.75rem] text-center text-sm font-bold sm:min-w-[2rem] sm:text-base">
                                {item.quantity}
                              </span>
                              <button
                                onClick={() =>
                                  updateQty(item.product_id, item.unit, item.quantity + 1)
                                }
                                disabled={atStockCap}
                                aria-label="Increase quantity"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground sm:h-8 sm:w-8"
                              >
                                <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                              </button>
                            </div>
                            <span className="w-16 text-right text-xs font-bold text-primary sm:w-20 sm:text-sm">
                              INR {Math.round(item.price * item.quantity)}
                              {showKg && (
                                <span className="ml-1 block text-[10px] font-normal text-muted-foreground sm:text-xs">
                                  {itemKg.toFixed(1)}kg
                                </span>
                              )}
                            </span>
                            <button
                              onClick={() => removeFromCart(item.product_id, item.unit)}
                              aria-label="Remove item"
                              className="rounded-lg p-1.5 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                            >
                              <Trash2 className="h-4 w-4 sm:h-5 sm:w-5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            {/* Order Summary */}
            <div className="w-full shrink-0 lg:w-[340px]">
              <div className="rounded-2xl border bg-card p-5 lg:sticky lg:top-24 sm:p-6">
                <h2 className="mb-4 text-lg font-semibold sm:mb-5 sm:text-xl">Order Summary</h2>
                <div className="space-y-3 text-sm sm:space-y-4 sm:text-base">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Items ({itemCount})</span>
                    <span className="font-medium">INR {Math.round(subtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Platform fee (2%)</span>
                    <span className="font-medium">INR {Math.round(priceBreakdown.platformFee)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Delivery</span>
                    <span className="font-medium text-green-700">Free</span>
                  </div>
                  <div className="border-t pt-3 sm:pt-4">
                    <div className="flex justify-between text-lg font-bold sm:text-xl">
                      <span>Total</span>
                      <span className="text-primary">INR {Math.round(total)}</span>
                    </div>
                  </div>
                </div>
                <Link
                  to="/checkout"
                  className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3.5 text-base font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98] sm:mt-6 sm:py-4 sm:text-lg"
                >
                  Proceed to Checkout
                </Link>
                <Link
                  to="/shop"
                  className="mt-3 block text-center text-sm text-muted-foreground hover:text-foreground sm:mt-4 sm:text-base"
                >
                  Continue Shopping
                </Link>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
