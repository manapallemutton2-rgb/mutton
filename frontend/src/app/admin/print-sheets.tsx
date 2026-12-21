"use client";

import { useEffect, useState } from "react";
import type { Order, OrderItem } from "@/lib/admin-types";
import { isPaidOnline, sumOf, splitByPayment, feeBreakdown } from "@/lib/admin-helpers";

export type PrintMode = "a4" | "thermal";
export type PrintScope =
  | {
      kind: "community";
      communityName: string;
      date: string;
      // Set when the press came from inside one payment pile: the sheet
      // then prints ONLY that pile, not both sections.
      payment?: "online" | "cash";
    }
  | {
      kind: "block";
      communityName: string;
      blockName: string;
      date: string;
      payment?: "online" | "cash";
    }
  | { kind: "order"; orderNumber: string }
  | null;


export function CodQr({
  upiId,
  amount,
  imgClassName,
}: {
  upiId: string;
  amount: number;
  imgClassName: string;
}) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!upiId) return;
    let live = true;
    const text = `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
      "Manapalle Products",
    )}&am=${amount.toFixed(2)}&cu=INR`;
    import("qrcode")
      .then((mod) => mod.default.toDataURL(text, { width: 256, margin: 1 }))
      .then((url) => {
        if (live) setSrc(url);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [upiId, amount]);
  if (!src) return null;
  return <img src={src} alt="Scan to pay" className={imgClassName} />;
}

export function PrintSheet({
  title,
  orders,
  items,
  upiId,
}: {
  title: string;
  orders: Order[];
  items: OrderItem[];
  upiId: string;
}) {
  // One sheet, two clearly separated sections: money already collected online
  // is not money to collect at the door, so whoever delivers should never have
  // to work out which is which. Empty sections are dropped rather than printed
  // as a header over nothing.
  const { online, cash } = splitByPayment(orders);
  const sections = [
    { heading: "ONLINE PAID", note: "already settled", rows: online },
    { heading: "CASH ON DELIVERY", note: "collect on delivery", rows: cash },
  ].filter((s) => s.rows.length > 0);
  const grandTotal = sumOf(orders);

  return (
    <div
      className="print-page a4-only bg-white p-6 text-black"
      style={{ border: "none", borderRadius: 0 }}
    >
      <div className="mb-4 flex items-center gap-4 border-b-2 border-black pb-3">
        <img src="/MM.jpeg" alt="Logo" className="h-14 w-14 object-contain" />
        <div>
          <h1 className="text-2xl font-bold leading-tight">
            Manapalle
            <span className="block text-sm font-medium">Mutton & Chicken</span>
          </h1>
          <p className="mt-1 text-xs text-gray-500">
            Fresh from the Village, Straight to Your Home &mdash; 9030901233
          </p>
          <p className="mt-1 text-sm font-bold">{title}</p>
          <p className="text-[10px] text-gray-600">Printed: {new Date().toLocaleString()}</p>
        </div>
      </div>

      {sections.length === 0 && <p>No orders.</p>}

      {sections.map((section) => (
        <div key={section.heading} className="mb-6">
          <div className="mb-2 flex items-baseline justify-between gap-2 border-2 border-black bg-black px-2 py-1 text-sm font-bold text-white">
            <span>
              {section.heading}
              <span className="ml-2 font-normal">({section.note})</span>
            </span>
            <span className="whitespace-nowrap">
              {section.rows.length} order{section.rows.length !== 1 ? "s" : ""} &mdash; INR{" "}
              {sumOf(section.rows)}
            </span>
          </div>

          {Array.from(new Set(section.rows.map((o) => o.block_name)))
            .sort()
            .map((blockName) => {
              const blockOrders = section.rows.filter((o) => o.block_name === blockName);
              const blockTotal = sumOf(blockOrders);
              return (
                <div key={blockName} className="mb-5 avoid-break">
                  <h2 className="mb-1.5 border-b-2 border-black px-2 py-0.5 text-sm font-bold bg-gray-100">
                    Block {blockName} &mdash; {blockOrders.length} order
                    {blockOrders.length !== 1 ? "s" : ""}
                  </h2>
                  {blockOrders.map((o) => {
                    const oItems = items.filter((i) => i.order_id === o.id);
                    const showAlt = o.alt_phone && o.alt_phone !== o.phone;
                    return (
                      <div
                        key={o.id}
                        className="mb-3 avoid-break border border-gray-400 p-2 text-xs"
                        style={{ borderRadius: 0 }}
                      >
                        <div className="flex items-baseline justify-between gap-2 border-b border-gray-300 pb-1 font-semibold">
                          <span className="truncate">
                            {o.order_number} &mdash; {o.customer_name}, {o.flat_no || "-"}
                          </span>
                          <span className="whitespace-nowrap text-[10px] text-gray-600">
                            {o.phone}
                            {showAlt ? ` / ${o.alt_phone}` : ""}
                          </span>
                        </div>
                        {o.packing_note && (
                          <div className="mt-1 px-1.5 py-0.5 text-[10px] font-semibold border border-gray-400 inline-block">
                            Note: {o.packing_note}
                          </div>
                        )}
                        <table className="mt-1.5 w-full border-collapse">
                          <thead>
                            <tr className="border-b border-gray-400 text-[10px] text-gray-600">
                              <th className="py-0.5 text-left w-[60%]">Item</th>
                              <th className="py-0.5 text-center w-[20%]">Qty</th>
                              <th className="py-0.5 text-right w-[20%]">Amount</th>
                            </tr>
                          </thead>
                          <tbody>
                            {oItems.map((it) => {
                              const lineAmt = Math.round(Number(it.price) * Number(it.quantity));
                              const qtyDisplay = it.unit + " x" + it.quantity;
                              return (
                                <tr key={it.id} className="border-b border-gray-200">
                                  <td className="py-0.5">{it.product_name}</td>
                                  <td className="py-0.5 text-center">{qtyDisplay}</td>
                                  <td className="py-0.5 text-right">INR {lineAmt}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                        {(() => {
                          const fb = feeBreakdown(o, oItems);
                          return fb.fee > 0 ? (
                            <>
                              <div className="mt-0.5 flex justify-between text-[11px] text-gray-600">
                                <span>Subtotal</span>
                                <span>INR {fb.subtotal}</span>
                              </div>
                              <div className="flex justify-between text-[11px] text-gray-600">
                                <span>Platform fee (2%)</span>
                                <span>INR {fb.fee}</span>
                              </div>
                            </>
                          ) : null;
                        })()}
                        <div className="mt-0.5 flex justify-between border-t-2 border-black pt-0.5 font-bold text-xs">
                          <span>
                            Total
                            {section.heading === "CASH ON DELIVERY" ? " (COD — collect)" : ""}
                          </span>
                          <span>INR {Math.round(Number(o.total))}</span>
                        </div>
                        {section.heading === "CASH ON DELIVERY" && upiId && (
                          <div className="mt-2 flex justify-end">
                            <div className="text-center">
                              <CodQr
                                upiId={upiId}
                                amount={Number(o.total)}
                                imgClassName="h-24 w-24"
                              />
                              <p className="mt-1 text-[10px] text-gray-600">
                                Scan to pay · INR {Math.round(Number(o.total))}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <div className="flex justify-between border-t-2 border-black px-2 py-0.5 text-xs font-bold">
                    <span>Block {blockName} Subtotal</span>
                    <span>INR {blockTotal}</span>
                  </div>
                </div>
              );
            })}

          <div className="flex justify-between border-t-2 border-black px-2 py-0.5 text-xs font-bold">
            <span>{section.heading} SUBTOTAL</span>
            <span>INR {sumOf(section.rows)}</span>
          </div>
        </div>
      ))}
      <div className="flex justify-between border-t-4 border-double border-black px-2 py-1 text-sm font-bold">
        <span>
          GRAND TOTAL &mdash; {orders.length} order{orders.length !== 1 ? "s" : ""}
        </span>
        <span>INR {grandTotal}</span>
      </div>
    </div>
  );
}

export function ThermalSheet({
  title,
  orders,
  items,
  groupByBlock,
  upiId,
}: {
  title: string;
  orders: Order[];
  items: OrderItem[];
  groupByBlock: boolean;
  upiId: string;
}) {
  const { online, cash } = splitByPayment(orders);
  const sections = [
    { heading: "ONLINE PAID", rows: online },
    { heading: "CASH ON DELIVERY", rows: cash },
  ].filter((s) => s.rows.length > 0);

  // Flatten sections into one list of block groups so every receipt keeps the
  // exact shape it had before; each group remembers which pile it belongs to,
  // and the first group of each pile carries a separator slip when both are
  // printed, so two stacks of paper can never be mixed up.
  const groups = sections.flatMap((section, si) => {
    const blockNames = groupByBlock
      ? Array.from(new Set(section.rows.map((o) => o.block_name))).sort()
      : [null];
    return blockNames.map((blockName, bi) => ({
      key: `${si}-${blockName ?? "all"}`,
      blockName,
      blocks: blockNames,
      section: section.heading,
      banner: sections.length > 1 && bi === 0 ? section : null,
      rows: blockName ? section.rows.filter((o) => o.block_name === blockName) : section.rows,
    }));
  });

  return (
    <div className="thermal-only">
      {groups.map((group) => {
        const { rows: bOrders, blockName } = group;
        const bTotal = sumOf(bOrders);
        return (
          <div key={group.key}>
            {group.banner && (
              <div className="thermal-page">
                <div className="thermal-receipt">
                  <div style={{ textAlign: "center" }}>
                    <img src="/MM.jpeg" alt="Logo" style={{ height: 48, margin: "0 auto" }} />
                  </div>
                  <div
                    style={{
                      textAlign: "center",
                      fontWeight: 800,
                      fontSize: 15,
                      letterSpacing: 1,
                      marginTop: "2mm",
                    }}
                  >
                    {group.banner.heading}
                  </div>
                  <div style={{ textAlign: "center", fontSize: 11, marginTop: "1mm" }}>
                    {group.banner.rows.length} orders &mdash; INR {sumOf(group.banner.rows)}
                  </div>
                  <div style={{ textAlign: "center", fontSize: 10, marginTop: "1mm" }}>
                    {title}
                  </div>
                </div>
              </div>
            )}
            {/* Each order gets its own full receipt */}
            {bOrders.map((o, idx) => {
              const oItems = items.filter((i) => i.order_id === o.id);
              const showAlt = o.alt_phone && o.alt_phone !== o.phone;
              return (
                <div
                  key={o.id}
                  className={"thermal-order" + (idx < bOrders.length - 1 ? " thermal-page" : "")}
                >
                  <div className="thermal-receipt">
                    <div style={{ textAlign: "center" }}>
                      <img src="/MM.jpeg" alt="Logo" style={{ height: 48, margin: "0 auto" }} />
                    </div>
                    <h1 style={{ textAlign: "center", fontSize: 16, letterSpacing: 1 }}>
                      MANAPALLE PRODUCTS
                    </h1>
                    <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                      {new Date(o.created_at).toLocaleString()}
                    </div>
                    <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                      Call: 9030 90 1233
                    </div>
                    <div className="divider-solid" />
                    <div
                      className="row"
                      style={{ borderBottom: "1px solid #000", paddingBottom: "1mm" }}
                    >
                      <b style={{ fontSize: 13 }}>{o.customer_name}</b>
                      <b style={{ fontSize: 12 }}>{o.order_number}</b>
                    </div>
                    <div style={{ fontSize: 11 }}>
                      Flat: {o.flat_no || "-"} | {o.phone}
                    </div>
                    {showAlt && <div style={{ fontSize: 11 }}>Alt: {o.alt_phone}</div>}
                    <div style={{ fontSize: 11, marginBottom: "1mm" }}>
                      {o.community_name} / Block {o.block_name}
                    </div>
                    {!isPaidOnline(o) && (
                      <div
                        style={{
                          border: "2px solid #000",
                          padding: "1.5mm 2mm",
                          marginBottom: "1mm",
                          textAlign: "center",
                        }}
                      >
                        <div style={{ fontSize: 14, fontWeight: 800, letterSpacing: 1 }}>
                          CASH ON DELIVERY
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 800 }}>
                          COLLECT: INR {Math.round(Number(o.total))}
                        </div>
                        {upiId && (
                          <div style={{ marginTop: "2mm" }}>
                            <CodQr
                              upiId={upiId}
                              amount={Number(o.total)}
                              imgClassName="mx-auto block h-[30mm] w-[30mm]"
                            />
                            <div style={{ fontSize: 10, marginTop: "1mm" }}>
                              Scan to pay
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {o.packing_note && (
                      <div
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          marginTop: "1mm",
                          marginBottom: "1mm",
                        }}
                      >
                        Note: {o.packing_note}
                      </div>
                    )}
                    <table style={{ marginTop: "1mm" }}>
                      <thead>
                        <tr style={{ borderBottom: "1px dashed #000" }}>
                          <th style={{ fontSize: 11, textAlign: "left", paddingBottom: "0.5mm" }}>
                            Item
                          </th>
                          <th style={{ fontSize: 11, textAlign: "center", paddingBottom: "0.5mm" }}>
                            Qty
                          </th>
                          <th style={{ fontSize: 11, textAlign: "right", paddingBottom: "0.5mm" }}>
                            Amt
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {oItems.map((it) => {
                          const lineAmt = Math.round(Number(it.price) * Number(it.quantity));
                          const qtyDisplay = it.unit + " x" + it.quantity;
                          return (
                            <tr key={it.id}>
                              <td style={{ fontSize: 11, paddingTop: "0.5mm" }}>
                                {it.product_name}
                              </td>
                              <td
                                style={{ textAlign: "center", fontSize: 11, paddingTop: "0.5mm" }}
                              >
                                {qtyDisplay}
                              </td>
                              <td style={{ textAlign: "right", fontSize: 11, paddingTop: "0.5mm" }}>
                                INR {lineAmt}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {(() => {
                      const fb = feeBreakdown(o, oItems);
                      return fb.fee > 0 ? (
                        <>
                          <div className="row" style={{ fontSize: 11, marginTop: "1mm" }}>
                            <span>Subtotal</span>
                            <span>INR {fb.subtotal}</span>
                          </div>
                          <div className="row" style={{ fontSize: 11 }}>
                            <span>Platform fee (2%)</span>
                            <span>INR {fb.fee}</span>
                          </div>
                        </>
                      ) : null;
                    })()}
                    <div
                      className="row"
                      style={{
                        borderTop: "2px solid #000",
                        marginTop: "1mm",
                        paddingTop: "1mm",
                        fontWeight: 800,
                        fontSize: 13,
                      }}
                    >
                      <span>TOTAL</span>
                      <span>INR {Math.round(Number(o.total))}</span>
                    </div>
                    <div
                      style={{
                        textAlign: "center",
                        marginTop: "2mm",
                        fontSize: 10,
                        borderTop: "1px dashed #000",
                        paddingTop: "1mm",
                      }}
                    >
                      Thank you! Visit again
                    </div>
                  </div>
                </div>
              );
            })}
            {/* Block summary page */}
            {group.blocks.length > 1 && bOrders.length > 1 && (
              <div className="thermal-page">
                <div className="thermal-receipt">
                  <div style={{ textAlign: "center" }}>
                    <img src="/MM.jpeg" alt="Logo" style={{ height: 48, margin: "0 auto" }} />
                  </div>
                  <h1 style={{ textAlign: "center", fontSize: 16, letterSpacing: 1 }}>
                    MANAPALLE MUTTON
                  </h1>
                  <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                    {new Date().toLocaleString()}
                  </div>
                  <div style={{ textAlign: "center", fontSize: 10, marginBottom: "2mm" }}>
                    Call: 9030 90 1233
                  </div>
                  <div className="divider-solid" />
                  <div style={{ textAlign: "center", fontWeight: 800, fontSize: 13 }}>
                    {group.section} &mdash; {blockName ? `Block ${blockName}` : "ALL BLOCKS"}
                  </div>
                  <div style={{ fontSize: 11 }}>Orders: {bOrders.length}</div>
                  <div className="divider-solid" />
                  {bOrders.map((o) => (
                    <div key={o.id} className="row" style={{ fontSize: 11, marginBottom: "0.5mm" }}>
                      <span>
                        {o.customer_name} &mdash; {o.order_number}
                      </span>
                      <span>INR {Math.round(Number(o.total))}</span>
                    </div>
                  ))}
                  <div className="divider-solid" />
                  <div className="row" style={{ fontWeight: 800, fontSize: 13 }}>
                    <span>{blockName ? `Block ${blockName}` : group.section} TOTAL</span>
                    <span>INR {bTotal}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Products ---------------- */
