"use client";

/**
 * Port of the legacy `__root.tsx` maintenance check + footer shell.
 *
 * `getRole()` reads localStorage, so the role is captured in an effect instead
 * of during the first render — that keeps the server HTML and the first client
 * render identical (no hydration mismatch) before the real value is known.
 */

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getRole, type UserRole } from "@/lib/session";
import { getMe } from "@/lib/api";
import { useSettings } from "@/lib/use-settings";
import { MaintenanceScreen } from "@/components/MaintenanceScreen";
import { BtPrinterButton } from "@/components/BtPrinterButton";
import { Footer } from "@/components/Footer";

function useSessionRole(): UserRole | null {
  const [role, setRole] = useState<UserRole | null>(null);

  useEffect(() => {
    const sync = () => setRole(getRole());
    sync();
    // Validate an "admin" claim against the server once: a forged
    // localStorage role must not even bypass the maintenance screen.
    // On 401 api.ts clears the session and dispatches session-updated.
    if (getRole() === "admin") {
      getMe().catch(() => {});
    }
    window.addEventListener("session-updated", sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("session-updated", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return role;
}

function MaintenanceCheck({ children }: { children: ReactNode }) {
  const role = useSessionRole();
  const pathname = usePathname();
  const isAdmin = role === "admin";
  const isAdminLogin = pathname === "/admin-login";

  const { data: settings = {}, isLoading } = useSettings();

  // Admin and admin-login bypass maintenance mode.
  if (!isLoading && !isAdmin && !isAdminLogin && settings.maintenance_mode === "true") {
    return <MaintenanceScreen message={settings.maintenance_message} />;
  }

  // Always render the same tree (footer included) so hydration never mismatches
  // — the footer must come AFTER the page content.
  return (
    <>
      {children}
      <Footer />
      {isAdmin && <BtPrinterButton />}
    </>
  );
}

let queryClientSingleton: QueryClient | null = null;

function getQueryClient(): QueryClient {
  if (!queryClientSingleton) {
    queryClientSingleton = new QueryClient({
      defaultOptions: {
        queries: { refetchOnWindowFocus: false },
      },
    });
  }
  return queryClientSingleton;
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={getQueryClient()}>
      <MaintenanceCheck>{children}</MaintenanceCheck>
    </QueryClientProvider>
  );
}
