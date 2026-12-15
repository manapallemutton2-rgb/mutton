import type { MetadataRoute } from "next";

// Dynamic sitemap: static pages plus one entry per live category, fetched
// from the API on the server (revalidated hourly so new categories appear
// without a redeploy). A failed fetch degrades to the static pages only —
// the sitemap must never break the build or the route.
const BASE = "https://manapalleproducts.com";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const entries: MetadataRoute.Sitemap = [
    { url: BASE, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${BASE}/shop`, lastModified: now, changeFrequency: "daily", priority: 0.9 },
    { url: `${BASE}/about`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
  ];

  try {
    const res = await fetch("http://127.0.0.1:8000/api/categories", {
      next: { revalidate: 3600 },
    });
    if (res.ok) {
      const categories = (await res.json()) as { slug?: string }[];
      for (const category of categories) {
        const slug = String(category?.slug || "").toLowerCase();
        if (slug) {
          entries.push({
            url: `${BASE}/shop/${slug}`,
            lastModified: now,
            changeFrequency: "daily",
            priority: 0.8,
          });
        }
      }
    }
  } catch {
    // API unreachable (local dev without backend) — static entries only.
  }

  return entries;
}
