"use client";

import { Link, useNavigate } from "@/lib/router";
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
  MessageCircle,
} from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { OrdersClosedBanner } from "@/components/OrdersClosedBanner";
import { CartItem, cartTotal, clearCart, getCart } from "@/lib/cart";
import { calculatePriceBreakdown } from "@/lib/pricing";
import { getPhone, getName } from "@/lib/session";
import { isPrinterConnected, printReceipt as btPrintReceipt } from "@/lib/bt-printer";
import {
  createRazorpayOrder,
  placePaidOrder,
  placeCodOrder,
  sendOrderWhatsApp,
  getCommunities,
  getBlocks,
} from "@/lib/api";
import { useSettings } from "@/lib/use-settings";
import { buildOrderThankYouMessage, buildShopWaLink } from "@/lib/whatsapp";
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
  const [packingNote, setPackingNote] = useState("");
  // Nothing is pre-selected: the customer has to consciously choose between
  // paying now and paying the delivery person, so an order can never be
  // placed under a method they did not pick.
  const [payMethod, setPayMethod] = useState<"online" | "cod" | null>(null);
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
  const [waLink, setWaLink] = useState("");
  const [waStatus, setWaStatus] = useState<"sending" | "sent" | "manual" | "failed">("sending");
  const [isProcessing, setIsProcessing] = useState(false);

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

  const { data: settings, isLoading: loadingSettings } = useSettings();

  const ordersOpen = settings?.orders_open !== "false";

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
    const orderInfo = {
      order_number: orderNumber,
      customer_name: customerName,
      flat_no: flatNo,
      phone: phone || "",
      community_name: community?.name || "",
      block_name: block?.name || "",
      total: snapshotTotal,
      packing_note: packingNote || null,
    };
    const fallbackMsg = buildOrderThankYouMessage(orderInfo, snapshotItems);
    const fallbackLink = buildShopWaLink(fallbackMsg);
    setWaLink(fallbackLink);
    setWaStatus("sending");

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
    })
      .then((res) => {
        if (res.waLink) setWaLink(res.waLink);
        setWaStatus(res.sent ? "sent" : res.reason === "not-configured" ? "manual" : "failed");
      })
      .catch(() => setWaStatus("failed"));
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
      // Both payment paths send an identical order and cart — only what
      // happens next differs.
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
        const result = await placeCodOrder({
          data: { order: orderPayload, items: itemsPayload },
        });
        finalizeOrderSuccess(result.orderNumber);
        return;
      }

      const rzpOrder = await createRazorpayOrder({
        data: { amount: total, order: orderPayload, items: itemsPayload },
      });

      await loadRazorpayScript();

      const paymentResponse = await new Promise<{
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
          description: "Order payment",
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
          reject(new Error(r?.error?.description || "Payment failed"));
        });
        rzp.open();
      });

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
          {/* WhatsApp confirmation */}
          <div className="mt-6 rounded-2xl border bg-card p-4 text-left sm:p-5">
            <div className="flex items-center gap-2 font-semibold">
              <MessageCircle className="h-5 w-5 text-green-600" />
              WhatsApp confirmation
            </div>
            {waStatus === "sending" && (
              <p className="mt-2 text-sm text-muted-foreground">
                Sending thank-you + bill to your WhatsAppGÇª
              </p>
            )}
            {waStatus === "sent" && (
              <p className="mt-2 text-sm text-green-700">
                Gï¿½ï¿½ Thank-you message with your order details has been sent to your WhatsApp number (
                {doneOrder?.phone}).
              </p>
            )}
            {(waStatus === "manual" || waStatus === "failed") && (
              <>
                <p className="mt-2 text-sm text-muted-foreground">
                  {waStatus === "failed"
                    ? "Auto-send failed Gï¿½ï¿½ tap below to get your bill on WhatsApp:"
                    : "Tap below to get your thank-you bill on WhatsApp:"}
                </p>
                {waLink && (
                  <a
                    href={waLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-[#25D366] px-6 py-3.5 text-base font-semibold text-white transition hover:brightness-95 active:scale-[0.98]"
                  >
                    <MessageCircle className="h-5 w-5" /> Get bill on WhatsApp
                  </a>
                )}
              </>
            )}
            {waStatus === "sent" && waLink && (
              <a
                href={waLink}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 block text-center text-sm text-muted-foreground underline hover:text-foreground"
              >
                Open WhatsApp chat
              </a>
            )}
          </div>
          <div className="mt-8 flex flex-col gap-3 sm:mt-10 sm:gap-4">
            {doneOrder && (
              <>
                {isPrinterConnected() && (
                  <button
                    onClick={btPrint}
                    className="flex items-center justify-center gap-3 rounded-xl bg-green-700 px-6 py-3.5 text-base font-semibold text-white transition hover:bg-green-800 active:scale-[0.98] sm:px-8 sm:py-4 sm:text-lg"
                  >
                    <Bluetooth className="h-5 w-5 sm:h-6 sm:w-6" /> Print via Bluetooth
                  </button>
                )}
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
        {doneOrder && (
          <div className="thermal-only">
            <div className="thermal-page">
              <div className="thermal-receipt">
                <div style={{ textAlign: "center" }}>
                  <img src="/MM.jpeg" alt="Logo" style={{ height: 48, margin: "0 auto" }} />
                </div>
                <h1 style={{ textAlign: "center", fontSize: 16, letterSpacing: 1 }}>
                  MANAPALLE PRODUCTS
                </h1>
                <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                  {new Date(doneOrder.created_at).toLocaleString()}
                </div>
                <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                  Call: 9030 90 1233
                </div>
                <div className="divider-solid" />
                <div
                  className="row"
                  style={{ borderBottom: "1px solid #000", paddingBottom: "1mm" }}
                >
                  <b style={{ fontSize: 13 }}>{doneOrder.customer_name}</b>
                  <b style={{ fontSize: 12 }}>{doneOrder.order_number}</b>
                </div>
                <div style={{ fontSize: 11 }}>
                  Flat: {doneOrder.flat_no || "-"} | {doneOrder.phone}
                </div>
                {doneOrder.alt_phone && (
                  <div style={{ fontSize: 11 }}>Alt: {doneOrder.alt_phone}</div>
                )}
                <div style={{ fontSize: 11 }}>
                  {doneOrder.community_name} / {doneOrder.block_name}
                </div>
                {doneOrder.packing_note && (
                  <div style={{ fontSize: 11, fontWeight: 800, marginTop: "1mm" }}>
                    Note: {doneOrder.packing_note}
                  </div>
                )}
                <div className="divider" />
                <table style={{ marginTop: "1mm" }}>
                  <tbody>
                    {doneItems.map((it, idx) => {
                      const lineAmt = Math.round(Number(it.price) * Number(it.quantity));
                      return (
                        <tr key={idx}>
                          <td style={{ fontSize: 11 }}>{it.product_name}</td>
                          <td style={{ textAlign: "center", fontSize: 11 }}>
                            {it.unit} x{it.quantity}
                          </td>
                          <td style={{ textAlign: "right", fontSize: 11 }}>INR {lineAmt}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="divider" />
                {(() => {
                  const rs = doneItems.reduce(
                    (s, i) => s + Number(i.price) * Number(i.quantity),
                    0,
                  );
                  const rb = calculatePriceBreakdown(rs);
                  return (
                    <>
                      <div className="row" style={{ fontSize: 11 }}>
                        <span>Subtotal</span>
                        <span>INR {Math.round(rb.subtotal)}</span>
                      </div>
                      <div className="row" style={{ fontSize: 11 }}>
                        <span>Platform fee (2%)</span>
                        <span>INR {Math.round(rb.platformFee)}</span>
                      </div>
                      <div className="row" style={{ fontSize: 11 }}>
                        <span>GST (5%)</span>
                        <span>INR {Math.round(rb.gst)}</span>
                      </div>
                    </>
                  );
                })()}
                <div className="row" style={{ fontWeight: 800, fontSize: 13 }}>
                  <span>TOTAL</span>
                  <span>INR {Math.round(Number(doneOrder.total))}</span>
                </div>
                <div
                  style={{
                    textAlign: "center",
                    marginTop: "3mm",
                    fontSize: 10,
                    borderTop: "1px dashed #000",
                    paddingTop: "1mm",
                  }}
                >
                  Thank you! Visit again
                </div>
              </div>
            </div>
          </div>
        )}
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
                    onClick={() => setPayMethod("cod")}
                    aria-pressed={payMethod === "cod"}
                    className={`rounded-xl border px-4 py-3 text-left transition ${
                      payMethod === "cod"
                        ? "border-primary bg-primary/10 ring-2 ring-primary"
                        : "border-border bg-background hover:bg-muted"
                    }`}
                  >
                    <span className="block text-sm font-semibold">Cash on Delivery</span>
                    <span className="block text-xs text-muted-foreground">
                      Pay when your order arrives
                    </span>
                  </button>
                </div>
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
                  ? payMethod === "cod"
                    ? "Placing Order..."
                    : "Processing Payment..."
                  : !ordersOpen
                    ? "Orders Closed"
                    : !payMethod
                      ? "Choose a payment method"
                      : payMethod === "cod"
                        ? "Place Order (Cash on Delivery)"
                        : "Pay Online"}
              </button>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
