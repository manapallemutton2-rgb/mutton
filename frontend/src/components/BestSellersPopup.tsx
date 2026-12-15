"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { getBestSellers, type BestSellerProduct } from "@/lib/api";
import { useNavigate } from "@/lib/router";

function BestSellerThumb({ product }: { product: BestSellerProduct }) {
  const [broken, setBroken] = useState(false);
  if (!product.image_url || broken) {
    return (
      <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-lg font-bold text-primary">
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
      className="h-14 w-14 shrink-0 rounded-lg object-cover"
    />
  );
}

/**
 * Top-3 best sellers popup on the shop page. Shown on every shop visit
 * (by design); the admin poster popup renders underneath it, so closing
 * this one reveals the posters. Tapping a product opens its category.
 */
export function BestSellersPopup() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(true);
  const { data: products = [] } = useQuery({
    queryKey: ["products", "best"],
    queryFn: () => getBestSellers(),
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

  if (!open || products.length === 0) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Best sellers"
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold">Best Sellers</h2>
          <button
            onClick={() => setOpen(false)}
            aria-label="Close"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3">
          {products.map((p, i) => (
            <button
              key={p.id}
              onClick={() =>
                navigate({ to: "/shop/$category", params: { category: p.category } })
              }
              className="flex w-full items-center gap-3 rounded-xl border bg-background p-3 text-left transition hover:border-primary/50 active:scale-[0.99]"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">
                {i + 1}
              </span>
              <BestSellerThumb product={p} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{p.name}</span>
                <span className="block text-sm font-bold text-primary">
                  INR {Math.round(Number(p.price))}
                  <span className="ml-1 font-medium text-muted-foreground">
                    per {p.unit}
                  </span>
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
