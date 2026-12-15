import { NextResponse, type NextRequest } from "next/server";

/**
 * Make sure FastAPI can tell callers apart.
 *
 * Every `/api/*` call is proxied to FastAPI by `next.config.mjs`, so without a
 * forwarded IP the backend would only ever see 127.0.0.1 — which is exactly
 * what every per-IP budget keys on (admin login, checkout, WhatsApp, login).
 *
 * Trust order matters. nginx sets `x-real-ip` from `$remote_addr`, which it
 * *overwrites*, so a browser cannot influence it. The other headers are only
 * consulted when that one is absent (local dev, or an edge that does not set
 * it). The client's own `x-forwarded-for` is replaced outright rather than
 * prepended to: keeping it in front would hand the backend an address the
 * caller chose, resetting every throttle on every request.
 */
export function middleware(request: NextRequest) {
  const trusted =
    request.headers.get("x-real-ip") ||
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("true-client-ip");

  if (!trusted) return NextResponse.next();

  const headers = new Headers(request.headers);
  headers.set("x-real-ip", trusted);
  headers.set("x-forwarded-for", trusted);

  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ["/api/:path*"],
};
