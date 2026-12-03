import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Search, ShoppingCart, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getPhone, getRole } from "@/lib/session";
import { addToCart, getCart } from "@/lib/cart";
import { AppHeader } from "@/components/AppHeader";
import { OrdersClosedBanner } from "@/components/OrdersClosedBanner";
import { AddToCartPopup } from "@/components/AddToCartPopup";

type Product = {
  id: string;
  name: string;
  unit: string;
  price: number;
  active: boolean;
  category: string;
  subcategory?: string | null;
  image_url?: string | null;
  stock?: number | null;
  priority?: number | null;
  description?: string | null;
};
type PublicCategory = { name: string; slug: string; image_url?: string | null };
type PublicSubcategory = {
  name: string;
  slug: string;
  category_slug: string;
  priority?: number | null;
};
type PublicCategoryQueryClient = {
  from: (table: "categories") => {
    select: (columns: string) => Promise<{ data: unknown[] | null; error: unknown | null }>;
  };
};

const SIZE_OPTIONS = [
  { label: "500g", multiplier: 0.5 },
  { label: "750g", multiplier: 0.75 },
  { label: "1kg", multiplier: 1 },
];
// Size options for different categories
const ALL_SIZE_OPTIONS = SIZE_OPTIONS;

// Fish, prawns, and crab products are sold only in 1kg portions.
function getCategorySizeOptions(categorySlug: string, productName: string) {
  const fishOnly = `${categorySlug} ${productName}`.toLowerCase();
  if (/(fish|prawns?|crab)/.test(fishOnly)) {
    return [{ label: "1kg", multiplier: 1 }];
  }
  return ALL_SIZE_OPTIONS;
}

const FALLBACK_META = { label: "Category", color: "#145B42", bg: "#F3F4F6", image: undefined };

function prettifySlug(slug: string): string {
  return String(slug || "")
    .split("-")
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

export const Route = createFileRoute("/shop/$category")({
  component: CategoryPage,
  head: ({ params }) => {
    const meta = FALLBACK_META;
    return { meta: [{ title: `${meta.label} - Manapalle Products` }] };
  },
});

function CategoryPage() {
  const { category } = Route.useParams();
  const navigate = useNavigate();
  const [added, setAdded] = useState<string | null>(null);
  const [openProduct, setOpenProduct] = useState<Product | null>(null);
  const [cartTick, setCartTick] = useState(0);
  const [search, setSearch] = useState("");
  const [showClosedPopup, setShowClosedPopup] = useState(false);

  const { data: categoryRows = [], error: categoriesError } = useQuery<PublicCategory[]>({
    queryKey: ["categories", "public"],
    queryFn: async () => {
      const { data, error } = await (supabase as unknown as PublicCategoryQueryClient)
        .from("categories")
        .select("name, slug, image_url");
      if (error) throw error;
      return ((data as unknown as PublicCategory[]) || []).map((c) => ({
        ...c,
        slug: String(c.slug || "").toLowerCase(),
      }));
    },
    staleTime: 60_000,
    retry: 1,
  });

  const categorySlug = String(category || "").toLowerCase();
  const publicCategory = categoryRows.find((item) => item.slug === categorySlug);
  const fallbackMeta = FALLBACK_META;
  const catMeta = {
    ...fallbackMeta,
    label: publicCategory?.name || prettifySlug(categorySlug) || fallbackMeta.label,
    image: publicCategory?.image_url || fallbackMeta.image,
  };

  const { data: publicSubcategories = [] } = useQuery<PublicSubcategory[]>({
    queryKey: ["subcategories", "public", categorySlug],
    queryFn: async () => {
      const { data, error } = await (
        supabase as unknown as {
          from: (table: "subcategories") => {
            select: (columns: string) => Promise<{ data: unknown[] | null; error: unknown | null }>;
          };
        }
      )
        .from("subcategories")
        .select("name, slug, category_slug, priority");
      if (error) {
        // Subcategories are optional — missing table should not break product display.
        console.error("Failed to load subcategories:", error);
        return [];
      }
      return ((data as unknown as PublicSubcategory[]) || [])
        .filter((item) => String(item.category_slug || "").toLowerCase() === categorySlug)
        .sort(
          (a, b) =>
            (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
        );
    },
    staleTime: 60_000,
  });

  useEffect(() => {
    const phone = getPhone();
    const role = getRole();
    if (!phone) {
      navigate({ to: "/login" });
      return;
    }
    if (role === "admin") {
      navigate({ to: "/admin" });
      return;
    }
  }, [navigate]);

  const { data: settings = {} } = useQuery<Record<string, string>>({
    queryKey: ["settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("settings").select("*");
      if (error) return {};
      const map: Record<string, string> = {};
      (data || []).forEach((s) => {
        map[s.key] = s.value;
      });
      return map;
    },
    staleTime: 300_000,
  });

  const ordersOpen = settings.orders_open !== "false";

  // Re-render counts whenever the cart changes.
  useEffect(() => {
    const handler = () => setCartTick((t) => t + 1);
    window.addEventListener("cart-updated", handler);
    return () => window.removeEventListener("cart-updated", handler);
  }, []);

  const {
    data: products = [],
    isLoading,
    error: productsError,
  } = useQuery<Product[]>({
    queryKey: ["products", "active"],
    queryFn: async () => {
      const full = await supabase
        .from("products")
        .select("id, name, unit, price, image_url, active, category, subcategory, stock, priority, description")
        .eq("active", true);
      if (!full.error)
        return (
          ((full.data as unknown as Product[]) || []).map((p) => ({
            ...p,
            category: String(p.category || "").toLowerCase(),
          })) as Product[]
        ).sort((a, b) => {
          const pa = a.priority ?? 9999;
          const pb = b.priority ?? 9999;
          if (pa !== pb) return pa - pb;
          return a.name.localeCompare(b.name);
        });
      console.error("Failed to load products (full):", full.error);
      const minimal = await supabase
        .from("products")
        .select("id, name, unit, price, image_url, active, category")
        .eq("active", true);
      if (minimal.error) throw minimal.error;
      return (
        ((minimal.data as Product[]) || []).map((p) => ({
          ...p,
          category: String(p.category || "").toLowerCase(),
          subcategory: null,
          stock: null,
          priority: null,
        })) as Product[]
      ).sort((a, b) => a.name.localeCompare(b.name));
    },
    staleTime: 30_000,
    retry: 1,
  });

  const queryClient = useQueryClient();

  useEffect(() => {
    const channel = supabase
      .channel("products-stock")
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, () => {
        queryClient.invalidateQueries({ queryKey: ["products", "active"] });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient]);

  const cartCount = getCart().reduce((s, i) => s + i.quantity, 0);
  const loadError = productsError || categoriesError;

  const filtered = products
    .filter((p) => {
      const matchesCategory = String(p.category || "").toLowerCase() === categorySlug;
      const matchesSearch = p.name.toLowerCase().includes(search.toLowerCase());
      return matchesCategory && matchesSearch;
    })
    .sort((a, b) => {
      const pa = a.priority ?? 9999;
      const pb = b.priority ?? 9999;
      if (pa !== pb) return pa - pb;
      return a.name.localeCompare(b.name);
    });

  const add = (p: Product, sizeLabel: string, sizePrice: number) => {
    if (!ordersOpen) {
      setShowClosedPopup(true);
      return;
    }
    const cart = getCart();
    const inCart = cart.find((c) => c.product_id === p.id && c.unit === sizeLabel);
    const inCartQty = inCart ? inCart.quantity : 0;
    const sizeMultiplier = ALL_SIZE_OPTIONS.find((s) => s.label === sizeLabel)?.multiplier ?? 1;
    const cartKg = inCartQty * sizeMultiplier;
    if (p.stock != null && cartKg >= p.stock) {
      return;
    }
    addToCart({ product_id: p.id, name: p.name, unit: sizeLabel, price: sizePrice }, 1);
    const key = p.id + "|" + sizeLabel;
    setAdded(key);
    setTimeout(() => setAdded(null), 1000);
  };

  const hasSizes = (p: Product) => p.unit === "kg";

  return (
    <div className="min-h-screen bg-background">
      <AppHeader title={catMeta.label} />
      <main className="mx-auto max-w-6xl px-3 py-4 sm:px-4 sm:py-6">
        <OrdersClosedBanner />
        {loadError && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            Failed to load products: {(loadError as Error).message}
          </div>
        )}
        {/* ORDERS CLOSED POPUP */}
        {showClosedPopup && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-6">
            <div className="relative w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl">
              <button
                onClick={() => setShowClosedPopup(false)}
                className="absolute right-3 top-3 rounded-full p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-red-100">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#C94F5C"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-7 w-7"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="15" y1="9" x2="9" y2="15" />
                  <line x1="9" y1="9" x2="15" y2="15" />
                </svg>
              </div>
              <h3 className="text-center text-lg font-bold text-gray-900">Orders are Closed</h3>
              <p className="mt-2 text-center text-sm text-gray-500">
                We are not accepting orders right now. Please check back later or call us for
                inquiries.
              </p>
              <div className="mt-5 flex gap-3">
                <a
                  href="tel:9030901233"
                  className="flex-1 rounded-xl bg-[#C94F5C] py-3 text-center text-sm font-semibold text-white transition active:scale-[0.98]"
                >
                  Call Us
                </a>
                <button
                  onClick={() => setShowClosedPopup(false)}
                  className="flex-1 rounded-xl border border-gray-200 bg-gray-50 py-3 text-center text-sm font-semibold text-gray-700 transition hover:bg-gray-100 active:scale-[0.98]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* HEADER: Back + Search + Cart */}
        <div className="mb-5 flex items-center gap-3">
          <button
            onClick={() => navigate({ to: "/shop" })}
            className="flex items-center justify-center rounded-xl border bg-card p-3 shadow-sm transition active:scale-95"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex flex-1 items-center gap-3 rounded-xl border bg-card px-4 py-3 transition focus-within:ring-2 focus-within:ring-primary">
            <Search className="h-5 w-5 shrink-0 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${catMeta.label.toLowerCase()}...`}
              className="w-full bg-transparent text-base outline-none placeholder:text-muted-foreground"
            />
          </div>
          <button
            onClick={() => navigate({ to: "/cart" })}
            className="relative flex items-center justify-center rounded-xl bg-primary p-3 text-primary-foreground shadow-sm transition hover:opacity-90 active:scale-95"
          >
            <ShoppingCart className="h-5 w-5" />
            {cartCount > 0 && (
              <span className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-[10px] font-bold text-destructive-foreground shadow-sm">
                {cartCount}
              </span>
            )}
          </button>
        </div>

        {/* CATEGORY TITLE */}
        <div className="mb-4 flex items-center gap-2">
          <div
            className="flex h-8 w-8 items-center justify-center overflow-hidden rounded-lg"
            style={{ backgroundColor: catMeta.bg }}
          >
            {catMeta.image ? (
              <img src={catMeta.image} alt={catMeta.label} className="h-full w-full object-cover" />
            ) : (
              <span
                className="text-sm font-bold text-white"
                style={{
                  backgroundColor: catMeta.color,
                  width: "100%",
                  height: "100%",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {catMeta.label.charAt(0)}
              </span>
            )}
          </div>
          <h1 className="text-xl font-bold" style={{ color: catMeta.color }}>
            {catMeta.label}
          </h1>
          <span className="text-sm text-muted-foreground">({filtered.length})</span>
        </div>

        {publicSubcategories.length > 0 && (
          <div className="mb-5 flex flex-wrap gap-2">
            {publicSubcategories.map((subcategory) => (
              <span
                key={subcategory.slug}
                className="rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-sm font-medium text-primary"
              >
                {subcategory.name} (
                {
                  filtered.filter(
                    (p) =>
                      String(p.subcategory || "").toLowerCase() ===
                      String(subcategory.slug || "").toLowerCase(),
                  ).length
                }
                )
              </span>
            ))}
          </div>
        )}

        {/* PRODUCTS */}
        {isLoading ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="animate-pulse overflow-hidden rounded-xl border bg-card">
                <div className="aspect-square bg-muted" />
                <div className="p-3">
                  <div className="h-4 w-2/3 rounded bg-muted" />
                  <div className="mt-2 h-3 w-16 rounded bg-muted" />
                  <div className="mt-3 space-y-1.5">
                    <div className="h-7 w-full rounded-lg bg-muted" />
                    <div className="h-7 w-full rounded-lg bg-muted" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          search.trim() ? (
            <div className="rounded-xl border bg-card py-16 text-center">
              <p className="text-lg font-medium text-muted-foreground">No products found</p>
              <p className="mt-2 text-sm text-muted-foreground/70">Try a different search term</p>
            </div>
          ) : (
            <div className="rounded-2xl border bg-card py-16 text-center">
              <p className="text-2xl font-bold text-primary sm:text-3xl">Coming Soon</p>
              <p className="mt-3 px-6 text-sm text-muted-foreground sm:text-base">
                We're stocking up on this category. Check back shortly!
              </p>
              <button
                onClick={() => navigate({ to: "/shop" })}
                className="mt-6 rounded-xl bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98] sm:text-base"
              >
                Browse other categories
              </button>
            </div>
          )
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {filtered.map((p, idx) => {
              const sizes = hasSizes(p) ? getCategorySizeOptions(categorySlug, p.name) : null;
              return (
                <div key={p.id} className="contents">
                  {p.subcategory &&
                    (idx === 0 || filtered[idx - 1]?.subcategory !== p.subcategory) && (
                      <h2 className="col-span-full mt-3 border-b pb-2 text-lg font-bold text-primary first:mt-0">
                        {publicSubcategories.find((item) => item.slug === p.subcategory)?.name ||
                          p.subcategory}
                      </h2>
                    )}
                  <div
                    className={`animate-slide-up stagger-${Math.min(idx + 1, 6)} group flex flex-col overflow-hidden rounded-xl border bg-card shadow-sm transition hover:shadow-md`}
                  >
                    {/* Image */}
                    <div className="relative aspect-square shrink-0 overflow-hidden">
                      {p.image_url ? (
                        <img
                          src={p.image_url}
                          alt={p.name}
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-110"
                          loading="lazy"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-muted text-xs text-muted-foreground">
                          No Image
                        </div>
                      )}
                    </div>

                    {/* Info */}
                    <div className="flex flex-1 flex-col p-3">
                      <h3 className="text-sm font-semibold leading-tight sm:text-base">{p.name}</h3>

                        {p.description && (
                          <p className="mt-1 line-clamp-2 text-xs leading-snug text-muted-foreground">
                            {p.description}
                          </p>
                        )}

                        {/* Single + button with count; opens popup */}
                        <div className="mt-auto pt-2">
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-[10px] text-muted-foreground">
                                per {p.unit === "kg" ? "kg" : p.unit === "tray" ? "Tray" : p.unit === "dozen" ? "Dozen" : p.unit}
                              </p>
                              <span className="text-sm font-bold text-primary">
                                INR {Math.round(Number(p.price))}
                              </span>
                            </div>
                            {(() => {
                              const inCartCount = getCart()
                                .filter((c) => c.product_id === p.id)
                                .reduce((s, c) => s + c.quantity, 0);
                              return (
                                <button
                                  onClick={() => {
                                    if (!ordersOpen) {
                                      setShowClosedPopup(true);
                                      return;
                                    }
                                    setOpenProduct(p);
                                  }}
                                  disabled={!ordersOpen}
                                  aria-label={`Add ${p.name}`}
                                  className={`relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition active:scale-90 ${
                                    inCartCount > 0
                                      ? "bg-green-600 text-white"
                                      : "bg-primary text-primary-foreground"
                                  } ${!ordersOpen ? "bg-gray-200 text-gray-400" : ""}`}
                                >
                                  <Plus className="h-5 w-5" />
                                  {inCartCount > 0 && (
                                    <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white ring-2 ring-card">
                                      {inCartCount}
                                    </span>
                                  )}
                                </button>
                              );
                            })()}
                          </div>
                        </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {openProduct && (
          <AddToCartPopup
            product={openProduct}
            categorySlug={category}
            ordersOpen={ordersOpen}
            onClose={() => setOpenProduct(null)}
            onOrdersClosed={() => setShowClosedPopup(true)}
          />
        )}
      </main>
    </div>
  );
}
