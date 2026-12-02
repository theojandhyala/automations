import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
const root = new URL("../", import.meta.url);
const require = createRequire(new URL("worker/package.json", root));
const { buildSync } = require("esbuild");
const base = readFileSync(
  new URL("worker/release-base/67601456.js", root),
  "utf8",
);
const expected = readFileSync(
  new URL("worker/release-base/67601456.sha256", root),
  "utf8",
).trim();
if (createHash("sha256").update(base).digest("hex") !== expected)
  throw Error("Production base hash changed");
const anchor = '  if (!owner) return json({ error: "unauthorized" }, 401);';
if (base.split(anchor).length !== 2) throw Error("Owner boundary is ambiguous");
const module = buildSync({
  entryPoints: [new URL("worker/src/lib/portfolio-release.ts", root).pathname],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "PortfolioRelease",
  platform: "browser",
  target: "es2022",
}).outputFiles[0].text;
const routes = `
  if (req.method === 'GET' && (path === '/portfolio' || path === '/slope26/analytics' || /^\\/portfolio\\/[a-z0-9-]+\\/people$/.test(path))) {
    let payload;
    if(path === '/portfolio') payload=await PortfolioRelease.portfolioSummary(env);
    else if(path === '/slope26/analytics') payload=await PortfolioRelease.slopeReport(env);
    else {
      const id=path.split('/')[2];
      if(!PortfolioRelease.portfolioApps.some(a=>a.id===id))return json({error:'Unknown app'},404);
      try {payload=await PortfolioRelease.portfolioPeople(env,id,url);}
      catch {return new Response(JSON.stringify({error:'Account directory could not refresh. Check source access and retry.'}),{status:502,headers:{'Content-Type':'application/json','Cache-Control':'private, no-store'}});}
    }
    return new Response(JSON.stringify(payload),{headers:{'Content-Type':'application/json','Cache-Control':'private, no-store'}});
  }
`;
mkdirSync(new URL("worker/.portfolio-release/", root), { recursive: true });
writeFileSync(
  new URL("worker/.portfolio-release/index.mjs", root),
  module + "\n" + base.replace(anchor, anchor + routes),
);
const config = readFileSync(
  new URL("worker/wrangler.jsonc", root),
  "utf8",
).replace('"main": "src/index.ts"', '"main": ".portfolio-release/index.mjs"');
writeFileSync(new URL("worker/wrangler.portfolio-release.jsonc", root), config);
console.log(
  "Built additive release over pinned production 67601456; preserved Instagram, social jobs, media and existing routes.",
);
