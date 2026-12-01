import { appendFileSync } from "node:fs";
const code = '\n' +
'export const recordSiteVisitor = createServerFn({ method: "POST" })\n' +
'  .validator((data: unknown) => {\n' +
'    const d = data as { visitorId: string };\n' +
'    if (typeof d?.visitorId !== "string" || !d.visitorId) throw new Error("Invalid visitor");\n' +
'    return { visitorId: d.visitorId };\n' +
'  })\n' +
'  .handler(async ({ data }) => {\n' +
'    const admin = await getAdminClient();\n' +
'    await admin.from("site_visitors").upsert(\n' +
'      { visitor_id: data.visitorId, last_seen: new Date().toISOString() },\n' +
'      { onConflict: "visitor_id" },\n' +
'    );\n' +
'    return { ok: true };\n' +
'  });\n' +
'\n' +
'export const getSiteVisitorCount = createServerFn({ method: "GET" }).handler(async () => {\n' +
'  const admin = await getAdminClient();\n' +
'  const { count, error } = await admin\n' +
'    .from("site_visitors")\n' +
'    .select("*", { count: "exact", head: true });\n' +
'  if (error) return { count: 0 };\n' +
'  return { count: count || 0 };\n' +
'});\n';
appendFileSync("src/lib/admin-operations.server.ts", code);
console.log("done");
