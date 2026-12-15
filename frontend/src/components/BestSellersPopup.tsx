"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Flame, Trophy, X } from "lucide-react";
import { getBestSellers, getWeekSpecials, type ProductRow } from "@/lib/api";
import { useNavigate } from "@/lib/router";

function Thumb({
  product,
  sizeCls = "h-16 w-16",
}: {
  product: ProductRow;
  sizeCls?: string;
}) {
  const [broken, setBroken] = useState(false);
  if (!product.image_url || broken) {
    return (
      <div
        className={`flex ${sizeCls} shrink-0 items-center justify-center rounded-xl bg-primary/10 text-xl font-bold text-primary`}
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
      className={`${sizeCls} shrink-0 rounded-xl object-cover`}
    />
  );
}

const RANK_STYLES = [
  "bg-amber-400 text-amber-950",
  "bg-slate-300 text-slate-800",
  "bg-amber-700 text-white",
];

/**
 * Best Sellers (+ Week Specials) popup on the shop page. Shown on every
 * shop visit (by design); the admin poster popup renders underneath it,
 * so closing this one reveals the posters. Tapping a product opens its
 * category page.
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

  if (!open || (products.length === 0 && weekSpecials.length === 0)) return null;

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
        className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-card shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative bg-gradient-to-r from-amber-500 to-orange-600 px-5 py-4 text-white">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-xl font-extrabold">
                <Trophy className="h-6 w-6" /> Best Sellers
              </h2>
              <p className="mt-0.5 text-sm text-white/85">
                Top favourites of our customers
              </p>
            </div>
            <button
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="rounded-full bg-white/20 p-1.5 text-white transition hover:bg-white/30"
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
              className="flex w-full items-center gap-3 rounded-2xl border bg-background p-3 text-left shadow-sm transition hover:border-amber-500/60 hover:shadow active:scale-[0.99]"
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-base font-extrabold shadow-sm ${RANK_STYLES[i] ?? "bg-primary/10 text-primary"}`}
              >
                {i + 1}
              </span>
              <Thumb product={p} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{p.name}</span>
                <span className="mt-0.5 block text-base font-extrabold text-primary">
                  INR {Math.round(Number(p.price))}
                  <span className="ml-1 text-sm font-medium text-muted-foreground">
                    per {p.unit}
                  </span>
                </span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>

        {weekSpecials.length > 0 && (
          <div className="border-t px-4 pb-5 pt-4">
            <h3 className="mb-3 flex items-center gap-2 text-base font-extrabold text-red-600">
              <Flame className="h-5 w-5" /> Week Specials
            </h3>
            <div className="space-y-2">
              {weekSpecials.slice(0, 3).map((p) => (
                <button
                  key={p.id}
                  onClick={() => goToProduct(p)}
                  className="flex w-full items-center gap-3 rounded-xl border border-red-100 bg-red-50/60 p-2.5 text-left transition hover:border-red-300 active:scale-[0.99] dark:border-red-950 dark:bg-red-950/30"
                >
                  <Thumb product={p} sizeCls="h-11 w-11" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{p.name}</span>
                    <span className="block text-sm font-bold text-primary">
                      INR {Math.round(Number(p.price))}
                      <span className="ml-1 font-medium text-muted-foreground">
                        per {p.unit}
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
                    Special
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
