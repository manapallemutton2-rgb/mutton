"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle, X } from "lucide-react";
import {
  getBestSellers,
  getCategories,
  getWeekSpecials,
  type ProductRow,
} from "@/lib/api";
import { useNavigate } from "@/lib/router";
import { addToCart, getCart } from "@/lib/cart";
import { getCategorySizeOptions } from "@/lib/product-sizes";
import { useSettings } from "@/lib/use-settings";

/**
 * Product image with graceful fallbacks: the product photo, then its
 * category photo, then the shop logo tile, then an initial tile. Each
 * stage advances on load error, so a missing/dead URL never leaves a
 * broken frame.
 */
function Img({
  product,
  categoryImage,
  className,
}: {
  product: ProductRow;
  categoryImage?: string | null;
  className: string;
}) {
  const [stage, setStage] = useState(0);
  const sources = [product.image_url, categoryImage, "/MM.jpeg"].filter(
    (s): s is string => Boolean(s),
  );
  const src = sources[stage];
  if (!src) {
    return (
      <div
        className={`flex items-center justify-center bg-neutral-200 font-bold text-neutral-500 ${className}`}
      >
        {product.name.charAt(0).toUpperCase()}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={product.name}
      loading="lazy"
      onError={() => setStage((s) => s + 1)}
      className={`object-cover ${className}`}
    />
  );
}

function QuickAddCard({
  product,
  categoryImage,
  ordersOpen,
  added,
  onAdd,
}: {
  product: ProductRow;
  categoryImage?: string | null;
  ordersOpen: boolean;
  added: boolean;
  onAdd: (p: ProductRow) => void;
}) {
  const inCart = getCart()
    .filter((c) => c.product_id === product.id)
    .reduce((s, c) => s + c.quantity, 0);
  const outOfStock =
    product.stock == null ? false : inCart >= Number(product.stock);
  return (
    <div className="overflow-hidden rounded-lg border bg-white dark:bg-background">
      <Img product={product} categoryImage={categoryImage} className="aspect-square w-full" />
      <div className="p-2">
        <p className="min-h-8 text-xs font-medium leading-tight [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
          {product.name}
        </p>
        <p className="mt-1 text-sm font-bold">
          INR {Math.round(Number(product.price))}
          <span className="ml-1 text-xs font-normal text-neutral-500">
            per {product.unit}
          </span>
        </p>
        <button
          onClick={() => onAdd(product)}
          disabled={!ordersOpen || outOfStock}
          className="mt-2 w-full rounded bg-[#145B42] py-1.5 text-[11px] font-bold uppercase tracking-wide text-white transition hover:bg-[#0e4634] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-neutral-300 disabled:text-neutral-500"
        >
          {added ? "Added ✓" : outOfStock ? "Out of stock" : ordersOpen ? "Add to Basket" : "Closed"}
        </button>
      </div>
    </div>
  );
}

/**
 * Classic e-commerce confirmation-style popup on the shop page: the #1
 * best seller in a green banner (with its own quick-add), then Best
 * Sellers and Week Specials as simple product cards. Shown on every
 * shop visit (by design); the admin poster popup renders underneath
 * it, so closing this one reveals the posters. A product picked for
 * both lists appears only under Best Sellers — never twice here.
 */
export function BestSellersPopup() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(true);
  const [addedId, setAddedId] = useState("");
  const { data: settings = {} } = useSettings();
  const ordersOpen = settings.orders_open !== "false";
  const { data: products = [] } = useQuery({
    queryKey: ["products", "best"],
    queryFn: () => getBestSellers(),
    staleTime: 60_000,
  });
  const { data: weekSpecials = [] } = useQuery({
    queryKey: ["products", "week-specials"],
    queryFn: () => getWeekSpecials(),
    staleTime: 60_000,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ["categories", "public"],
    queryFn: () => getCategories(),
    staleTime: 60_000,
  });
  const categoryImageOf = (slug: string) =>
    categories.find((c) => String(c.slug || "").toLowerCase() === slug)?.image_url ?? null;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const bestIds = new Set(products.map((p) => p.id));
  const visibleWeekSpecials = weekSpecials.filter((p) => !bestIds.has(p.id));
  const featured = products[0] ?? visibleWeekSpecials[0];
  const restBest = products.slice(1);
  const compact = restBest.length === 0 && visibleWeekSpecials.length === 0;

  if (!open || !featured) return null;

  const quickAdd = (p: ProductRow) => {
    if (!ordersOpen) return;
    const sizes =
      p.unit === "kg"
        ? getCategorySizeOptions(p.category, p.name)
        : [{ label: p.unit, multiplier: 1 }];
    const size = sizes[0];
    const price = Math.round(Number(p.price) * (p.unit === "kg" ? size.multiplier : 1));
    addToCart({ product_id: p.id, name: p.name, unit: size.label, price }, 1);
    setAddedId(p.id);
    setTimeout(() => setAddedId(""), 1500);
  };

  const featuredInCart = getCart()
    .filter((c) => c.product_id === featured.id)
    .reduce((s, c) => s + c.quantity, 0);
  const featuredOut =
    featured.stock != null && featuredInCart >= Number(featured.stock);

  const cardGridCls = (n: number) =>
    n === 2 ? "grid grid-cols-2 gap-3" : "grid grid-cols-3 gap-3";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Best sellers and week specials"
        className={`max-h-[92vh] w-full overflow-y-auto rounded-t-lg bg-white shadow-xl dark:bg-card sm:rounded-lg ${
          compact ? "max-w-md" : "max-w-lg"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Featured product banner */}
        <div className={`relative flex gap-4 bg-[#145B42] text-white ${compact ? "p-3" : "p-4"}`}>
          <Img
            product={featured}
            categoryImage={categoryImageOf(featured.category)}
            className={`shrink-0 rounded-md ${compact ? "h-20 w-20" : "h-24 w-24"}`}
          />
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-emerald-200">
              <CheckCircle className="h-4 w-4 text-emerald-300" />
              {products.length > 0 ? "Best Seller" : "Week Special"}
            </p>
            <h2 className="mt-1 text-base font-bold uppercase leading-snug [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
              {featured.name}
            </h2>
            <p className="mt-1 text-lg font-extrabold">
              INR {Math.round(Number(featured.price))}
              <span className="ml-1 text-sm font-normal text-white/75">
                per {featured.unit}
              </span>
            </p>
            <button
              onClick={() => quickAdd(featured)}
              disabled={!ordersOpen || featuredOut}
              className="mt-2 rounded bg-white px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-[#145B42] shadow transition hover:bg-emerald-50 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {addedId === featured.id
                ? "Added ✓"
                : featuredOut
                  ? "Out of stock"
                  : ordersOpen
                    ? "Add to Basket"
                    : "Closed"}
            </button>
          </div>
          <button
            onClick={() => setOpen(false)}
            aria-label="Close"
            className="absolute right-3 top-3 rounded-full p-1 text-white/80 transition hover:bg-white/15 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Action buttons */}
        <div className="flex gap-3 px-4 pt-4">
          <button
            onClick={() => setOpen(false)}
            className="flex-1 rounded bg-neutral-400 py-2.5 text-sm font-bold uppercase tracking-wide text-white transition hover:bg-neutral-500 active:scale-[0.98]"
          >
            Continue Shopping
          </button>
          <button
            onClick={() => navigate({ to: "/cart" })}
            className="flex-1 rounded bg-[#145B42] py-2.5 text-sm font-bold uppercase tracking-wide text-white transition hover:bg-[#0e4634] active:scale-[0.98]"
          >
            Go to Checkout
          </button>
        </div>

        {/* Remaining best sellers */}
        {restBest.length > 0 && (
          <div className="px-4 pt-5">
            <h3 className="mb-3 text-sm font-semibold text-neutral-500">
              Best Sellers
            </h3>
            <div className={cardGridCls(restBest.length)}>
              {restBest.slice(0, 3).map((p) => (
                <QuickAddCard
                  key={p.id}
                  product={p}
                  categoryImage={categoryImageOf(p.category)}
                  ordersOpen={ordersOpen}
                  added={addedId === p.id}
                  onAdd={quickAdd}
                />
              ))}
            </div>
          </div>
        )}

        {/* Week specials */}
        {visibleWeekSpecials.length > 0 && (
          <div className="px-4 pb-5 pt-5">
            <h3 className="mb-3 text-sm font-semibold text-neutral-500">
              Week Specials
            </h3>
            <div className={cardGridCls(Math.min(visibleWeekSpecials.length, 3))}>
              {visibleWeekSpecials.slice(0, 3).map((p) => (
                <QuickAddCard
                  key={p.id}
                  product={p}
                  categoryImage={categoryImageOf(p.category)}
                  ordersOpen={ordersOpen}
                  added={addedId === p.id}
                  onAdd={quickAdd}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
