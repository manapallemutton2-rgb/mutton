import { createContext, useCallback, useContext, useRef, useState } from "react";
import type { ReactNode } from "react";

export type ConfirmOptions = {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};

type ConfirmFn = (options: ConfirmOptions | string) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error("useConfirm must be used inside <ConfirmProvider>");
  return ctx;
}

type PendingState = {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
};

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingState | null>(null);
  const pendingRef = useRef<PendingState | null>(null);

  const confirm = useCallback<ConfirmFn>((input) => {
    const options: ConfirmOptions = typeof input === "string" ? { message: input } : input;
    return new Promise<boolean>((resolve) => {
      // Resolve any stale dialog first so only one is ever active.
      pendingRef.current?.resolve(false);
      const next = { options, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);

  const settle = useCallback((value: boolean) => {
    pendingRef.current?.resolve(value);
    pendingRef.current = null;
    setPending(null);
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {pending && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => settle(false)}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            className="w-full max-w-sm rounded-t-2xl bg-card p-5 shadow-2xl sm:rounded-2xl sm:p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="confirm-title"
              className="text-lg font-bold"
              style={{ color: pending.options.danger ? "#DC2626" : undefined }}
            >
              {pending.options.title || "Are you sure?"}
            </h3>
            <p className="mt-2 text-sm text-muted-foreground">{pending.options.message}</p>

            <div className="mt-6 flex gap-3">
              <button
                onClick={() => settle(false)}
                autoFocus
                className="flex-1 rounded-xl border bg-background py-3 text-base font-medium hover:bg-muted"
              >
                {pending.options.cancelLabel || "Cancel"}
              </button>
              <button
                onClick={() => settle(true)}
                className={`flex-1 rounded-xl py-3 text-base font-semibold text-white transition hover:opacity-90 ${
                  pending.options.danger !== false ? "bg-red-600 hover:bg-red-700" : "bg-primary"
                }`}
              >
                {pending.options.confirmLabel || "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
