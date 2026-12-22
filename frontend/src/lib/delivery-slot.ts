/**
 * Delivery slot shown at checkout — mirrors backend/app/services/delivery.py.
 *
 * Order before the cutoff (default 13:00 IST) -> same-day evening slot;
 * at/after the cutoff -> next-day morning slot. Times come from the public
 * settings (admin-editable); malformed/missing values fall back to the
 * defaults. Computed in Asia/Kolkata regardless of the device timezone;
 * the server recomputes and stores the authoritative label on the order.
 */

export type DeliverySettings = Record<string, string | undefined>;

const DEFAULTS = {
  delivery_cutoff: "13:00",
  delivery_morning_start: "06:00",
  delivery_morning_end: "10:00",
  delivery_evening_start: "17:30",
  delivery_evening_end: "19:30",
} as const;

function parseTime(value: string | undefined, fallback: string): [number, number] {
  const m = value?.trim().match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (m) return [Number(m[1]), Number(m[2])];
  const [h, mm] = fallback.split(":");
  return [Number(h), Number(mm)];
}

function fmt12h([h, m]: [number, number]): string {
  const suffix = h < 12 ? "AM" : "PM";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${suffix}`;
}

/** Format an HH:MM setting as a 12-hour time (e.g. "17:30" -> "5:30 PM"). */
export function formatDeliveryTime(value: string | undefined, fallback: string): string {
  return fmt12h(parseTime(value, fallback));
}

export function computeDeliverySlotLabel(
  settings: DeliverySettings,
  now: Date = new Date(),
): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const hour = get("hour") % 24;
  const minute = get("minute");

  const cutoff = parseTime(settings.delivery_cutoff, DEFAULTS.delivery_cutoff);
  const beforeCutoff = hour < cutoff[0] || (hour === cutoff[0] && minute < cutoff[1]);

  if (beforeCutoff) {
    const start = parseTime(settings.delivery_evening_start, DEFAULTS.delivery_evening_start);
    const end = parseTime(settings.delivery_evening_end, DEFAULTS.delivery_evening_end);
    return `Today, ${fmt12h(start)} – ${fmt12h(end)}`;
  }
  const start = parseTime(settings.delivery_morning_start, DEFAULTS.delivery_morning_start);
  const end = parseTime(settings.delivery_morning_end, DEFAULTS.delivery_morning_end);
  return `Tomorrow, ${fmt12h(start)} – ${fmt12h(end)}`;
}
