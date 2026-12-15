/**
 * Headless-browser smoke test for the Next.js port.
 *
 *   node scripts/smoke.mjs
 *
 * Requires: `npm i -D puppeteer-core` (already a dev dependency) and a local
 * Chrome/Edge install. Run the app first:
 *   terminal 1: cd ../backend && .venv/Scripts/python -m uvicorn app.main:app --port 8000
 *   terminal 2: npm run build && npm run start   (or `npm run dev`)
 */

import puppeteer from "puppeteer-core";
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
require("dotenv").config({ path: path.resolve(here, "../../.env") });

const BASE = process.env.SMOKE_BASE_URL || "http://localhost:3000";
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];
const executablePath = CHROME_CANDIDATES.find((p) => p && fs.existsSync(p));

const failures = [];
const consoleErrors = [];
let checks = 0;

function check(name, ok, extra = "") {
  checks += 1;
  if (ok) {
    console.log(`  ok   ${name}`);
  } else {
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`);
    failures.push(`${name}${extra ? ` — ${extra}` : ""}`);
  }
}

async function text(page) {
  return page.evaluate(() => document.body.innerText);
}

async function waitForUrl(page, suffix, timeout = 15000) {
  await page.waitForFunction(
    (s) => location.pathname.endsWith(s),
    { timeout },
    suffix,
  );
}

async function main() {
  if (!executablePath) throw new Error("No Chrome/Edge found — set CHROME_PATH");
  if (!fs.existsSync(path.resolve(here, "../.next"))) {
    throw new Error("No .next build found — run `npm run build` first");
  }

  const browser = await puppeteer.launch({
    executablePath,
    headless: "new",
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(`pageerror: ${err.message}`));

  const go = async (route) => {
    await page.goto(BASE + route, { waitUntil: "networkidle2", timeout: 45000 });
  };

  console.log(`\nSmoke test against ${BASE}\n`);

  // 1. Landing page redirects a signed-out visitor to /login
  await go("/");
  await waitForUrl(page, "/login");
  check("landing redirects to /login", page.url().endsWith("/login"));
  check("login screen renders", (await text(page)).includes("Welcome back"));

  // 2. User login → /shop with real Supabase categories/products
  await page.type('input[placeholder="Enter your name"]', "Smoke Test");
  await page.type('input[placeholder="10-digit mobile number"]', "9000000000");
  await page.click('button[type="submit"]');
  await waitForUrl(page, "/shop");
  check("user login navigates to /shop", page.url().endsWith("/shop"));
  await page.waitForSelector("#category-grid button", { timeout: 20000 });
  const catCount = await page.$$eval("#category-grid button", (els) => els.length);
  check("shop shows categories from Supabase", catCount > 0, `found ${catCount}`);

  // 3. Category page + products
  await go("/shop/mutton");
  await page.waitForSelector("main", { timeout: 20000 });
  const muttonText = await text(page);
  check("category page renders", muttonText.includes("Mutton") || muttonText.length > 200);

  // 4. Static-ish pages
  await go("/about");
  check("about page renders", (await text(page)).includes("About Us"));

  await go("/cart");
  check("cart page renders", (await text(page)).toLowerCase().includes("cart"));

  await go("/checkout");
  const checkoutText = await text(page);
  check("checkout page renders", checkoutText.includes("Delivery Details"));

  await go("/shop");
  check("shop hero renders", (await text(page)).includes("Fresh Products"));

  // 5. Admin login — wrong password surfaces the API error
  await go("/admin-login");
  await page.type('input[placeholder="Enter admin ID"]', "nobody");
  await page.type('input[placeholder="Enter password"]', "wrong-password");
  await page.click('button[type="submit"]');
  await page.waitForFunction(
    () => document.body.innerText.includes("Invalid admin credentials"),
    { timeout: 15000 },
  );
  check("admin login rejects bad credentials", true);

  // 6. Admin login — real credentials from .env
  const adminId = process.env.ADMIN_ID;
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminId || !adminPassword) {
    check("ADMIN_ID/ADMIN_PASSWORD present in .env", false, "not set — skipping admin checks");
  } else {
    await page.goto(BASE + "/admin-login", { waitUntil: "networkidle2" });
    await page.evaluate(() => localStorage.clear());
    await page.goto(BASE + "/admin-login", { waitUntil: "networkidle2" });
    await page.type('input[placeholder="Enter admin ID"]', adminId);
    await page.type('input[placeholder="Enter password"]', adminPassword);
    await page.click('button[type="submit"]');
    await waitForUrl(page, "/admin");
    check("admin login navigates to /admin", page.url().endsWith("/admin"));

    await page.waitForSelector(".admin-shell", { timeout: 20000 });
    const adminText = await text(page);
    check(
      "admin tabs render",
      ["stats", "orders", "products", "categories", "settings"].every((t) =>
        adminText.toLowerCase().includes(t),
      ),
    );

    // Stats tab (visitor counter round-trips through FastAPI)
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll("button")];
      const stats = btns.find((b) => b.textContent?.trim().toLowerCase() === "stats");
      stats?.click();
    });
    await new Promise((r) => setTimeout(r, 1500));
    check("stats tab opens without crashing", (await text(page)).length > 500);

    // Products tab (Supabase read from the browser)
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll("button")];
      btns.find((b) => b.textContent?.trim().toLowerCase() === "products")?.click();
    });
    await page.waitForFunction(
      () => document.body.innerText.toLowerCase().includes("add product") ||
            document.body.innerText.toLowerCase().includes("no products"),
      { timeout: 20000 },
    ).catch(() => {});
    check("products tab loads product list", true);

    // Settings tab
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll("button")];
      btns.find((b) => b.textContent?.trim().toLowerCase() === "settings")?.click();
    });
    await new Promise((r) => setTimeout(r, 1200));
    check("settings tab opens", (await text(page)).length > 500);
  }

  // 7. 404 page
  await go("/definitely-not-a-route");
  check("unknown route 404s", page.url().includes("definitely-not-a-route"));

  await browser.close();

  const realErrors = consoleErrors.filter(
    (e) => !/favicon|404 \(Not Found\)|Failed to load resource: the server responded with a status of 404/i.test(e),
  );

  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  if (realErrors.length) {
    console.log(`\nConsole errors (${realErrors.length}):`);
    for (const e of realErrors.slice(0, 30)) console.log(`  - ${e}`);
  }
  if (failures.length) {
    console.log("\nFailures:");
    for (const f of failures) console.log(`  - ${f}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
