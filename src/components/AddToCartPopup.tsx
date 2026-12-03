import { useState } from "react";
import { X, Minus, Plus } from "lucide-react";
import { addToCart } from "@/lib/cart";
import { getCategorySizeOptions, multiplierForUnit } from "@/lib/product-sizes";

export type PopupProduct = {
  id: string;
  name: string;
  unit: string;
  price: number;
  stock?: number | null;
  image_url?: string | null;
  description?: string | null;
  category?: string;
};

export function AddToCartPopup({
  product,
  categorySlug,
  ordersOpen,
  onClose,
  onOrdersClosed,
}: {
  product: PopupProduct;
  categorySlug: string;
  ordersOpen: boolean;
  onClose: () => void;
  onOrdersClosed?: () => void;
}) {
  const hasSizes = product.unit === "kg";
  const sizes = hasSizes
    ? getCategorySizeOptions(categorySlug, product.name)
    : [{ label: product.unit, multiplier: 1 }];
  const [selected, setSelected] = useState<string>(sizes[0]?.label ?? product.unit);
  const [qty, setQty] = useState(1);
  const [addedMsg, setAddedMsg] = useState("");

  const current = sizes.find((s) => s.label === selected) ?? sizes[0];
  const multiplier = hasSizes ? current.multiplier : 1;
  const unitPrice = hasSizes ? Math.round(product.price * multiplier) : Number(product.price);
  const total = unitPrice * qty;
  const unitDisplay =
    product.unit === "tray" ? "Tray" : product.unit === "dozen" ? "Dozen" : product.unit;

  const changeQty = (delta: number) => {
    setQty((q) => Math.max(1, q + delta));
    setAddedMsg("");
  };

  const add = () => {
    if (!ordersOpen) {
      onOrdersClosed?.();
      onClose();
      return;
    }
    const sizeLabel = hasSizes ? current.label : product.unit;
    addToCart(
      { product_id: product.id, name: product.name, unit: sizeLabel, price: unitPrice },
      qty,
    );
    setAddedMsg(`Added ${qty} × ${sizeLabel}${hasSizes ? "" : " " + unitDisplay}`);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Add ${product.name}`}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-card shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header image + name */}
        <div className="relative">
          <div className="aspect-[4/3] w-full overflow-hidden bg-muted">
            {product.image_url ? (
              <img
                src={product.image_url}
                alt={product.name}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
                No Image
              </div>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 rounded-full bg-black/60 p-2 text-white transition hover:bg-black/80 active:scale-95"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5">
          <h3 className="text-xl font-bold">{product.name}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {hasSizes ? "per kg" : `per ${unitDisplay}`}
          </p>

          {product.description && (
            <p className="mt-3 whitespace-pre-wrap text-sm text-muted-foreground">
              {product.description}
            </p>
          )}

          {/* Size selection */}
          {hasSizes && sizes.length > 1 && (
            <div className="mt-5">
              <label className="mb-2 block text-sm font-semibold">Select quantity / size</label>
              <div className="flex flex-wrap gap-2">
                {sizes.map((s) => {
                  const active = s.label === selected;
                  return (
                    <button
                      key={s.label}
                      onClick={() => {
                        setSelected(s.label);
                        setAddedMsg("");
                      }}
                      className={`rounded-xl border-2 px-4 py-3 text-sm font-semibold transition ${
                        active
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-background hover:border-primary/50"
                      }`}
                    >
                      {s.label}
                      <span className="ml-2 text-xs font-normal text-muted-foreground">
                        INR {Math.round(product.price * s.multiplier)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Price + qty */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Price
              </p>
              <p className="text-lg font-bold text-primary">INR {unitPrice}</p>
              {hasSizes && (
                <p className="text-xs text-muted-foreground">for {current.label}</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => changeQty(-1)}
                aria-label="Decrease quantity"
                className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-border transition hover:border-primary active:scale-90"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="min-w-[2.5rem] text-center text-lg font-bold">{qty}</span>
              <button
                onClick={() => changeQty(1)}
                aria-label="Increase quantity"
                className="flex h-11 w-11 items-center justify-center rounded-xl border-2 border-border transition hover:border-primary active:scale-90"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between rounded-xl bg-muted/50 px-4 py-3">
            <span className="text-sm font-medium text-muted-foreground">Total</span>
            <span className="text-lg font-bold">INR {total}</span>
          </div>

          {addedMsg && (
            <p className="mt-3 rounded-lg bg-green-50 px-3 py-2 text-center text-sm font-medium text-green-700">
              {addedMsg}
            </p>
          )}

          <div className="mt-4 flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 rounded-xl border-2 border-border py-3.5 text-base font-semibold hover:bg-muted"
            >
              Close
            </button>
            <button
              onClick={add}
              disabled={!ordersOpen}
              className="flex-[2] rounded-xl bg-primary py-3.5 text-base font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
            >
              {ordersOpen ? "Add to Cart" : "Closed"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
