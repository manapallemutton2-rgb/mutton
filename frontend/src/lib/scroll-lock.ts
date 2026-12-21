/**
 * Reference-counted body scroll lock for modal layers (detail popup,
 * lightbox, poster popup). Overlapping layers each lock/unlock;
 * the page stays locked until the last layer closes — replacing the
 * previous per-component direct style writes that unlocked the page
 * while a popup underneath was still open.
 */

let locks = 0;

export function lockScroll(): void {
  locks += 1;
  if (typeof document !== "undefined") {
    document.body.style.overflow = "hidden";
  }
}

export function unlockScroll(): void {
  locks = Math.max(0, locks - 1);
  if (locks === 0 && typeof document !== "undefined") {
    document.body.style.overflow = "";
  }
}
