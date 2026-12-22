import { createRequire } from "node:module";
import path from "node:path";

// Load the single shared `.env` at the repo root so backend + frontend keep
// using the same secrets (frontend/.env.local still overrides if present).
const require = createRequire(import.meta.url);
const dotenv = require("dotenv");
dotenv.config({ path: path.resolve(process.cwd(), "../.env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

// Where the Next.js server proxies `/api/*` to. This is server-side only —
// browsers never see it (they call `/api/...` on this origin).
const PROXY_TARGET = process.env.API_PROXY_TARGET || "http://127.0.0.1:8000";

// Optional: point the browser straight at another origin instead of the
// same-origin `/api` proxy. Empty by default so a deployed site keeps working
// (hard-coding an origin here would make every visitor call their own
// localhost).
const BROWSER_API_ORIGIN = (process.env.NEXT_PUBLIC_API_ORIGIN || "").replace(/\/$/, "");

/** @type {import("next").NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The app uses plain <img> everywhere (legacy behaviour) — keep it that way
  // instead of letting Next optimise/rewrite image URLs.
  images: { unoptimized: true },
  // Expose the optional browser-facing settings under the NEXT_PUBLIC_ names
  // the client bundle needs.
  env: {
    NEXT_PUBLIC_API_ORIGIN: BROWSER_API_ORIGIN,
    NEXT_PUBLIC_SHOP_WHATSAPP_NUMBER: process.env.NEXT_PUBLIC_SHOP_WHATSAPP_NUMBER || "",
  },
  // Proxy every /api request to FastAPI. This keeps the Razorpay webhook URL
  // (`/api/razorpay-webhook`) working exactly as it did before and means the
  // browser never needs a CORS preflight.
  //
  // /media/* must be proxied too: uploaded product images are stored on disk
  // and referenced by relative URLs (`/media/product-images/…`, see
  // `image_url_for` in backend/app/config.py). FastAPI serves them locally
  // and nginx serves them in production (deploy/nginx.conf intercepts
  // /media/ before it ever reaches Next.js), but without this rewrite the
  // Next.js dev/prod server 404s every product image and the cards render
  // "No Image".
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${PROXY_TARGET}/api/:path*`,
      },
      {
        source: "/media/:path*",
        destination: `${PROXY_TARGET}/media/:path*`,
      },
    ];
  },
};

export default nextConfig;
