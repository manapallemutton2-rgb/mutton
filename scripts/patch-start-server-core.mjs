import { readFileSync, writeFileSync } from "node:fs";

const file = "node_modules/@tanstack/start-server-core/src/createStartHandler.ts";
let src = readFileSync(file, "utf8");

const old = `  const [matchedRoutes, rawParams, foundRoute] =
    router.getMatchedRoutes(pathname)`;

const replacement = `  const __matched = router.getMatchedRoutes(pathname) as any;
  const matchedRoutes = Array.isArray(__matched) ? __matched[0] : __matched.matchedRoutes;
  const rawParams = Array.isArray(__matched) ? __matched[1] : __matched.routeParams;
  const foundRoute = Array.isArray(__matched) ? __matched[2] : __matched.foundRoute;`;

if (src.includes(replacement)) {
  console.log("patch already applied");
  process.exit(0);
}
if (!src.includes(old)) {
  console.error("target not found; skipping patch");
  process.exit(0);
}
src = src.replace(old, replacement);
writeFileSync(file, src);
console.log("patched start-server-core");
