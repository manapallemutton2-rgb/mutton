"use client";

import { useRef, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import type { Order } from "@/lib/admin-types";
import { formatDDMMYYYY, toISODate, parseISODate, EMPTY_COUNTS, isPaidOnline } from "@/lib/admin-helpers";

/** Shown when an admin data query fails — errors are never disguised as empty data. */
export function AdminQueryError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-center">
      <p className="font-semibold text-destructive">Could not load this data.</p>
      <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-3 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98]"
      >
        Try again
      </button>
    </div>
  );
}

export function PaymentBadge({ order }: { order: Order }) {
  const online = isPaidOnline(order);
  const wallet = order.payment_method === "wallet";
  return (
    <span
      className={`ml-2 inline-block rounded px-1.5 py-0.5 align-middle text-[10px] font-bold ${
        wallet
          ? "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300"
          : online
            ? "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"
            : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
      }`}
    >
      {wallet ? "WALLET" : online ? "PAID" : "CASH"}
    </span>
  );
}

export function DateCalendarPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);

  const openPicker = (e: React.MouseEvent<HTMLInputElement>) => {
    // Try the programmatic opener first (best coverage in Chrome/Edge/Firefox).
    const el = inputRef.current;
    if (el && typeof el.showPicker === "function") {
      try {
        el.showPicker();
        return;
      } catch {
        // Ignore; fall back to the input's native click-to-open below.
      }
    }
    // Last resort: ensure the input is focused; a visible date input opens its
    // native picker on click in every browser (incl. Safari).
    e.currentTarget.focus();
  };

  return (
    <div className="relative flex cursor-pointer select-none items-center gap-3 rounded-2xl border-2 border-primary/50 bg-card px-5 py-3 shadow-sm transition hover:border-primary">
      <span className="pointer-events-none flex items-center gap-3 text-lg font-bold text-foreground">
        <Calendar className="h-6 w-6 text-primary" />
        {value ? formatDDMMYYYY(value) : "DD/MM/YYYY"}
      </span>
      {/* Visible native date input layered on top. Its text is transparent so our
          DD/MM/YYYY label shows through, but it stays clickable so the native
          picker opens reliably in every browser (incl. Safari). */}
      <input
        ref={inputRef}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onClick={openPicker}
        aria-label="Select date"
        className="absolute inset-0 z-10 h-full w-full cursor-pointer appearance-none bg-transparent text-transparent caret-transparent outline-none [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0"
      />
    </div>
  );
}

/**
 * Month grid calendar with the day's order count printed on it.
 *
 * The native date field above is fine for one-off input, but the order views
 * are really about *which day was busy*, so the tally belongs on the day
 * itself: a day with orders is shaded and numbered, an empty day is not.
 *
 * Sunday-first, like a wall calendar. `counts` is keyed by local YYYY-MM-DD
 * (see toISODate) and is optional so the calendar still works without data.
 */
export function MonthCalendar({
  value,
  onChange,
  counts = EMPTY_COUNTS,
}: {
  value: string;
  onChange: (v: string) => void;
  counts?: ReadonlyMap<string, number>;
}) {
  const initial = parseISODate(value) ?? new Date();
  const [view, setView] = useState(() => new Date(initial.getFullYear(), initial.getMonth(), 1));

  const todayISO = toISODate(new Date());
  const firstWeekday = new Date(view.getFullYear(), view.getMonth(), 1).getDay();
  const daysInMonth = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  const monthLabel = view.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const selectedCount = value ? counts.get(value) ?? 0 : 0;

  const shift = (delta: number) =>
    setView((v) => new Date(v.getFullYear(), v.getMonth() + delta, 1));

  return (
    <div className="rounded-2xl border-2 border-primary/50 bg-card p-3 shadow-sm sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => shift(-1)}
          aria-label="Previous month"
          className="rounded-lg p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2 text-base font-bold sm:text-lg">
          <Calendar className="h-5 w-5 text-primary" aria-hidden="true" />
          {monthLabel}
        </div>
        <button
          type="button"
          onClick={() => shift(1)}
          aria-label="Next month"
          className="rounded-lg p-2 text-muted-foreground transition hover:bg-muted hover:text-foreground"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      <div
        aria-hidden="true"
        className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-muted-foreground sm:text-xs"
      >
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
          <div key={`${d}-${i}`}>{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: firstWeekday }, (_, i) => (
          <div key={`blank-${i}`} />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const iso = `${view.getFullYear()}-${String(view.getMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const count = counts.get(iso) ?? 0;
          const isSelected = iso === value;
          const isToday = iso === todayISO;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => onChange(iso)}
              aria-pressed={isSelected}
              aria-label={`${day} ${monthLabel}${count ? `, ${count} orders` : ", no orders"}`}
              className={[
                "flex aspect-square flex-col items-center justify-center rounded-lg border text-sm transition",
                isSelected
                  ? "border-primary bg-primary font-bold text-primary-foreground"
                  : isToday
                    ? "border-primary/60 bg-primary/10 font-semibold text-foreground"
                    : count > 0
                      ? "border-transparent bg-muted/60 text-foreground hover:border-primary/40"
                      : "border-transparent text-muted-foreground hover:bg-muted",
              ].join(" ")}
            >
              <span className="leading-none">{day}</span>
              {/* Always render the second line so every cell lines up, even when
                  there is no count to show. */}
              <span
                className={[
                  "mt-0.5 text-[10px] leading-none",
                  isSelected
                    ? "text-primary-foreground/90"
                    : count > 0
                      ? "text-primary"
                      : "text-transparent",
                ].join(" ")}
              >
                {count > 0 ? count : "0"}
              </span>
            </button>
          );
        })}
      </div>

      <p className="mt-2 text-center text-[11px] text-muted-foreground" aria-live="polite">
        {value
          ? `${formatDDMMYYYY(value)} — ${selectedCount} order${selectedCount === 1 ? "" : "s"}`
          : "Pick a day"}
      </p>
    </div>
  );
}

/* ---------------- Customers (logged in, never ordered) ---------------- */
