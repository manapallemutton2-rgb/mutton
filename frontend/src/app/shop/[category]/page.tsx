"use client";

import { useNavigate } from "@/lib/router";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Plus, Search, ShoppingCart, X } from "lucide-react";
import { getPhone, getRole } from "@/lib/session";
import { addToCart, getCart } from "@/lib/cart";
import { getProducts, getCategories, getSubcategories } from "@/lib/api";
import { useSettings } from "@/lib/use-settings";
import { AppHeader } from "@/components/AppHeader";
import { OrdersClosedBanner } from "@/components/OrdersClosedBanner";
import { ProductCard } from "@/components/ProductCard";
import { usePageTitle } from "@/lib/use-page-title";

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
type PublicCategory = {
  name: string;
  slug: string;
  image_url?: string | null;
  priority?: number | null;
};
type PublicSubcategory = {
  name: string;
  slug: string;
  category_slug: string;
  priority?: number | null;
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

// "Meat" is a parent category over meat/seafood. The member categories stay
// real categories (products keep their real category and subcategory); the
// Meat page shows the four members as tappable cards, ordered by the member
// priorities in Admin → Categories, and each card opens the member's normal
// page below. Membership is by category OR by name: a product tagged
// elsewhere whose name contains chicken/mutton/fish/prawn still belongs to
// that member. Keep in sync with the same block in app/shop/page.tsx.
const MEAT_SLUG = "meat";
const MEAT_MEMBER_SLUGS = ["mutton", "chicken", "fish", "prawns", "eggs"];
const MEAT_KEYWORDS = ["mutton", "chicken", "fish", "prawn"];
// A category is a member when its slug IS a meat word or CONTAINS one —
// "country-chicken" is chicken-family and belongs under Meat too.
const isMeatMember = (slug: string) =>
  MEAT_MEMBER_SLUGS.includes(slug) || MEAT_KEYWORDS.some((k) => slug.includes(k));
const MEAT_NAME_KEYWORDS: Record<string, string[]> = {
  mutton: ["mutton"],
  chicken: ["chicken"],
  fish: ["fish"],
  prawns: ["prawn"], // substring matches both "prawn" and "prawns"
};
const nameMatchesMember = (slug: string, productName: string) => {
  const keywords =
    MEAT_NAME_KEYWORDS[slug] || MEAT_KEYWORDS.filter((k) => slug.includes(k));
  const name = String(productName || "").toLowerCase();
  return keywords.some((k) => name.includes(k));
};
const isMeatProduct = (p: { category: string; name: string }) =>
  isMeatMember(p.category) || MEAT_MEMBER_SLUGS.some((s) => nameMatchesMember(s, p.name));

export default function CategoryPage() {
  const { category } = useParams<{ category: string }>();
  const navigate = useNavigate();
  usePageTitle(`${FALLBACK_META.label} - Manapalle Products`);
  const [added, setAdded] = useState<string | null>(null);
  const [cartTick, setCartTick] = useState(0);
  const [search, setSearch] = useState("");
  const [showClosedPopup, setShowClosedPopup] = useState(false);

  const { data: categoryRows = [], error: categoriesError } = useQuery<PublicCategory[]>({
    queryKey: ["categories", "public"],
    queryFn: async () => {
      const rows = await getCategories();
      return rows.map((c) => ({ ...c, slug: String(c.slug || "").toLowerCase() }));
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

  // The Meat page is a menu of its member categories, ordered by the
  // priorities set for them in Admin → Categories.
  const isMeat = categorySlug === MEAT_SLUG;
  const meatMemberOrder = (() => {
    // Every member category that exists gets a card — including variants
    // like country-chicken — ordered by their Admin → Categories priority.
    const present = categoryRows.map((c) => c.slug).filter(isMeatMember);
    const slugs = present.length ? present : [...MEAT_MEMBER_SLUGS];
    const priorityOf = (slug: string) =>
      categoryRows.find((c) => c.slug === slug)?.priority ?? Number.MAX_SAFE_INTEGER;
    return slugs.sort((a, b) => priorityOf(a) - priorityOf(b));
  })();

  const { data: publicSubcategories = [] } = useQuery<PublicSubcategory[]>({
    queryKey: ["subcategories", "public", categorySlug],
    queryFn: async () => {
      try {
        const rows = await getSubcategories();
        return rows
          .filter((item) => String(item.category_slug || "").toLowerCase() === categorySlug)
          .sort(
            (a, b) =>
              (a.priority ?? Number.MAX_SAFE_INTEGER) - (b.priority ?? Number.MAX_SAFE_INTEGER),
          );
      } catch (err) {
        // Subcategories are optional — a failure should not break product display.
        console.error("Failed to load subcategories:", err);
        return [];
      }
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

  const { data: settings = {}, isLoading: loadingSettings } = useSettings();

  // Fail closed while settings load.
  const ordersOpen = !loadingSettings && settings.orders_open !== "false";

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
      const rows = await getProducts();
      return rows
        .filter((p) => p.active)
        .map((p) => ({ ...p, category: String(p.category || "").toLowerCase() }))
        .sort((a, b) => {
          const pa = a.priority ?? 9999;
          const pb = b.priority ?? 9999;
          if (pa !== pb) return pa - pb;
          return a.name.localeCompare(b.name);
        });
    },
    staleTime: 0,
    retry: 1,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });

  const queryClient = useQueryClient();

  // Supabase Realtime is gone. Stock changes now arrive by re-fetching on an
  // interval (and the existing refetch-on-focus still covers tab switching).
  useEffect(() => {
    const timer = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: ["products", "active"] });
    }, 30_000);
    return () => clearInterval(timer);
  }, [queryClient]);

  const cartCount = getCart().reduce((s, i) => s + i.quantity, 0);
  const loadError = productsError || categoriesError;

  const filtered = products
    .filter((p) => {
      const slug = String(p.category || "").toLowerCase();
      // Member pages also pick up products tagged elsewhere whose name
      // contains the category word (e.g. "Chicken Curry Cut" under Others).
      const matchesCategory = isMeatMember(categorySlug)
        ? slug === categorySlug || nameMatchesMember(categorySlug, p.name)
        : slug === categorySlug;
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

  // Meat is a menu, not a product list: four member cards, each opening the
  // member's normal category page (where name-matched products also show).
  if (isMeat) {
    const memberCards = meatMemberOrder.map((slug) => {
      const row = categoryRows.find((c) => c.slug === slug);
      return {
        slug,
        name: row?.name || prettifySlug(slug),
        image: row?.image_url || undefined,
        count: products.filter(
          (p) => p.category === slug || nameMatchesMember(slug, p.name),
        ).length,
      };
    });
    const meatTotal = products.filter((p) => isMeatProduct(p)).length;
    return (
      <div className="min-h-screen bg-background">
        <AppHeader title={catMeta.label} />
        <main className="mx-auto max-w-6xl px-3 py-4 sm:px-4 sm:py-6">
          <OrdersClosedBanner />
          <div className="mb-5 flex items-center gap-3">
            <button
              onClick={() => navigate({ to: "/shop" })}
              className="flex items-center justify-center rounded-xl border bg-card p-3 shadow-sm transition active:scale-95"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2">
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
              <span className="text-sm text-muted-foreground">({meatTotal})</span>
            </div>
          </div>
          {loadError ? (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              Failed to load products: {(loadError as Error).message}
            </div>
          ) : isLoading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-52 animate-pulse rounded-2xl bg-muted sm:h-56" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
              {memberCards.map((card) => (
                <button
                  key={card.slug}
                  onClick={() =>
                    navigate({ to: "/shop/$category", params: { category: card.slug } })
                  }
                  className="group flex flex-col overflow-hidden rounded-2xl border bg-card shadow-sm transition hover:shadow-lg active:scale-[0.97]"
                >
                  <div className="relative flex h-40 w-full items-center justify-center overflow-hidden bg-white sm:h-44">
                    {card.image ? (
                      <img
                        src={card.image}
                        alt={card.name}
                        className="max-h-full max-w-full object-contain p-1"
                      />
                    ) : (
                      <div
                        className="flex h-full w-full items-center justify-center"
                        style={{ backgroundColor: catMeta.bg }}
                      >
                        <span
                          className="text-6xl font-extrabold sm:text-7xl"
                          style={{ color: catMeta.color }}
                        >
                          {card.name.charAt(0)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="w-full px-3 py-3 text-center">
                    <div
                      className="text-base font-bold sm:text-lg"
                      style={{ color: catMeta.color }}
                    >
                      {card.name}
                    </div>
                    <div className="mt-0.5 text-xs font-semibold text-muted-foreground">
                      {card.count === 0 ? (
                        <span className="text-primary">Coming Soon</span>
                      ) : (
                        <>
                          {card.count} {card.count === 1 ? "item" : "items"}
                        </>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </main>
      </div>
    );
  }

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

        {/* Mobile Blinkit-style: left vertical category sidebar + products */}
        <div className="flex gap-3 md:block">
          <aside className="md:hidden sticky top-2 z-10 w-[72px] shrink-0 overflow-y-auto overscroll-contain rounded-xl border bg-muted/30 py-1 h-[calc(100dvh-160px)]">
            <ul className="space-y-0.5 px-1 py-1">
              {categoryRows.map((cat) => {
                const activeCat = cat.slug === categorySlug;
                return (
                  <li key={cat.slug}>
                    <button
                      onClick={() => navigate({ to: "/shop/$category", params: { category: cat.slug } })}
                      className={`flex w-full flex-col items-center gap-1 rounded-lg px-1 py-2 text-center transition ${
                        activeCat
                          ? "bg-primary text-primary-foreground"
                          : "text-foreground hover:bg-muted"
                      }`}
                    >
                      <div className="h-10 w-10 overflow-hidden rounded-md bg-white">
                        {cat.image_url ? (
                          <img src={cat.image_url} alt={cat.name} className="h-full w-full object-cover" loading="lazy" />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-primary/10 text-sm font-bold text-primary">
                            {cat.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>
                      <span className="line-clamp-2 text-[10px] font-semibold leading-tight">
                        {cat.name}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          <div className="min-w-0 flex-1 md:w-auto">
        {/* PRODUCTS */}
        {isLoading ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
            {filtered.map((p, idx) => (
              <div key={p.id} className="contents">
                {p.subcategory &&
                  (idx === 0 || filtered[idx - 1]?.subcategory !== p.subcategory) && (
                    <h2 className="col-span-full mt-3 border-b pb-2 text-lg font-bold text-primary first:mt-0">
                      {publicSubcategories.find((item) => item.slug === p.subcategory)?.name ||
                        p.subcategory}
                    </h2>
                  )}
                <div className={`animate-slide-up stagger-${Math.min(idx + 1, 6)}`}>
                  <ProductCard
                    product={p}
                    categorySlug={category}
                    ordersOpen={ordersOpen}
                    onOrdersClosed={() => setShowClosedPopup(true)}
                    cartTick={cartTick}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
          </div>
        </div>
      </main>
    </div>
  );
}
