"use client";

import { Link, useNavigate } from "@/lib/router";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle,
  ArrowLeft,
  MapPin,
  Home,
  FileText,
  Truck,
} from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { OrdersClosedBanner } from "@/components/OrdersClosedBanner";
import { CartItem, cartTotal, clearCart, getCart, stockQty } from "@/lib/cart";
import { SIZE_OPTIONS } from "@/lib/product-sizes";
import { getProducts } from "@/lib/api";
import { calculatePriceBreakdown } from "@/lib/pricing";
import { computeDeliverySlotLabel } from "@/lib/delivery-slot";
import { getPhone, getName, getCommunity } from "@/lib/session";
import {
  createRazorpayOrder,
  placePaidOrder,
  placeCodOrder,
  sendOrderWhatsApp,
  getCommunities,
  getBlocks,
  walletBalance,
  walletOtpSend,
  walletTopupCreate,
  walletTopupVerify,
} from "@/lib/api";
import { useSettings } from "@/lib/use-settings";
import { usePageTitle } from "@/lib/use-page-title";

type Community = { id: string; name: string };
type Block = { id: string; community_id: string; name: string };

export default function CheckoutPage() {
  usePageTitle("Checkout - Manapalle Products");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [items, setItems] = useState<CartItem[]>([]);
  const [communityId, setCommunityId] = useState("");
  const [blockId, setBlockId] = useState("");
  const [flatNo, setFlatNo] = useState("");
  const [altPhone, setAltPhone] = useState("");
  const [email, setEmail] = useState("");
  const [packingNote, setPackingNote] = useState("");
  // Nothing is pre-selected: the customer has to consciously choose between
  // paying now and paying the delivery person, so an order can never be
  // placed under a method they did not pick.
  const [payMethod, setPayMethod] = useState<"online" | "cod" | "wallet" | null>(null);
  const [walletBalanceValue, setWalletBalanceValue] = useState<number | null>(null);
  const [walletOtpCode, setWalletOtpCode] = useState("");
  const [walletOtpSent, setWalletOtpSent] = useState(false);
  const [walletOtpSending, setWalletOtpSending] = useState(false);
  const [topupAmount, setTopupAmount] = useState("500");
  const [topupBusy, setTopupBusy] = useState(false);
  const [walletMsg, setWalletMsg] = useState("");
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
  const [isProcessing, setIsProcessing] = useState(false);
  // One idempotency key per checkout attempt: retries/double-clicks with
  // the same cart reuse it and the server returns the original order.
  const idemRef = useRef<{ key: string; sig: string } | null>(null);
  const idemKeyFor = (sig: string) => {
    if (!idemRef.current || idemRef.current.sig !== sig) {
      const key =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `k-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      idemRef.current = { key, sig };
    }
    return idemRef.current.key;
  };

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

  // Wallet balance for the logged-in number (refreshed on login changes).
  useEffect(() => {
    let cancelled = false;
    const fetchWallet = async () => {
      if (!getPhone()) return;
      try {
        const { balance } = await walletBalance();
        if (!cancelled) setWalletBalanceValue(balance);
      } catch {
        if (!cancelled) setWalletBalanceValue(0);
      }
    };
    void fetchWallet();
    const handler = () => void fetchWallet();
    window.addEventListener("session-updated", handler);
    return () => {
      cancelled = true;
      window.removeEventListener("session-updated", handler);
    };
  }, []);

  const { data: settings, isLoading: loadingSettings } = useSettings();

  // Fail closed while settings load (server also enforces).
  const ordersOpen = !loadingSettings && settings?.orders_open !== "false";

  const { data: communities = [] } = useQuery<Community[]>({
    queryKey: ["communities"],
    queryFn: async () => {
      try {
        return await getCommunities();
      } catch (err) {
        console.error("Failed to load communities:", err);
        return [];
      }
    },
    staleTime: 300_000,
  });

  const { data: blocks = [] } = useQuery<Block[]>({
    queryKey: ["blocks"],
    queryFn: async () => {
      try {
        return await getBlocks();
      } catch (err) {
        console.error("Failed to load blocks:", err);
        return [];
      }
    },
    staleTime: 300_000,
  });

  // Pre-fill the community picked at login (name match against the live
  // list; typed "Others" names simply don't match). Runs only while
  // nothing is selected, so a manual change is never overridden.
  useEffect(() => {
    if (communityId || communities.length === 0) return;
    const saved = getCommunity();
    if (!saved) return;
    const match = communities.find(
      (c) => c.name.trim().toLowerCase() === saved.trim().toLowerCase(),
    );
    if (match) setCommunityId(match.id);
  }, [communities, communityId]);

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
    // Fresh key for the NEXT order: reusing this one would make the
    // server return THIS order for an identical repeat purchase.
    idemRef.current = null;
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
    queryClient.invalidateQueries({ queryKey: ["orders"] });
    queryClient.invalidateQueries({ queryKey: ["products", "active"] });

    // Sent silently: the customer still gets the thank-you and bill on
    // WhatsApp, but there is no confirmation card on this screen any more.
    // The order has already succeeded, so a failed send is only logged.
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
    }).catch((err) => console.warn("WhatsApp confirmation not sent", err));
  };

  const loadRazorpayScript = () => {
    return new Promise<boolean>((resolve, reject) => {
      if ((window as unknown as { Razorpay?: unknown }).Razorpay) return resolve(true);
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.onload = () => resolve(true);
      script.onerror = () => reject(new Error("Failed to load Razorpay checkout"));
      document.body.appendChild(script);
    });
  };

  // Opens Razorpay checkout for a server-created order and resolves with
  // the payment response (shared by order payment and wallet top-up).
  const openRazorpayCheckout = async (
    rzpOrder: { orderId: string; amount: number; currency: string; keyId: string },
    description: string,
  ) => {
    await loadRazorpayScript();
    const phone = getPhone() || "";
    return new Promise<{
      razorpay_order_id: string;
      razorpay_payment_id: string;
      razorpay_signature: string;
    }>((resolve, reject) => {
      const options = {
        key: rzpOrder.keyId,
        amount: rzpOrder.amount,
        currency: rzpOrder.currency,
        checkout_config_id: "config_U8Sx5GgMunQ348",
        name: "Manapalle Products",
        description,
        order_id: rzpOrder.orderId,
        handler: (response: {
          razorpay_order_id: string;
          razorpay_payment_id: string;
          razorpay_signature: string;
        }) => resolve(response),
        modal: {
          ondismiss: () => reject(new Error("Payment cancelled by user")),
        },
        prefill: {
          name: getName() || "",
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
        reject(new Error(r?.error?.description || "Payment failed"));
      });
      rzp.open();
    });
  };

  const handleSendWalletOtp = async () => {
    setError("");
    setWalletMsg("");
    setWalletOtpSending(true);
    try {
      await walletOtpSend();
      setWalletOtpSent(true);
      setWalletMsg("OTP sent to your WhatsApp. Enter the 6-digit code to pay from wallet.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send OTP. Please try again.");
    } finally {
      setWalletOtpSending(false);
    }
  };

  const handleWalletTopup = async () => {
    setError("");
    setWalletMsg("");
    const amount = Number(topupAmount);
    if (!Number.isFinite(amount) || amount < 10) {
      setError("Minimum wallet top-up is ₹10.");
      return;
    }
    setTopupBusy(true);
    try {
      const key =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `wt-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      const rzpOrder = await walletTopupCreate({
        data: { amount, idempotency_key: key },
      });
      const payment = await openRazorpayCheckout(rzpOrder, "Wallet top-up");
      const result = await walletTopupVerify({ data: payment });
      setWalletBalanceValue(result.balance);
      setWalletOtpSent(false);
      setWalletOtpCode("");
      setWalletMsg(`₹${Math.round(result.balance)} in your wallet. Now send the OTP to pay.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Wallet top-up failed");
    } finally {
      setTopupBusy(false);
    }
  };

  const handlePay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing) return; // double-click guard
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
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Email address looks invalid");
      return;
    }
    if (items.length === 0) {
      setError("Your cart is empty");
      return;
    }
    if (!payMethod) {
      setError("Please choose how you would like to pay");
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
      // Revalidate against live catalogue: prices/stock may have changed
      // since the item was added (server also enforces — this just avoids
      // a confusing mid-payment failure and tells the shopper why).
      try {
        const live = await getProducts();
        const byId = new Map(live.map((p) => [p.id, p]));
        for (const i of items) {
          const lp = byId.get(i.product_id);
          if (!lp || lp.active === false) throw new Error(`"${i.name}" is no longer available. Please remove it and try again.`);
          // Cart price must still match the live price for this pack size
          // (kg lines store the pack price; piece lines store the unit price).
          const multiplier =
            lp.unit === "kg"
              ? (SIZE_OPTIONS.find((s) => s.label === i.unit)?.multiplier ?? 1)
              : 1;
          const expected = Math.round(Number(lp.price) * multiplier);
          if (Math.abs(expected - Number(i.price)) > 0.5) {
            throw new Error(`Price changed for "${i.name}". Please review your cart.`);
          }
          const need = stockQty(lp.unit, i.unit, i.quantity);
          if (lp.stock != null && need > Number(lp.stock)) throw new Error(`Only ${lp.stock} left for "${i.name}".`);
        }
      } catch (revalErr) {
        if (revalErr instanceof Error && /no longer|Only .* left|Price changed/.test(revalErr.message)) throw revalErr;
        // network hiccup fetching catalogue: server validation still applies.
      }
      const cartSig = items.map((i) => `${i.product_id}|${i.unit}|${i.quantity}|${i.price}`).join(",");
      const idempotency_key = idemKeyFor(cartSig);
      // Both payment paths send an identical order and cart — only what
      // happens next differs.
      const orderPayload = {
        phone,
        customer_name: customerName,
        flat_no: flatNo,
        alt_phone: altPhone || null,
        email: email.trim() || null,
        packing_note: packingNote || null,
        community_id: communityId,
        block_id: blockId,
        community_name: community.name,
        block_name: block.name,
        total,
      };
      const itemsPayload = items.map((i) => ({
        product_id: i.product_id,
        product_name: i.name,
        unit: i.unit,
        price: i.price,
        quantity: i.quantity,
      }));

      // Cash on delivery never touches Razorpay: the order is written
      // straight away and settled when it is handed over.
      if (payMethod === "cod") {
        if (total < codMin) {
          setError(
            `Cash on Delivery is available only for orders above ₹${codMin.toLocaleString("en-IN")}. Please pay online or add more items.`,
          );
          setIsProcessing(false);
          return;
        }
        const result = await placeCodOrder({
          data: { order: orderPayload, items: itemsPayload, idempotency_key },
        });
        finalizeOrderSuccess(result.orderNumber);
        return;
      }

      // Wallet: full payment from balance, gated by the WhatsApp OTP sent
      // to the logged-in number. The server re-checks balance + OTP and
      // debits inside the order transaction.
      if (payMethod === "wallet") {
        if (walletBalanceValue == null || walletBalanceValue < total) {
          setError(
            `Insufficient wallet balance (₹${walletBalanceValue ?? 0}). Please add money to your wallet and try again.`,
          );
          setIsProcessing(false);
          return;
        }
        if (!walletOtpSent) {
          setError("Please tap 'Send OTP on WhatsApp', then enter the code you received.");
          setIsProcessing(false);
          return;
        }
        if (!/^\d{6}$/.test(walletOtpCode.trim())) {
          setError("Please enter the 6-digit OTP sent to your WhatsApp.");
          setIsProcessing(false);
          return;
        }
        const result = await placeCodOrder({
          data: {
            order: orderPayload,
            items: itemsPayload,
            idempotency_key,
            payment_method: "wallet",
            wallet_otp_code: walletOtpCode.trim(),
          },
        });
        finalizeOrderSuccess(result.orderNumber);
        return;
      }

      const rzpOrder = await createRazorpayOrder({
        data: { amount: total, order: orderPayload, items: itemsPayload, idempotency_key },
      });

      const paymentResponse = await openRazorpayCheckout(rzpOrder, "Order payment");

      const result = await placePaidOrder({
        data: {
          order: orderPayload,
          items: itemsPayload,
          payment: {
            razorpay_order_id: paymentResponse.razorpay_order_id,
            razorpay_payment_id: paymentResponse.razorpay_payment_id,
            razorpay_signature: paymentResponse.razorpay_signature,
          },
        },
      });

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
  const codMinParsed = Number(settings?.cod_min_total);
  const codMin =
    Number.isFinite(codMinParsed) && codMinParsed > 0 ? codMinParsed : 1000;
  const codAllowed = total >= codMin;
  // Wallet is admin-controlled and defaults OFF: the option is hidden
  // entirely until Admin > Settings turns it on. The server enforces the
  // same gate, so a stale page cannot sneak a wallet payment through.
  const walletEnabled = settings?.wallet_enabled === "true";

  // If the cart drops below the COD threshold after COD was picked,
  // clear the selection so the submit button cannot promise COD.
  useEffect(() => {
    if (!codAllowed && payMethod === "cod") setPayMethod(null);
  }, [codAllowed, payMethod]);

  useEffect(() => {
    if (!walletEnabled && payMethod === "wallet") setPayMethod(null);
  }, [walletEnabled, payMethod]);

  const placeOrder = handlePay;

  if (done) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader title="Checkout" />
        <main className="mx-auto max-w-lg px-4 py-12 text-center sm:py-16">
          <div>
            <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-green-100 sm:mb-8 sm:h-24 sm:w-24">
              <CheckCircle className="h-10 w-10 text-green-600 sm:h-12 sm:w-12" />
            </div>
            <h1 className="text-3xl font-bold sm:text-4xl">Thank You!</h1>
            <p className="mt-3 text-lg font-semibold text-green-700 sm:text-xl">
              Your order has been placed successfully
            </p>
            <p className="mt-3 text-lg text-muted-foreground sm:text-xl">
              Order ID: <span className="font-mono font-bold text-primary">{done}</span>
            </p>
            <p className="mt-2 text-base text-muted-foreground sm:mt-3 sm:text-lg">
              We'll deliver to your community & block soon.
            </p>
            <p className="mt-4 text-sm text-muted-foreground sm:text-base">
              Need help? Call us at <span className="font-semibold text-primary">9030 90 1233</span>
            </p>
          </div>
          <div className="mt-8 flex flex-col gap-3 sm:mt-10 sm:gap-4">
            {doneOrder && (
              <>
                <p className="text-sm text-muted-foreground sm:text-base">
                  Please take a screenshot of this page for your records.
                </p>
              </>
            )}
            <button
              onClick={() => navigate({ to: "/shop" })}
              className="rounded-xl bg-primary px-6 py-3.5 text-base font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98] sm:px-8 sm:py-4 sm:text-lg"
            >
              Shop Again
            </button>
            <button
              onClick={() => navigate({ to: "/" })}
              className="rounded-xl border bg-card px-6 py-3.5 text-base font-semibold transition hover:bg-muted active:scale-[0.98] sm:px-8 sm:py-4 sm:text-lg"
            >
              Go to Home
            </button>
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
                  Email <span className="text-muted-foreground">(optional)</span>
                </label>
                <div className="flex items-center overflow-hidden rounded-xl border bg-background transition focus-within:ring-2 focus-within:ring-primary">
                  <input
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-transparent px-3 py-3.5 text-sm outline-none sm:px-4 sm:py-4 sm:text-base"
                    placeholder="you@example.com (optional)"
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
                  <span className="text-muted-foreground">Delivery</span>
                  <span className="font-medium text-green-700">Free</span>
                </div>
                <div className="mt-2 flex justify-between text-lg font-bold sm:mt-3 sm:text-xl">
                  <span>Total</span>
                  <span className="text-primary">INR {Math.round(total)}</span>
                </div>
                <div className="mt-3 flex items-start gap-2 rounded-xl bg-muted/60 px-3 py-2.5 text-sm">
                  <Truck className="mt-0.5 h-4 w-4 shrink-0 text-green-700" />
                  <span>
                    <span className="font-semibold">Delivery: {computeDeliverySlotLabel(settings ?? {})}</span>
                    <span className="block text-xs text-muted-foreground">
                      Auto-assigned from your order time (IST).
                    </span>
                  </span>
                </div>
              </div>

              {/* Nothing is pre-selected: both options are shown neutral and
                  the submit button stays disabled until one is tapped, so an
                  order can never be placed under a method the customer did
                  not pick. */}
              <div className="mt-4 border-t pt-4 sm:mt-5 sm:pt-5">
                <p className="mb-2 text-sm font-medium">How would you like to pay?</p>
                <div className="grid gap-2">
                  <button
                    type="button"
                    onClick={() => setPayMethod("online")}
                    aria-pressed={payMethod === "online"}
                    className={`rounded-xl border px-4 py-3 text-left transition ${
                      payMethod === "online"
                        ? "border-primary bg-primary/10 ring-2 ring-primary"
                        : "border-border bg-background hover:bg-muted"
                    }`}
                  >
                    <span className="block text-sm font-semibold">Pay Online</span>
                    <span className="block text-xs text-muted-foreground">
                      UPI, card or netbanking
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => codAllowed && setPayMethod("cod")}
                    aria-pressed={payMethod === "cod"}
                    aria-disabled={!codAllowed}
                    className={`rounded-xl border px-4 py-3 text-left transition ${
                      payMethod === "cod" && codAllowed
                        ? "border-primary bg-primary/10 ring-2 ring-primary"
                        : codAllowed
                          ? "border-border bg-background hover:bg-muted"
                          : "cursor-not-allowed border-border bg-muted/50 opacity-60"
                    }`}
                  >
                    <span className="block text-sm font-semibold">Cash on Delivery</span>
                    <span className="block text-xs text-muted-foreground">
                      {codAllowed
                        ? "Pay when your order arrives"
                        : `Available on orders above ₹${codMin.toLocaleString("en-IN")}`}
                    </span>
                  </button>
                  {walletEnabled && (
                  <button
                    type="button"
                    onClick={() => setPayMethod("wallet")}
                    aria-pressed={payMethod === "wallet"}
                    className={`rounded-xl border px-4 py-3 text-left transition ${
                      payMethod === "wallet"
                        ? "border-primary bg-primary/10 ring-2 ring-primary"
                        : "border-border bg-background hover:bg-muted"
                    }`}
                  >
                    <span className="block text-sm font-semibold">Pay from Wallet</span>
                    <span className="block text-xs text-muted-foreground">
                      {walletBalanceValue == null
                        ? "OTP verification on WhatsApp"
                        : `Balance: ₹${Math.round(walletBalanceValue)} · OTP on WhatsApp`}
                    </span>
                  </button>
                  )}
                </div>

                {payMethod === "wallet" && walletEnabled && (
                  <div className="mt-3 space-y-3 rounded-xl border border-border bg-muted/40 px-4 py-3">
                    <p className="text-sm text-muted-foreground">
                      Wallet balance:{" "}
                      <span className="font-semibold text-foreground">
                        ₹{walletBalanceValue == null ? "…" : Math.round(walletBalanceValue)}
                      </span>
                      {walletBalanceValue != null && walletBalanceValue >= total
                        ? " — enough for this order."
                        : " — add money to cover this order in full."}
                    </p>
                    {(walletBalanceValue == null || walletBalanceValue < total) && (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          inputMode="numeric"
                          min={10}
                          value={topupAmount}
                          onChange={(e) => setTopupAmount(e.target.value)}
                          aria-label="Wallet top-up amount in rupees"
                          className="w-28 rounded-lg border bg-background px-3 py-2 text-sm font-medium outline-none focus:ring-2 focus:ring-primary"
                        />
                        <button
                          type="button"
                          onClick={() => void handleWalletTopup()}
                          disabled={topupBusy}
                          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
                        >
                          {topupBusy ? "Adding…" : "Add Money"}
                        </button>
                      </div>
                    )}
                    {walletBalanceValue != null && walletBalanceValue >= total && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSendWalletOtp()}
                            disabled={walletOtpSending}
                            className="rounded-lg bg-[#128C4B] px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
                          >
                            {walletOtpSending
                              ? "Sending…"
                              : walletOtpSent
                                ? "Resend OTP on WhatsApp"
                                : "Send OTP on WhatsApp"}
                          </button>
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            maxLength={6}
                            value={walletOtpCode}
                            onChange={(e) =>
                              setWalletOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                            }
                            placeholder="6-digit OTP"
                            aria-label="Wallet OTP from WhatsApp"
                            className="w-36 rounded-lg border bg-background px-3 py-2 text-sm font-medium tracking-widest outline-none focus:ring-2 focus:ring-primary"
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          A code will arrive on your WhatsApp number. Enter it above, then
                          place the order.
                        </p>
                      </div>
                    )}
                    {walletMsg && (
                      <p className="text-sm font-medium text-green-700">{walletMsg}</p>
                    )}
                  </div>
                )}
                {!codAllowed && (
                  <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-400 sm:text-sm">
                    Cash on Delivery is available only for orders above ₹
                    {codMin.toLocaleString("en-IN")}. Please pay online, or add
                    more items to your cart.
                  </p>
                )}
              </div>

              {error && (
                <div className="mt-3 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive sm:mt-4 sm:px-5 sm:py-4 sm:text-base">
                  {error}
                </div>
              )}
              <button
                type="submit"
                disabled={isProcessing || !ordersOpen || !payMethod}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-primary py-3.5 text-base font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50 sm:mt-6 sm:py-4 sm:text-lg"
              >
                {isProcessing
                  ? payMethod !== "online"
                    ? "Placing Order..."
                    : "Processing Payment..."
                  : !ordersOpen
                    ? "Orders Closed"
                    : !payMethod
                      ? "Choose a payment method"
                      : payMethod === "cod"
                        ? "Place Order (Cash on Delivery)"
                        : payMethod === "wallet"
                          ? `Pay ₹${Math.round(total)} from Wallet`
                          : "Pay Online"}
              </button>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
