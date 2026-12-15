"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Flame, Trophy, X } from "lucide-react";
import { getBestSellers, getWeekSpecials, type ProductRow } from "@/lib/api";
import { useNavigate } from "@/lib/router";

function Thumb({
  product,
  variant,
}: {
  product: ProductRow;
  variant: "best" | "week";
}) {
  const [broken, setBroken] = useState(false);
  const gradient =
    variant === "best"
      ? "from-amber-400 to-orange-500"
      : "from-red-500 to-orange-500";
  if (!product.image_url || broken) {
    return (
      <div
        className={`flex h-[72px] w-[72px] shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${gradient} text-2xl font-extrabold text-white shadow-sm`}
      >
        {product.name.charAt(0).toUpperCase()}
      </div>
    );
  }
  return (
    <img
      src={product.image_url}
      alt={product.name}
      loading="lazy"
      onError={() => setBroken(true)}
      className="h-[72px] w-[72px] shrink-0 rounded-2xl object-cover shadow-sm"
    />
  );
}

const RANK_STYLES = [
  "bg-gradient-to-br from-amber-300 to-amber-500 text-amber-950 ring-amber-200",
  "bg-gradient-to-br from-slate-200 to-slate-400 text-slate-800 ring-slate-100",
  "bg-gradient-to-br from-amber-600 to-amber-800 text-white ring-amber-500",
];

/**
 * Best Sellers (+ Week Specials) popup on the shop page. Shown on every
 * shop visit (by design); the admin poster popup renders underneath it,
 * so closing this one reveals the posters. Tapping a product opens its
 * category page. A product picked for both lists appears only under
 * Best Sellers here — never twice in the same popup.
 */
export function BestSellersPopup() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(true);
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

  if (!open || (products.length === 0 && visibleWeekSpecials.length === 0)) return null;

  const goToProduct = (p: ProductRow) =>
    navigate({ to: "/shop/$category", params: { category: p.category } });

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Best sellers and week specials"
        className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-[#FFF9EE] shadow-2xl dark:bg-card sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Brand-green header with soft decorative circles */}
        <div className="relative overflow-hidden bg-[#145B42] px-5 py-5 text-white">
          <div className="pointer-events-none absolute -right-8 -top-10 h-32 w-32 rounded-full bg-white/10" />
          <div className="pointer-events-none absolute -bottom-12 right-16 h-24 w-24 rounded-full bg-amber-400/20" />
          <div className="relative flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-400 text-amber-950 shadow-md">
                <Trophy className="h-6 w-6" />
              </span>
              <div>
                <h2 className="text-xl font-extrabold leading-tight">Best Sellers</h2>
                <p className="text-sm text-emerald-100/85">
                  Top favourites of our customers
                </p>
              </div>
            </div>
            <button
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="rounded-full bg-white/15 p-1.5 text-white transition hover:bg-white/25"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="space-y-3 p-4">
          {products.map((p, i) => (
            <button
              key={p.id}
              onClick={() => goToProduct(p)}
              className="flex w-full items-center gap-3 rounded-2xl border-2 border-amber-200 bg-white p-3 text-left shadow-sm transition hover:border-amber-400 hover:shadow-md active:scale-[0.99] dark:border-amber-900 dark:bg-background"
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-base font-extrabold shadow-sm ring-2 ${RANK_STYLES[i] ?? "bg-primary/10 text-primary ring-primary/10"}`}
              >
                {i + 1}
              </span>
              <Thumb product={p} variant="best" />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-bold leading-snug [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
                  {p.name}
                </span>
                <span className="mt-0.5 block text-base font-extrabold text-[#145B42] dark:text-emerald-400">
                  INR {Math.round(Number(p.price))}
                  <span className="ml-1 text-sm font-medium text-muted-foreground">
                    per {p.unit}
                  </span>
                </span>
              </span>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <ChevronRight className="h-5 w-5" />
              </span>
            </button>
          ))}
        </div>

        {visibleWeekSpecials.length > 0 && (
          <div className="border-t-2 border-dashed border-red-200 px-4 pb-2 pt-4 dark:border-red-950">
            <h3 className="mb-3 flex items-center gap-2 text-base font-extrabold text-red-600">
              <Flame className="h-5 w-5" /> Week Specials
            </h3>
            <div className="grid grid-cols-3 gap-2">
              {visibleWeekSpecials.slice(0, 3).map((p) => (
                <button
                  key={p.id}
                  onClick={() => goToProduct(p)}
                  className="relative rounded-2xl border border-red-200 bg-white p-2 text-left shadow-sm transition hover:border-red-400 hover:shadow active:scale-[0.98] dark:border-red-900 dark:bg-background"
                >
                  <span className="absolute -top-2 right-2 z-10 rounded-full bg-red-600 px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-wide text-white shadow">
                    Special
                  </span>
                  <span className="block h-16 overflow-hidden rounded-xl">
                    <MiniThumb product={p} />
                  </span>
                  <span className="mt-1.5 block text-xs font-semibold leading-tight [display:-webkit-box] [-webkit-box-orient:vertical] [-webkit-line-clamp:2] overflow-hidden">
                    {p.name}
                  </span>
                  <span className="mt-0.5 block text-sm font-extrabold text-[#145B42] dark:text-emerald-400">
                    INR {Math.round(Number(p.price))}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <p className="px-4 pb-4 pt-2 text-center text-xs text-muted-foreground">
          Tap a product to see it in its category
        </p>
      </div>
    </div>
  );
}

function MiniThumb({ product }: { product: ProductRow }) {
  const [broken, setBroken] = useState(false);
  if (!product.image_url || broken) {
    return (
      <span className="flex h-16 w-full items-center justify-center rounded-xl bg-gradient-to-br from-red-500 to-orange-500 text-xl font-extrabold text-white">
        {product.name.charAt(0).toUpperCase()}
      </span>
    );
  }
  return (
    <img
      src={product.image_url}
      alt={product.name}
      loading="lazy"
      onError={() => setBroken(true)}
      className="h-16 w-full rounded-xl object-cover"
    />
  );
}
