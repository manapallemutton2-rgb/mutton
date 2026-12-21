"use client";

import { useEffect, useRef, useState } from "react";
import { lockScroll, unlockScroll } from "@/lib/scroll-lock";
import { useFocusTrap } from "@/lib/focus-trap";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronLeft, ChevronRight, Minus, Plus, X } from "lucide-react";
import { addToCart, getCart } from "@/lib/cart";
import { getCategorySizeOptions } from "@/lib/product-sizes";
import { productImages } from "@/lib/api";
import { ImageLightbox } from "@/components/ImageLightbox";
import type { CardProduct } from "@/components/ProductCard";

/**
 * Product detail popup (anywhere on the card): compact gallery,
 * full description, and a FIXED footer holding the weight pills,
 * quantity, total and Add to Cart — so buying never needs scrolling
 * the popup. Only an over-long description scrolls, in the middle
 * area between gallery and footer. Tap photo to zoom (lightbox).
 */
export function ProductDetail({
  product: p,
  categorySlug,
  ordersOpen,
  onOrdersClosed,
  onClose,
}: {
  product: CardProduct;
  categorySlug: string;
  ordersOpen: boolean;
  onOrdersClosed: () => void;
  onClose: () => void;
}) {
  const gallery = productImages(p);
  const [brokenUrls, setBrokenUrls] = useState<string[]>([]);
  const working = gallery.filter((u) => !brokenUrls.includes(u));
  const [index, setIndex] = useState(0);
  const safeIndex = working.length ? Math.min(index, working.length - 1) : 0;
  const src = working[safeIndex];
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const touchX = useRef<number | null>(null);
  const swipedRef = useRef(false);
  const midRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [showScrollHint, setShowScrollHint] = useState(false);

  // Show the little down-arrow only while the middle (name/price/
  // description) area actually overflows — long descriptions hint
  // "scroll for more", short ones stay clean.
  const updateScrollHint = () => {
    const el = midRef.current;
    if (!el) return;
    setShowScrollHint(el.scrollTop + el.clientHeight < el.scrollHeight - 4);
  };

  useEffect(() => {
    const raf = requestAnimationFrame(updateScrollHint);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.description, p.name]);

  const scrollMore = () => {
    const el = midRef.current;
    if (el) el.scrollBy({ top: el.clientHeight * 0.8, behavior: "smooth" });
  };

  const hasSizes = p.unit === "kg";
  const sizes = hasSizes
    ? getCategorySizeOptions(categorySlug, p.name)
    : [{ label: p.unit, multiplier: 1 }];
  const [selected, setSelected] = useState<string>(sizes[0]?.label ?? p.unit);
  const [qty, setQty] = useState(1);
  const [addedMsg, setAddedMsg] = useState("");

  const current = sizes.find((s) => s.label === selected) ?? sizes[0];
  const multiplier = hasSizes ? current.multiplier : 1;
  const unitPrice = hasSizes
    ? Math.round(Number(p.price) * multiplier)
    : Math.round(Number(p.price));
  const total = unitPrice * qty;

  const sizeLabel = hasSizes ? current.label : p.unit;
  const inCartForSize = getCart()
    .filter((c) => c.product_id === p.id && c.unit === sizeLabel)
    .reduce((s, c) => s + c.quantity, 0);
  const cartKg = inCartForSize * multiplier + (hasSizes ? qty * multiplier : qty);
  const outOfStock = p.stock != null && inCartForSize * multiplier >= p.stock;
  const wouldExceed = p.stock != null && cartKg > p.stock;

  // Trap Tab inside the popup (paused while the nested lightbox is open).
  useFocusTrap(dialogRef, !lightboxOpen);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Lightbox handles Esc while it is open (nested above this popup).
      if (e.key === "Escape" && !lightboxOpen) onClose();
    };
    window.addEventListener("keydown", onKey);
    lockScroll();
    return () => {
      window.removeEventListener("keydown", onKey);
      unlockScroll();
    };
  }, [lightboxOpen, onClose]);

  const step = (dir: 1 | -1) => {
    if (working.length > 1) {
      setIndex((c) => (c + dir + working.length) % working.length);
    }
  };

  const add = () => {
    if (!ordersOpen) {
      onOrdersClosed();
      return;
    }
    if (outOfStock || wouldExceed) return;
    addToCart({ product_id: p.id, name: p.name, unit: sizeLabel, price: unitPrice }, qty);
    setAddedMsg(`Added ${qty}${hasSizes ? " × " + sizeLabel : ""}`);
    setTimeout(() => setAddedMsg(""), 2000);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={p.name}
    >
      <div
        ref={dialogRef}
        className="flex h-[92dvh] max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-card shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Gallery (fixed height, no page scroll needed to buy) */}
        <div
          className="relative h-[32dvh] min-h-[170px] shrink-0 overflow-hidden bg-muted"
          onTouchStart={(e) => {
            touchX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (touchX.current == null) return;
            const dx = e.changedTouches[0].clientX - touchX.current;
            touchX.current = null;
            if (Math.abs(dx) > 40) {
              swipedRef.current = true;
              step(dx < 0 ? 1 : -1);
            }
          }}
        >
          {src ? (
            <img
              src={src}
              alt={p.name}
              title="Tap to zoom"
              onClick={() => {
                if (swipedRef.current) {
                  swipedRef.current = false;
                  return;
                }
                setLightboxOpen(true);
              }}
              onError={() => setBrokenUrls((b) => [...b, src])}
              className="h-full w-full cursor-zoom-in object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
              No Image
            </div>
          )}
          {working.length > 1 && (
            <>
              <button
                type="button"
                aria-label="Previous photo"
                onClick={() => step(-1)}
                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 p-2 text-white transition hover:bg-black/70"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label="Next photo"
                onClick={() => step(1)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 p-2 text-white transition hover:bg-black/70"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white">
                {safeIndex + 1}/{working.length}
              </span>
              <div className="absolute bottom-2 left-2 flex gap-1.5">
                {working.map((url, i) => (
                  <button
                    key={`${url}-${i}`}
                    type="button"
                    aria-label={`Photo ${i + 1}`}
                    onClick={() => setIndex(i)}
                    className={`h-11 w-11 overflow-hidden rounded-lg ring-2 transition ${
                      i === safeIndex ? "ring-amber-400" : "ring-white/50 hover:ring-white"
                    }`}
                  >
                    <img src={url} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            </>
          )}
          <button
            onClick={onClose}
            aria-label="Close"
            className="absolute right-2 top-2 rounded-full bg-black/50 p-2 text-white transition hover:bg-black/70"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable middle: name, price, FULL description */}
        <div className="relative min-h-0 flex-1">
          <div
            ref={midRef}
            onScroll={updateScrollHint}
            className="absolute inset-0 overflow-y-auto px-5 py-4"
          >
            <h2 className="text-xl font-bold leading-snug">{p.name}</h2>
            <p className="mt-1 text-lg font-extrabold text-primary">
              INR {Math.round(Number(p.price))}
              <span className="ml-1 text-sm font-medium text-muted-foreground">
                per {hasSizes ? "kg" : p.unit}
              </span>
            </p>
            {p.description && (
              <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
                {p.description.trim()}
              </p>
            )}
          </div>
          {showScrollHint && (
            <button
              type="button"
              aria-label="Scroll for more details"
              onClick={scrollMore}
              className="absolute bottom-2 left-1/2 flex -translate-x-1/2 animate-bounce items-center gap-1 rounded-full bg-black/60 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white shadow-md transition hover:bg-black/75"
            >
              More <ChevronDown className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Fixed footer: weight pills, qty, total, Add to Cart */}
        <div className="relative z-10 shrink-0 border-t bg-card px-5 py-4">
          {hasSizes && sizes.length > 1 ? (
            <div>
              <p className="mb-2 text-sm font-medium">Select weight</p>
              <div className="flex flex-wrap gap-1.5">
                {sizes.map((s) => {
                  const active = s.label === current.label;
                  return (
                    <button
                      key={s.label}
                      type="button"
                      onClick={() => {
                        setSelected(s.label);
                        setAddedMsg("");
                      }}
                      className={`rounded-lg border px-3 py-2 text-sm font-semibold transition ${
                        active
                          ? "border-primary bg-primary/10 ring-2 ring-primary"
                          : "border-border bg-background hover:border-primary/50"
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {sizeLabel} · INR {unitPrice}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {sizeLabel} · INR {unitPrice}
            </p>
          )}

          <div className="mt-3 flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Decrease quantity"
                onClick={() => {
                  setQty((q) => Math.max(1, q - 1));
                  setAddedMsg("");
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg border transition hover:border-primary active:scale-90"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="min-w-[2rem] text-center text-base font-bold">{qty}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => {
                  setQty((q) => q + 1);
                  setAddedMsg("");
                }}
                className="flex h-9 w-9 items-center justify-center rounded-lg border transition hover:border-primary active:scale-90"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
            <span className="text-base font-extrabold">
              Total · INR {total}
            </span>
          </div>

          <button
            type="button"
            onClick={add}
            disabled={ordersOpen ? outOfStock || wouldExceed : false}
            className="mt-3 w-full rounded-xl bg-primary py-3.5 text-base font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {!ordersOpen
              ? "Orders Closed"
              : outOfStock || wouldExceed
                ? "Out of stock"
                : "Add to Cart"}
          </button>
          {addedMsg && (
            <p className="mt-2 text-center text-sm font-medium text-green-600">{addedMsg}</p>
          )}
          {p.stock != null && p.stock <= 10 && !outOfStock && (
            <p className="mt-2 text-center text-xs text-muted-foreground">
              Only {Number(p.stock)} left in stock
            </p>
          )}
        </div>
      </div>

      {lightboxOpen && src && (
        <ImageLightbox
          images={working}
          index={safeIndex}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </div>,
    document.body,
  );
}
