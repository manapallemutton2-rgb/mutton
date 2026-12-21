"use client";

import { useEffect, useRef, useState } from "react";
import { lockScroll, unlockScroll } from "@/lib/scroll-lock";
import { useFocusTrap } from "@/lib/focus-trap";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, X } from "lucide-react";

/**
 * Full-screen product photo viewer: tap the photo to zoom (tap again to
 * zoom back out, scroll to pan while zoomed), arrows/thumbnails to move
 * between the product's photos, Esc/backdrop to close.
 */
export function ImageLightbox({
  images,
  index,
  onClose,
}: {
  images: string[];
  index: number;
  onClose: () => void;
}) {
  const [current, setCurrent] = useState(index);
  const [zoomed, setZoomed] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useFocusTrap(rootRef, images.length > 0);

  useEffect(() => {
    setCurrent(index);
    setZoomed(false);
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (images.length > 1 && e.key === "ArrowRight") {
        setCurrent((c) => (c + 1) % images.length);
        setZoomed(false);
      }
      if (images.length > 1 && e.key === "ArrowLeft") {
        setCurrent((c) => (c - 1 + images.length) % images.length);
        setZoomed(false);
      }
    };
    window.addEventListener("keydown", onKey);
    lockScroll();
    return () => {
      window.removeEventListener("keydown", onKey);
      unlockScroll();
    };
  }, [images.length, onClose]);

  if (images.length === 0) return null;
  const safeIndex = Math.min(current, images.length - 1);
  const src = images[safeIndex];

  const step = (dir: 1 | -1) => {
    setCurrent((c) => (c + dir + images.length) % images.length);
    setZoomed(false);
  };

  // Portal to <body>: rendered inside a ProductCard, a transformed
  // ancestor (the slide-up card animation) would otherwise trap the
  // fixed overlay inside the card's box instead of the full screen.
  return createPortal(
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex flex-col bg-black/95"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Product photo"
    >
      <div className="flex items-center justify-between px-4 py-3 text-white">
        <span className="text-sm font-medium text-white/80">
          {safeIndex + 1} / {images.length}
        </span>
        <button
          onClick={onClose}
          aria-label="Close"
          className="rounded-full bg-white/15 p-2 transition hover:bg-white/25"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div
        className="flex flex-1 items-center justify-center gap-2 overflow-hidden px-2"
        onClick={(e) => e.stopPropagation()}
      >
        {images.length > 1 && (
          <button
            onClick={() => step(-1)}
            aria-label="Previous photo"
            className="shrink-0 rounded-full bg-white/15 p-2 text-white transition hover:bg-white/25"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}
        <div
          className={`max-h-full w-full max-w-3xl overflow-auto ${zoomed ? "cursor-zoom-out" : "cursor-zoom-in"}`}
          onClick={() => setZoomed((z) => !z)}
          title={zoomed ? "Tap to zoom out" : "Tap to zoom in"}
        >
          <img
            src={src}
            alt="Product photo enlarged"
            className={`rounded-lg transition-[width] duration-300 ${
              zoomed
                ? "w-[170vw] max-w-none sm:w-[120vw]"
                : "max-h-[72vh] w-full object-contain"
            }`}
          />
        </div>
        {images.length > 1 && (
          <button
            onClick={() => step(1)}
            aria-label="Next photo"
            className="shrink-0 rounded-full bg-white/15 p-2 text-white transition hover:bg-white/25"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-center gap-2 px-4 pb-2 pt-1 text-white/70">
        {zoomed ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
        <span className="text-xs">
          {zoomed ? "Tap to zoom out · scroll to pan" : "Tap photo to zoom"}
        </span>
      </div>

      {images.length > 1 && (
        <div
          className="flex justify-center gap-2 overflow-x-auto px-4 pb-4"
          onClick={(e) => e.stopPropagation()}
        >
          {images.map((url, i) => (
            <button
              key={`${url}-${i}`}
              onClick={() => {
                setCurrent(i);
                setZoomed(false);
              }}
              aria-label={`Photo ${i + 1}`}
              className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg ring-2 transition ${
                i === safeIndex ? "ring-amber-400" : "ring-white/20 hover:ring-white/50"
              }`}
            >
              <img src={url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}
