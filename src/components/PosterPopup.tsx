import { useCallback, useEffect, useRef, useState } from "react";
import { X, ChevronLeft, ChevronRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export function PosterPopup() {
  const [open, setOpen] = useState(true);
  const [index, setIndex] = useState(0);
  const touchX = useRef<number | null>(null);

  // Posters are managed by the admin (Settings > Popup Posters), max 3.
  const { data: posters = [] } = useQuery<{ src: string; alt: string }[]>({
    queryKey: ["popup", "posters"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("settings")
        .select("value")
        .eq("key", "popup_posters")
        .maybeSingle();
      if (error || !data) return [];
      try {
        const parsed = JSON.parse(data.value || "[]") as string[];
        return (Array.isArray(parsed) ? parsed : [])
          .filter((u): u is string => typeof u === "string" && u.trim().length > 0)
          .slice(0, 3)
          .map((src, i) => ({ src, alt: `Offer ${i + 1}` }));
      } catch {
        return [];
      }
    },
    staleTime: 60_000,
  });

  const safeIndex = posters.length > 0 ? Math.min(index, posters.length - 1) : 0;

  const close = useCallback(() => setOpen(false), []);
  const go = useCallback(
    (dir: 1 | -1) =>
      setIndex((i) =>
        posters.length === 0 ? 0 : (i + dir + posters.length) % posters.length,
      ),
    [posters.length],
  );

  // Keep index valid whenever the poster list changes.
  useEffect(() => {
    setIndex((i) => (posters.length === 0 ? 0 : Math.min(i, posters.length - 1)));
  }, [posters.length]);

  const shouldShow = open && posters.length > 0;

  // Lock body scroll ONLY while visible; always restore.
  useEffect(() => {
    if (!shouldShow) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") go(1);
      if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      // Restore scrolling; never re-apply a possibly-"hidden" previous value.
      document.body.style.overflow = prev === "hidden" ? "" : prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [shouldShow, close, go]);

  // Safety net: never leave the page scroll-locked on unmount.
  useEffect(() => {
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  if (!shouldShow) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-3 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Offers and announcements"
    >
      <div className="relative flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-background shadow-2xl">
        <button
          onClick={close}
          aria-label="Close popup"
          className="absolute right-2 top-2 z-10 rounded-full bg-black/60 p-2 text-white transition hover:bg-black/80 active:scale-95"
        >
          <X className="h-5 w-5" />
        </button>

        <div
          className="relative max-h-[75vh] w-full touch-pan-y select-none overflow-hidden bg-[#FFF8EC]"
          onTouchStart={(e) => {
            touchX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            if (touchX.current === null) return;
            const dx = e.changedTouches[0].clientX - touchX.current;
            if (dx < -40) go(1);
            else if (dx > 40) go(-1);
            touchX.current = null;
          }}
        >
          <img
            key={posters[safeIndex].src}
            src={posters[safeIndex].src}
            alt={posters[safeIndex].alt}
            className="max-h-[75vh] w-full object-contain"
            draggable={false}
          />

          {posters.length > 1 && (
            <>
              <button
                onClick={() => go(-1)}
                aria-label="Previous poster"
                className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white transition hover:bg-black/80 active:scale-95"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                onClick={() => go(1)}
                aria-label="Next poster"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white transition hover:bg-black/80 active:scale-95"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}
        </div>

        <div className="flex items-center justify-center gap-2 bg-background px-4 pt-3">
          {posters.map((_, i) => (
            <button
              key={i}
              onClick={() => setIndex(i)}
              aria-label={`Go to poster ${i + 1}`}
              className={`h-2 rounded-full transition-all duration-300 ${
                i === safeIndex
                  ? "w-6 bg-primary"
                  : "w-2 bg-muted-foreground/30 hover:bg-muted-foreground/50"
              }`}
            />
          ))}
          <span className="ml-2 text-xs font-medium text-muted-foreground">
            {safeIndex + 1} / {posters.length}
          </span>
        </div>

        <div className="bg-background p-4">
          <button
            onClick={close}
            className="w-full rounded-xl bg-primary py-3 text-base font-semibold text-primary-foreground transition hover:opacity-90 active:scale-[0.98]"
          >
            Start Shopping
          </button>
        </div>
      </div>
    </div>
  );
}
