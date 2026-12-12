import { createMiddleware } from "@tanstack/react-start";
import { getAdminToken } from "@/lib/session";

// Registered as a global `functionMiddleware` in `src/start.ts` so every
// serverFn call carries the admin session token when one exists. Server-side,
// `requireAdmin` rejects admin mutations issued without a valid token.
export const attachAdminToken = createMiddleware({ type: "function" }).client(async ({ next }) => {
  const token = getAdminToken();
  return next({
    headers: token ? { "x-admin-token": token } : {},
  });
});
