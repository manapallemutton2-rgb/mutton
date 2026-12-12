import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

/**
 * Constant-time string compare, written without `node:crypto`.
 *
 * This module is imported by the browser (admin-login route imports
 * validateAdminLogin), and Vite replaces node builtins with a proxy that THROWS
 * the moment a property is touched — so nothing from `crypto` may be imported
 * statically here.
 */
function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Admin session tokens.
 *
 * The browser used to be trusted purely because localStorage said role=admin,
 * which anyone could set from devtools. Now the login server function mints an
 * HMAC-signed token (12h expiry) that every admin server function verifies on
 * the server. Forging it requires ADMIN_PASSWORD.
 */
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

function sessionSecret(): string {
  const secret = process.env.ADMIN_SESSION_SECRET || process.env.ADMIN_PASSWORD;
  if (!secret) throw new Error("ADMIN_PASSWORD must be set to sign admin sessions");
  return secret;
}

// Dynamic import: only ever resolved on the server.
async function sign(payload: string): Promise<string> {
  const { createHmac } = await import("crypto");
  return createHmac("sha256", sessionSecret())
    .update(`manapalle-admin:${payload}`)
    .digest("hex");
}

export async function issueAdminToken(now = Date.now()): Promise<string> {
  const exp = String(now + TOKEN_TTL_MS);
  return `${exp}.${await sign(exp)}`;
}

export async function verifyAdminToken(token: string | null | undefined): Promise<boolean> {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  if (!/^\d{10,}$/.test(expStr)) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Date.now()) return false;
  return safeCompare(sig, await sign(expStr));
}

/** Thrown when a request reaches an admin server function without a valid token. */
function unauthorized(): never {
  const error = new Error("Unauthorized: please log in again") as Error & { statusCode: number };
  error.statusCode = 401;
  throw error;
}

/**
 * Guard for every admin server function. Reads the `x-admin-token` header that
 * `attachAdminToken` (registered globally in src/start.ts) adds from localStorage.
 */
export const requireAdmin = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const request = getRequest();
  const token = request?.headers.get("x-admin-token");
  if (!(await verifyAdminToken(token))) unauthorized();
  return next({ context: {} });
});

export const validateAdminLogin = createServerFn({ method: "POST" })
  .validator((data: unknown) => {
    if (typeof data !== "object" || !data) throw new Error("Invalid request");
    const d = data as Record<string, unknown>;
    if (typeof d.adminId !== "string" || typeof d.password !== "string") {
      throw new Error("Invalid credentials format");
    }
    return { adminId: d.adminId, password: d.password };
  })
  .handler(async ({ data }) => {
    const adminId = process.env.ADMIN_ID;
    const adminPassword = process.env.ADMIN_PASSWORD;

    if (!adminId || !adminPassword) {
      console.error("ADMIN_ID and ADMIN_PASSWORD environment variables must be set");
      return { valid: false, error: "Server configuration error" };
    }

    const valid = safeCompare(data.adminId, adminId) && safeCompare(data.password, adminPassword);
    if (!valid) {
      return { valid: false, error: "Invalid admin credentials" };
    }
    return {
      valid: true,
      token: await issueAdminToken(),
      error: undefined,
    };
  });

export const checkAdminSession = createServerFn({ method: "GET" }).handler(async () => {
  return {
    configured: !!process.env.ADMIN_PASSWORD,
  };
});
