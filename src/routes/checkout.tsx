import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle,
  ArrowLeft,
  Bluetooth,
  MapPin,
  Home,
  FileText,
  Truck,
  Package,
  Phone,
  CreditCard,
  Banknote,
} from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { OrdersClosedBanner } from "@/components/OrdersClosedBanner";
import { supabase } from "@/integrations/supabase/client";
import { CartItem, cartTotal, clearCart, getCart } from "@/lib/cart";
import { calculatePriceBreakdown } from "@/lib/pricing";
import { getPhone, getName } from "@/lib/session";
import { isPrinterConnected, printReceipt as btPrintReceipt } from "@/lib/bt-printer";
import { createRazorpayOrder, placePaidOrder, placeCodOrder } from "@/lib/razorpay.server";
import { sendOrderWhatsApp } from "@/lib/send-whatsapp.server";

type Community = { id: string; name: string };
type Block = { id: string; community_id: string; name: string };

export const Route = createFileRoute("/checkout")({
  component: CheckoutPage,
  head: () => ({ meta: [{ title: "Checkout - Manapalle Products" }] }),
});

function CheckoutPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [items, setItems] = useState<CartItem[]>([]);
  const [communityId, setCommunityId] = useState("");
  const [blockId, setBlockId] = useState("");
  const [flatNo, setFlatNo] = useState("");
  const [altPhone, setAltPhone] = useState("");
  const [packingNote, setPackingNote] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [doneOrder, setDoneOrder] = useState<{
    id: string;
    order_number: string;
    customer_name: string;
    flat_no: string;
    phone: string;
    alt_phone: string | null;
    packing_note: string | null;
    community_name: string;
    block_name: string;
    total: number;
    created_at: string;
  } | null>(null);
  const [doneItems, setDoneItems] = useState<
    { product_name: string; unit: string; price: number; quantity: number }[]
  >([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"online" | "cod">("online");
  const [doneMethod, setDoneMethod] = useState<"online" | "cod">("online");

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

  const { data: settings, isLoading: loadingSettings } = useQuery<Record<string, string>>({
    queryKey: ["settings"],
    queryFn: async () => {
      const { data, error } = await supabase.from("settings").select("*");
      if (error) {
        console.error("Failed to load settings:", error);
        return {};
      }
      const map: Record<string, string> = {};
      (data || []).forEach((s) => {
        map[s.key] = s.value;
      });
      return map;
    },
    staleTime: 300_000,
  });

  const ordersOpen = settings?.orders_open !== "false";

  const { data: communities = [] } = useQuery<Community[]>({
    queryKey: ["communities"],
    queryFn: async () => {
      const { data, error } = await supabase.from("communities").select("*").order("name");
      if (error) {
        console.error("Failed to load communities:", error);
        return [];
      }
      return (data as Community[]) || [];
    },
    staleTime: 300_000,
  });

  const { data: blocks = [] } = useQuery<Block[]>({
    queryKey: ["blocks"],
    queryFn: async () => {
      const { data, error } = await supabase.from("blocks").select("*").order("name");
      if (error) {
        console.error("Failed to load blocks:", error);
        return [];
      }
      return (data as Block[]) || [];
    },
    staleTime: 300_000,
  });

  const finalizeOrderSuccess = (orderNumber: string) => {
    const phone = getPhone();
    const customerName = getName() || "";
    const community = communities.find((c) => c.id === communityId);
    const block = blocks.find((b) => b.id === blockId);
    const snapshotTotal = calculatePriceBreakdown(cartTotal(items)).total;
    const snapshotItems = items.map((i) => ({
      product_name: i.name,
      unit: i.unit,
      price: i.price,
      quantity: i.quantity,
    }));

    clearCart();
    setDone(orderNumber);
    setDoneOrder({
      id: orderNumber,
      order_number: orderNumber,
      customer_name: customerName,
      flat_no: flatNo,
      phone: phone || "",
      alt_phone: altPhone || null,
      packing_note: packingNote || null,
      community_name: community?.name || "",
      block_name: block?.name || "",
      total: snapshotTotal,
      created_at: new Date().toISOString(),
    });
    setDoneItems(snapshotItems);
    queryClient.invalidateQueries({ queryKey: ["orders"] });
    queryClient.invalidateQueries({ queryKey: ["products", "active"] });

    // Thank-you + bill is sent automatically in the background — the success
    // page deliberately shows no WhatsApp UI for it.
    sendOrderWhatsApp({
      data: {
        phone: phone || "",
        customer_name: customerName,
        order_number: orderNumber,
        flat_no: flatNo,
        community_name: community?.name || "",
        block_name: block?.name || "",
        total: snapshotTotal,
        packing_note: packingNote || null,
        items: snapshotItems,
      },
    }).catch((err) => {
      console.error("WhatsApp confirmation failed:", err);
    });
  };

  const loadRazorpayScript = () => {
    return new Promise<boolean>((resolve, reject) => {
      if ((window as unknown as { Razorpay?: unknown }).Razorpay) return resolve(true);
      // A blocker can stall the request forever (neither onload nor onerror),
      // which used to leave the button stuck on "Processing Payment...".
      const timer = window.setTimeout(() => {
        reject(
          new Error(
            "Couldn't load the payment gateway. Check your connection, disable any ad-blocker, and try again.",
          ),
        );
      }, 15000);
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => {
        window.clearTimeout(timer);
        resolve(true);
      };
      script.onerror = () => {
        window.clearTimeout(timer);
        reject(
          new Error(
            "Couldn't load the payment gateway. Please disable any ad-blocker for this site and try again.",
          ),
        );
      };
      document.body.appendChild(script);
    });
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!ordersOpen) {
      setError("Orders are currently closed. Please try again later.");
      return;
    }
    if (!communityId || !blockId) {
      setError("Please select your community and block");
      return;
    }
    if (!flatNo.trim()) {
      setError("Please enter your flat or house number");
      return;
    }
    if (altPhone && !/^\d{10}$/.test(altPhone)) {
      setError("Alternative mobile number must be 10 digits");
      return;
    }
    if (items.length === 0) {
      setError("Your cart is empty");
      return;
    }

    const phone = getPhone();
    if (!phone) {
      navigate({ to: "/login" });
      return;
    }
    const customerName = getName() || "";
    const community = communities.find((c) => c.id === communityId);
    const block = blocks.find((b) => b.id === blockId);
    if (!community || !block) {
      setError("Invalid community or block selection");
      return;
    }

    setIsProcessing(true);
    try {
      // Shared payload — online and COD orders carry identical data.
      const orderPayload = {
        phone,
        customer_name: customerName,
        flat_no: flatNo,
        alt_phone: altPhone || null,
        packing_note: packingNote || null,
        community_id: communityId,
        block_id: blockId,
        community_name: community.name,
        block_name: block.name,
        total,
      };
      const itemPayload = items.map((i) => ({
        product_id: i.product_id,
        product_name: i.name,
        unit: i.unit,
        price: i.price,
        quantity: i.quantity,
      }));

      // Cash on Delivery — order created immediately, no payment gateway.
      if (paymentMethod === "cod") {
        const codResult = await placeCodOrder({
          data: { order: orderPayload, items: itemPayload },
        });
        setDoneMethod("cod");
        finalizeOrderSuccess(codResult.orderNumber);
        return;
      }

      const rzpOrder = await createRazorpayOrder({
        data: {
          amount: total,
          order: orderPayload,
          items: itemPayload,
        },
      });

      await loadRazorpayScript();

      const paymentResponse = await new Promise<{
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
      }>((resolve, reject) => {
        let settled = false;
        let probeId = 0;
        let openChecks = 0;
        const settle = {
          ok: (v: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            if (settled) return;
            settled = true;
            if (probeId) window.clearInterval(probeId);
            resolve(v);
          },
          fail: (err: Error) => {
            if (settled) return;
            settled = true;
            if (probeId) window.clearInterval(probeId);
            reject(err);
          },
        };

        const options = {
          key: rzpOrder.keyId,
          amount: rzpOrder.amount,
          currency: rzpOrder.currency,
          checkout_config_id: "config_U8Sx5GgMunQ348",
          name: "Manapalle Products",
          description: "Order payment",
          order_id: rzpOrder.orderId,
          handler: (response: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => settle.ok(response),
          modal: {
            ondismiss: () => settle.fail(new Error("Payment cancelled by user")),
          },
          prefill: {
            name: customerName,
            contact: phone,
          },
          theme: { color: "#145B42" },
        };
        const rzp = new (
          window as unknown as {
            Razorpay: new (o: unknown) => {
              open: () => void;
              on: (e: string, cb: (r: unknown) => void) => void;
            };
          }
        ).Razorpay(options);
        rzp.on("payment.failed", (resp: unknown) => {
          const r = resp as { error?: { description?: string } };
          settle.fail(new Error(r?.error?.description || "Payment failed"));
        });
        rzp.open();

        // Ad/pop-up blockers can silently stop the payment window from ever
        // opening — and Razorpay then fires no event at all, which used to
        // leave the button stuck on "Processing Payment...". Watch for the
        // modal appearing and bail out with a clear message if it doesn't.
        probeId = window.setInterval(() => {
          const modalOpen = document.querySelector(
            '.razorpay-container, iframe[src*="razorpay"]',
          );
          if (modalOpen) {
            window.clearInterval(probeId);
            probeId = 0;
            return;
          }
          if (++openChecks >= 20) {
            settle.fail(
              new Error(
                "The payment window didn't open. Please disable your ad-blocker or pop-up blocker for this site, then try again.",
              ),
            );
          }
        }, 300);
      });

      const result = await placePaidOrder({
        data: {
          order: orderPayload,
          items: itemPayload,
          payment: {
            razorpay_order_id: paymentResponse.razorpay_order_id,
            razorpay_payment_id: paymentResponse.razorpay_payment_id,
            razorpay_signature: paymentResponse.razorpay_signature,
          },
        },
      });

      setDoneMethod("online");
      finalizeOrderSuccess(result.orderNumber);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payment failed");
    } finally {
      setIsProcessing(false);
    }
  };

  const blocksForCommunity = blocks.filter((b) => b.community_id === communityId);
  const subtotal = cartTotal(items);
  const priceBreakdown = calculatePriceBreakdown(subtotal);
  const total = priceBreakdown.total;

  const placeOrder = handlePay;

  const btPrint = async () => {
    if (!doneOrder) return;
    const ok = await btPrintReceipt({
      orderNumber: doneOrder.order_number,
      customerName: doneOrder.customer_name,
      flatNo: doneOrder.flat_no,
      phone: doneOrder.phone,
      altPhone: doneOrder.alt_phone,
      communityName: doneOrder.community_name,
      blockName: doneOrder.block_name,
      packingNote: doneOrder.packing_note,
      items: doneItems.map((i) => ({
        name: i.product_name,
        unit: i.unit,
        price: i.price,
        quantity: i.quantity,
      })),
      total: doneOrder.total,
      date: new Date(doneOrder.created_at).toLocaleString(),
    });
    if (!ok) alert("Print failed. Please check the printer connection.");
  };

  if (done) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader title="Checkout" />
        <main className="mx-auto max-w-xl px-4 py-9 sm:py-14">
          {/* Hero */}
          <div className="animate-scale-in text-center">
            <div className="relative mx-auto mb-6 h-24 w-24 sm:h-28 sm:w-28">
              <span className="absolute inset-0 animate-ping rounded-full bg-green-500/20" />
              <span className="relative flex h-full w-full items-center justify-center rounded-full bg-gradient-to-br from-green-500 to-green-700 shadow-[0_12px_32px_rgba(21,128,61,0.35)]">
                <CheckCircle className="h-12 w-12 text-white sm:h-14 sm:w-14" strokeWidth={2.5} />
              </span>
            </div>
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Thank You!</h1>
            <p className="mt-2 text-base text-muted-foreground sm:text-lg">
              Your order has been placed successfully
            </p>
          </div>

          {/* Order card */}
          <div className="animate-slide-up stagger-1 mt-7 rounded-3xl border bg-card p-5 shadow-sm sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Order ID
                </p>
                <p className="font-mono text-2xl font-extrabold text-primary sm:text-3xl">{done}</p>
              </div>
              <span
                className={`shrink-0 rounded-full px-3 py-1 text-sm font-bold ${
                  doneMethod === "cod"
                    ? "bg-amber-100 text-amber-700"
                    : "bg-green-100 text-green-700"
                }`}
              >
                {doneMethod === "cod" ? "Cash on Delivery" : "Paid Online"}
              </span>
            </div>

            <div className="mt-4 rounded-2xl border border-dashed bg-primary/5 p-4 text-center">
              <p className="text-sm text-muted-foreground">
                {doneMethod === "cod" ? "Amount to pay on delivery" : "Amount paid"}
              </p>
              <p className="mt-0.5 text-3xl font-extrabold text-primary">
                INR {Math.round(Number(doneOrder?.total ?? 0))}
              </p>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <div className="rounded-2xl bg-muted/60 p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <MapPin className="h-3.5 w-3.5" /> Delivering to
                </p>
                <p className="mt-1 text-sm font-semibold">
                  {doneOrder?.community_name} / {doneOrder?.block_name}
                </p>
                <p className="text-sm text-muted-foreground">Flat {doneOrder?.flat_no || "-"}</p>
              </div>
              <div className="rounded-2xl bg-muted/60 p-3.5">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Phone className="h-3.5 w-3.5" /> Contact
                </p>
                <p className="mt-1 text-sm font-semibold">{doneOrder?.phone}</p>
                {doneOrder?.alt_phone && (
                  <p className="text-sm text-muted-foreground">Alt: {doneOrder.alt_phone}</p>
                )}
              </div>
            </div>

            <div className="mt-4 rounded-2xl border p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Package className="h-3.5 w-3.5" /> Your items
                </p>
                <span className="text-xs text-muted-foreground">
                  {doneItems.length} product{doneItems.length !== 1 ? "s" : ""}
                </span>
              </div>
              <ul className="mt-2 divide-y">
                {doneItems.map((it, idx) => (
                  <li key={idx} className="flex items-center justify-between gap-3 py-1.5 text-sm">
                    <span className="min-w-0 truncate text-muted-foreground">
                      {it.product_name}{" "}
                      <span className="font-medium text-foreground">
                        × {it.quantity} {it.unit}
                      </span>
                    </span>
                    <span className="shrink-0 font-medium">
                      INR {Math.round(Number(it.price) * Number(it.quantity))}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {doneOrder?.packing_note && (
              <div className="mt-3 rounded-2xl bg-yellow-50 p-3.5 text-sm">
                <span className="font-semibold">Note:</span> {doneOrder.packing_note}
              </div>
            )}
          </div>
          {/* COD callout */}
          {doneMethod === "cod" && doneOrder && (
            <div className="animate-slide-up stagger-2 mt-4 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-center text-sm font-semibold text-amber-800 sm:text-base">
              Cash on Delivery — please pay INR {Math.round(Number(doneOrder.total))} when your
              order is delivered.
            </div>
          )}

          <p className="animate-fade-in stagger-2 mt-5 text-center text-sm text-muted-foreground sm:text-base">
            We'll deliver to your community & block soon. Need help? Call{" "}
            <a
              href="tel:9030901233"
              className="font-semibold text-primary underline-offset-2 hover:underline"
            >
              9030 90 1233
            </a>
            .
          </p>
          <div className="mt-7 flex flex-col gap-3 sm:gap-4">
            <button
              onClick={() => navigate({ to: "/shop" })}
              className="rounded-xl bg-primary px-6 py-3.5 text-base font-semibold text-primary-foreground shadow-sm transition hover:opacity-90 active:scale-[0.98] sm:py-4 sm:text-lg"
            >
              Shop Again
            </button>
            <button
              onClick={() => navigate({ to: "/" })}
              className="rounded-xl border bg-card px-6 py-3.5 text-base font-semibold transition hover:bg-muted active:scale-[0.98] sm:py-4 sm:text-lg"
            >
              Go to Home
            </button>
            {doneOrder && isPrinterConnected() && (
              <button
                onClick={btPrint}
                className="flex items-center justify-center gap-2 rounded-xl border border-green-700 bg-green-50 px-6 py-3.5 text-base font-semibold text-green-700 transition hover:bg-green-100 active:scale-[0.98] sm:py-4 sm:text-lg"
              >
                <Bluetooth className="h-5 w-5" /> Print Receipt
              </button>
            )}
            <p className="text-center text-xs text-muted-foreground">
              Please take a screenshot of this page for your records.
            </p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <AppHeader title="Checkout" />
      <main className="mx-auto max-w-5xl px-3 py-4 sm:px-4 sm:py-6">
        <OrdersClosedBanner />
        <Link
          to="/cart"
          className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground transition hover:text-foreground sm:mb-6 sm:text-base"
        >
          <ArrowLeft className="h-4 w-4 sm:h-5 sm:w-5" /> Back to Cart
        </Link>
        <h1 className="mb-5 text-2xl font-bold sm:mb-6 sm:text-3xl">Checkout</h1>
        <form onSubmit={placeOrder} className="flex flex-col gap-6 lg:flex-row">
          {/* Delivery Form */}
          <div className="min-w-0 flex-1 rounded-2xl border bg-card p-5 sm:p-6">
            <div className="mb-5 flex items-center gap-3 sm:mb-6">
              <Truck className="h-5 w-5 text-primary sm:h-6 sm:w-6" />
              <h2 className="text-lg font-semibold sm:text-xl">Delivery Details</h2>
            </div>
            <div className="space-y-4 sm:space-y-5">
              <div>
                <label className="mb-1.5 block text-sm font-medium sm:mb-2 sm:text-base">
                  Your Community
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                  <span className="pl-4 sm:pl-5">
                    <MapPin className="h-4 w-4 text-muted-foreground sm:h-5 sm:w-5" />
                  </span>
                  <select
                    value={communityId}
                    onChange={(e) => {
                      setCommunityId(e.target.value);
                      setBlockId("");
                    }}
                    className="w-full bg-transparent px-3 py-3.5 text-sm outline-none sm:px-4 sm:py-4 sm:text-base"
                    required
                  >
                    <option value="">Select your community</option>
                    {communities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium sm:mb-2 sm:text-base">
                  Your Block
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                  <span className="pl-4 sm:pl-5">
                    <MapPin className="h-4 w-4 text-muted-foreground sm:h-5 sm:w-5" />
                  </span>
                  <select
                    value={blockId}
                    onChange={(e) => setBlockId(e.target.value)}
                    className="w-full bg-transparent px-3 py-3.5 text-sm outline-none sm:px-4 sm:py-4 sm:text-base"
                    required
                    disabled={!communityId}
                  >
                    <option value="">
                      {communityId ? "Select your block" : "Choose community first"}
                    </option>
                    {blocksForCommunity.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium sm:mb-2 sm:text-base">
                  Flat / House Number
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                  <span className="pl-4 sm:pl-5">
                    <Home className="h-4 w-4 text-muted-foreground sm:h-5 sm:w-5" />
                  </span>
                  <input
                    type="text"
                    value={flatNo}
                    onChange={(e) => setFlatNo(e.target.value)}
                    className="w-full bg-transparent px-3 py-3.5 text-sm outline-none sm:px-4 sm:py-4 sm:text-base"
                    placeholder="e.g. 101, A-12"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium sm:mb-2 sm:text-base">
                  Alt Mobile <span className="text-muted-foreground">(optional)</span>
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                  <span className="border-r bg-muted px-3 py-3.5 text-sm text-muted-foreground sm:px-4 sm:py-4 sm:text-base">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={altPhone}
                    onChange={(e) => setAltPhone(e.target.value.replace(/\D/g, ""))}
                    className="w-full bg-transparent px-3 py-3.5 text-sm outline-none sm:px-4 sm:py-4 sm:text-base"
                    placeholder="10-digit mobile (optional)"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-medium sm:mb-2 sm:text-base">
                  Packing Note <span className="text-muted-foreground">(optional)</span>
                </label>
                <div className="flex items-start overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                  <span className="pt-3.5 pl-4 sm:pt-4 sm:pl-5">
                    <FileText className="h-4 w-4 text-muted-foreground sm:h-5 sm:w-5" />
                  </span>
                  <textarea
                    value={packingNote}
                    onChange={(e) => setPackingNote(e.target.value)}
                    className="w-full bg-transparent px-3 py-3.5 text-sm outline-none sm:px-4 sm:py-4 sm:text-base"
                    placeholder="Low fat, small pieces, etc."
                    rows={3}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Order Summary */}
          <div className="w-full shrink-0 lg:w-[360px]">
            <div className="rounded-2xl border bg-card p-5 lg:sticky lg:top-24 sm:p-6">
              <h2 className="mb-4 text-lg font-semibold sm:mb-5 sm:text-xl">Order Summary</h2>
              <div className="max-h-60 space-y-3 overflow-y-auto sm:max-h-72 sm:space-y-4">
                {items.map((i) => (
                  <div key={i.product_id} className="flex justify-between text-sm sm:text-base">
                    <span className="text-muted-foreground">
                      {i.name} x {i.quantity} {i.unit}
                    </span>
                    <span className="font-medium">INR {Math.round(i.price * i.quantity)}</span>
                  </div>
                ))}
              </div>
              <div className="mt-4 border-t pt-4 sm:mt-5 sm:pt-5">
                <div className="flex justify-between text-sm sm:text-base">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="font-medium">INR {Math.round(priceBreakdown.subtotal)}</span>
                </div>
                <div className="mt-1 flex justify-between text-sm sm:text-base">
                  <span className="text-muted-foreground">Platform fee (2%)</span>
                  <span className="font-medium">INR {Math.round(priceBreakdown.platformFee)}</span>
                </div>
                <div className="mt-1 flex justify-between text-sm sm:text-base">
                  <span className="text-muted-foreground">GST (5%)</span>
                  <span className="font-medium">INR {Math.round(priceBreakdown.gst)}</span>
                </div>
                <div className="mt-1 flex justify-between text-sm sm:text-base">
                  <span className="text-muted-foreground">Delivery</span>
                  <span className="font-medium text-green-700">Free</span>
                </div>
                <div className="mt-2 flex justify-between text-lg font-bold sm:mt-3 sm:text-xl">
                  <span>Total</span>
                  <span className="text-primary">INR {Math.round(total)}</span>
                </div>
              </div>

              {/* Payment method */}
              <div className="mt-4 border-t pt-4 sm:mt-5 sm:pt-5">
                <p className="mb-2.5 text-sm font-semibold sm:text-base">Payment Method</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod("online")}
                    aria-pressed={paymentMethod === "online"}
                    disabled={isProcessing}
                    className={`flex flex-col items-center gap-1.5 rounded-xl border-2 px-3 py-3.5 text-sm font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:text-base ${
                      paymentMethod === "online"
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-background text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    <CreditCard className="h-5 w-5" />
                    Pay Online
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod("cod")}
                    aria-pressed={paymentMethod === "cod"}
                    disabled={isProcessing}
                    className={`flex flex-col items-center gap-1.5 rounded-xl border-2 px-3 py-3.5 text-sm font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:text-base ${
                      paymentMethod === "cod"
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-background text-muted-foreground hover:bg-muted"
                    }`}
                  >
                    <Banknote className="h-5 w-5" />
                    Cash on Delivery
                  </button>
                </div>
                <p className="mt-2 text-xs text-muted-foreground sm:text-sm">
                  {paymentMethod === "cod"
                    ? "Pay cash when your order is delivered."
                    : "Pay securely with UPI, card or netbanking."}
                </p>
              </div>
              {error && (
                <div className="mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive sm:mt-4 sm:px-5 sm:py-4 sm:text-base">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={isProcessing || !ordersOpen}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3.5 text-base font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50 sm:mt-6 sm:py-4 sm:text-lg"
              >
                {isProcessing && (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent sm:h-5 sm:w-5" />
                )}
                {isProcessing
                  ? paymentMethod === "cod"
                    ? "Placing Order..."
                    : "Processing Payment..."
                  : !ordersOpen
                    ? "Orders Closed"
                    : paymentMethod === "cod"
                      ? "Place Order (COD)"
                      : "Pay Online"}
              </button>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
