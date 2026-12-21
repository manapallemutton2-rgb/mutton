import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { addToCart, getCart } from "@/lib/cart";
import { getCategorySizeOptions } from "@/lib/product-sizes";
import { productImages } from "@/lib/api";
import { ProductDetail } from "@/components/ProductDetail";

export type CardProduct = {
  id: string;
  name: string;
  unit: string;
  price: number;
  stock?: number | null;
  image_url?: string | null;
  images?: string | null;
  description?: string | null;
  category?: string;
  subcategory?: string | null;
};

/**
 * Card description: up to 3 lines visible, expandable in place for
 * long text (Read more / Show less). Short text renders plainly with
 * no toggle.
 */
function ProductDescription({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const trimmed = text.trim();
  const long = trimmed.length > 110;
  return (
    <div>
      <p
        className={`mt-1 text-xs leading-snug text-muted-foreground ${
          open ? "" : "line-clamp-3"
        }`}
      >
        {trimmed}
      </p>
      {long && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setOpen((o) => !o);
          }}
          className="mt-0.5 text-xs font-semibold text-primary hover:underline"
        >
          {open ? "Show less" : "Read more"}
        </button>
      )}
    </div>
  );
}

function unitLabel(unit: string) {
  if (unit === "kg") return "kg";
  if (unit === "tray") return "Tray";
  if (unit === "dozen") return "Dozen";
  return unit;
}

export function ProductCard({
  product: p,
  categorySlug,
  ordersOpen,
  onOrdersClosed,
  cartTick,
}: {
  product: CardProduct;
  categorySlug: string;
  ordersOpen: boolean;
  onOrdersClosed?: () => void;
  cartTick?: number;
}) {
  const hasSizes = p.unit === "kg";
  const sizes = hasSizes
    ? getCategorySizeOptions(categorySlug, p.name)
    : [{ label: p.unit, multiplier: 1 }];

  const [selected, setSelected] = useState<string>(sizes[0]?.label ?? p.unit);
  const [qty, setQty] = useState(1);
  const [addedMsg, setAddedMsg] = useState("");
  // Gallery (max 3): first working photo shows in the card; a broken URL
  // advances to the next photo instead of the browser's broken-icon, and
  // "No Image" appears only when every photo fails.
  const gallery = productImages(p);
  const [detailOpen, setDetailOpen] = useState(false);
  const [brokenUrls, setBrokenUrls] = useState<string[]>([]);
  const working = gallery.filter((u) => !brokenUrls.includes(u));
  const [pos, setPos] = useState(0);
  const safePos = working.length ? Math.min(pos, working.length - 1) : 0;
  const visibleSrc = working[safePos];
  const touchX = useRef<number | null>(null);
  const swipedRef = useRef(false);
  const stepCard = (dir: 1 | -1) => {
    if (working.length > 1) {
      setPos((c) => (c + dir + working.length) % working.length);
    }
  };

  // Keep selection valid if sizes change.
  const current = sizes.find((s) => s.label === selected) ?? sizes[0];
  const multiplier = hasSizes ? current.multiplier : 1;
  const unitPrice = hasSizes ? Math.round(Number(p.price) * multiplier) : Math.round(Number(p.price));
  const total = unitPrice * qty;

  // how many total added for this product (across sizes) - re-rendered via cartTick
  void cartTick;
  const inCartCount = getCart()
    .filter((c) => c.product_id === p.id)
    .reduce((s, c) => s + c.quantity, 0);

  const sizeLabel = hasSizes ? current.label : p.unit;
  const sizeMultiplier = hasSizes ? multiplier : 1;
  const inCartForSize = getCart()
    .filter((c) => c.product_id === p.id && c.unit === sizeLabel)
    .reduce((s, c) => s + c.quantity, 0);
  const cartKg = inCartForSize * sizeMultiplier + (hasSizes ? qty * sizeMultiplier : qty);
  const outOfStock = p.stock != null && inCartForSize * sizeMultiplier >= p.stock;
  const wouldExceed = p.stock != null && cartKg > p.stock;

  const changeQty = (delta: number) => {
    setQty((q) => Math.max(1, q + delta));
    setAddedMsg("");
  };

  const add = () => {
    if (!ordersOpen) {
      onOrdersClosed?.();
      return;
    }
    if (outOfStock || wouldExceed) return;
    addToCart({ product_id: p.id, name: p.name, unit: sizeLabel, price: unitPrice }, qty);
    setAddedMsg(`Added ${qty}${hasSizes ? " × " + sizeLabel : ""}`);
    setTimeout(() => setAddedMsg(""), 1500);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`View details for ${p.name}`}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setDetailOpen(true);
        }
      }}
      onClick={() => {
        if (swipedRef.current) {
          swipedRef.current = false;
          return;
        }
        setDetailOpen(true);
      }}
      className="group flex h-full cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-sm transition hover:shadow-md"
    >
      {/* Image */}
      <div
        className="relative aspect-[4/3] shrink-0 overflow-hidden"
        onTouchStart={(e) => {
          touchX.current = e.touches[0].clientX;
        }}
        onTouchEnd={(e) => {
          if (touchX.current == null) return;
          const dx = e.changedTouches[0].clientX - touchX.current;
          touchX.current = null;
          if (Math.abs(dx) > 40) {
            swipedRef.current = true;
            stepCard(dx < 0 ? 1 : -1);
          }
        }}
      >
        {visibleSrc ? (
          <>
            <img
              src={visibleSrc}
              alt={p.name}
              title="Tap to view product details"
              className="h-full w-full cursor-zoom-in object-cover transition duration-500 group-hover:scale-110"
              loading="lazy"
              onError={() => setBrokenUrls((b) => [...b, visibleSrc])}
            />
            {working.length > 1 && (
              <>
                <button
                  type="button"
                  aria-label="Previous photo"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepCard(-1);
                  }}
                  className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 p-1.5 text-white transition hover:bg-black/70"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Next photo"
                  onClick={(e) => {
                    e.stopPropagation();
                    stepCard(1);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/50 p-1.5 text-white transition hover:bg-black/70"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <span className="absolute bottom-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white">
                  {safePos + 1}/{working.length}
                </span>
              </>
            )}
          </>
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-muted text-xs text-muted-foreground">
            No Image
          </div>
        )}
        {inCartCount > 0 && (
          <span className="absolute right-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-green-600 px-1.5 text-xs font-bold text-white ring-2 ring-white">
            {inCartCount}
          </span>
        )}
      </div>

      {/* Info */}
      <div className="flex flex-1 flex-col p-3">
        <h3 className="text-sm font-semibold leading-tight hover:underline sm:text-base">
          {p.name}
        </h3>

        {p.description && (
          <ProductDescription text={p.description} />
        )}

        {/* per kg clearly visible on top of price */}
        <div className="mt-auto pt-2">
          <div className="mb-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              per {hasSizes ? "kg" : unitLabel(p.unit)}
            </p>
            <span className="text-base font-bold text-primary sm:text-base">
              INR {hasSizes ? Math.round(Number(p.price)) : Math.round(Number(p.price))}
            </span>
          </div>

          {/* Size selection for kg items */}
          {hasSizes && sizes.length > 1 && (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {sizes.map((s) => {
                const active = s.label === current.label;
                return (
                  <button
                    key={s.label}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelected(s.label);
                      setAddedMsg("");
                    }}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-background hover:border-primary/50"
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
          )}

          {/* selected size + price for it */}
          {hasSizes && (
            <p className="mb-2 text-xs text-muted-foreground">
              {current.label} · INR {unitPrice}
            </p>
          )}

          {/* Quantity stepper */}
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted-foreground">Qty</span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeQty(-1);
                }}
                aria-label="Decrease quantity"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border transition hover:border-primary active:scale-90"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[1.75rem] text-center text-sm font-bold">{qty}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  changeQty(1);
                }}
                aria-label="Increase quantity"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-border transition hover:border-primary active:scale-90"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* total for selection */}
          <div className="mb-2 flex items-center justify-between rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">Total</span>
            <span className="font-bold">INR {total}</span>
          </div>

          {/* Add to Cart */}
          {ordersOpen ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                add();
              }}
              disabled={outOfStock || wouldExceed}
              className={`w-full rounded-lg px-3 py-2 text-xs font-semibold transition active:scale-[0.98] ${
                outOfStock || wouldExceed
                  ? "bg-gray-200 text-gray-400"
                  : "bg-primary text-primary-foreground hover:opacity-90"
              }`}
            >
              {outOfStock || wouldExceed ? "Out of stock" : `Add to Cart`}
            </button>
          ) : (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onOrdersClosed?.();
              }}
              className="w-full rounded-lg bg-gray-200 px-3 py-2 text-xs font-semibold text-gray-400"
            >
              Closed
            </button>
          )}

          {addedMsg && (
            <p className="mt-1.5 text-center text-[11px] font-medium text-green-600">{addedMsg}</p>
          )}
        </div>
      </div>
      {detailOpen && (
        <ProductDetail
          product={p}
          categorySlug={categorySlug}
          ordersOpen={ordersOpen}
          onOrdersClosed={() => onOrdersClosed?.()}
          onClose={() => setDetailOpen(false)}
        />
      )}
    </div>
  );
}
