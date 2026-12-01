import { readFileSync, appendFileSync } from "node:fs";
const code = `
export const recordSiteVisit = createServerFn({ method: "POST" })
  .handler(async () => {
    const admin = await getAdminClient();
    const { data } = await admin.from("settings").select("value").eq("key", "site_visits").maybeSingle();
    const current = data?.value ? Number(data.value) : 0;
    const next = current + 1;
    await admin.from("settings").upsert({ key: "site_visits", value: String(next) }, { onConflict: "key" });
    return { count: next };
  });
`;
appendFileSync("src/lib/admin-operations.server.ts", code);
console.log("done");
