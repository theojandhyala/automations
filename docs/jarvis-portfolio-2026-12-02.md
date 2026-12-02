# Jarvis portfolio — 2 December 2026

Owner requested a complete Jarvis dashboard redesign, all Codex app projects, private user directories, embedded analytics and ongoing refresh.

## Delivered surface

The root dashboard is a responsive portfolio with searchable business navigation, app-specific source status, summary metrics, searchable/paged account directories and embedded existing analytics. Existing automation UI is at `/operations`; creative controls and release gates are unchanged. Direct links use `/?app=slope26` and `/?app=unrivalled`.

The catalog includes Deadset, Cast, Slope26, Unrivalled Studio, LifeScore, Reclaim, MySeason, Genius Study, Padel game, Kifaru and Jandhyala Spirulina, discovered from Codex projects. Infrastructure/design aggregator projects are excluded. Discovery does not establish public launch or running production. The connected Supabase account reported the legacy MySeason, Genius Study and Reclaim account projects INACTIVE on this date; Jarvis does not automatically resume them or claim they have no users.

Deadset/Cast summary snapshots retain the existing scheduled five-minute product collection. Their account directories read allowlisted profile identity fields on demand. Slope26 and Unrivalled use read-only SQL over verified production D1 databases. Studio clients are CRM records, not anonymous visitors; Slope saved bests are not total plays. Account directory searches return 50 rows per page. All endpoints require the existing owner check and return private/no-store responses. Credentials, workout details, recovery data, password material, save payloads and private notes are excluded.

Dashboard requests refresh every 30 seconds while visible. Focus resumes summary refresh. Provider snapshots retain their own timestamps and collection schedules; this is not a claim of streaming data or 30-second upstream collection. Unknown data remains unknown; failed sources are isolated.

## Release provenance

Checkout branch starts from `b3d5703`, the release lineage that includes Slope's private feed and current HQ work. The production Worker at version `67601456-fbfc-4493-af9e-170de726c443` includes later additive Instagram/social patches. Deploying checkout source wholesale would regress those changes.

`worker/release-base/67601456.js` retains that exact deployed code, SHA256 pinned beside it. `scripts/build-portfolio-release.mjs` compiles only the new reporting module, inserts its routes immediately after the existing owner check, and preserves all remaining production code verbatim. The generated `worker/.portfolio-release/index.mjs` is the release entry. This is deliberate transitional release preservation; do not replace it with a raw source deploy before integrating the production social patches.

Both HQ KV namespaces, existing operations D1, media R2, AI/browser/service bindings and existing secrets are preserved. Three D1 read sources are added. MySeason exposes school/organisation directory counts only, not player accounts. The standalone cast-app D1 had no matching active Worker binding in the account inventory and was not silently substituted for the verified Cast product source. Studio adds a separate enquiries directory with contact identity, company, status and reference; brief answers and notes remain excluded. No source databases are mutated or migrated. Normal Jarvis is built with `VITE_DEADSET_HQ=false VITE_CLOUDFLARE_AUTH=true`; merge its output into `.jarvis-release` while retaining verification files. Release command uses generated `wrangler.portfolio-release.jsonc`, `--no-bundle --keep-vars`.

## Verification

- Production web build passed. Existing bundle-size warning remains.
- Focused API, product, portfolio and cloud-studio tests passed; private route tests cover absent and non-owner sessions, query parameter binding and failed-source isolation.
- Worker TypeScript checked; corrected a pre-existing excess-property test fixture by preserving the fixture in a named variable.
- Nine Slope production SELECT queries succeeded, with zero rows written. Production Studio tables/columns verified through read-only schema inspection.
- Final deployed browser checks and release ID are recorded in the chat and follow-up below.

Initial deployment: `17e29b40-b706-4d31-8dd2-903b3c4d6e1e`. The owner-signed-in browser was available for the before view, then the Mac locked before the after check. Final visual/phone QA is blocked pending unlock; do not claim it passed. Unauthenticated Python HTTP requests receive Cloudflare 403 responses, so they do not establish signed-in source correctness.

Final source release: `3af2034d-d6f3-4079-8dd5-6391b6044679`; compiled Worker syntax, Worker TypeScript, web build and focused tests passed. Both production directory sources and MySeason counts were read without writes. Source-preservation builder retains the pinned production runtime.

## Reactor command deck and branded app pages

The owner asked for the look of J.A.R.V.I.S. from Iron Man, individual app themes and more account information. The main dashboard uses the existing J.A.R.V.I.S. emblem and a new reactor illustration. Ring segments represent live connection states. App pages use existing first-party marks and artwork, with themes for all 11 entries.

The directory shows the fields available from each connected source. Slope26 includes saved bests, top score, rating, ranked wins and the last retained heartbeat. Deadset includes level and grit points. Cast includes experience, onboarding status and the profile's Pro flag. Studio includes client enquiry counts, enquiry status and update dates. Daily charts use UTC and include the current partial day.

The built-in ImageGen prompt for [the reactor artwork](/private/tmp/jarvis-portfolio-ui/web/public/brand/portfolio/arc-reactor.webp) was:

> Product artwork for an original Iron Man JARVIS-inspired private dashboard. Photoreal cinematic macro of a single front-facing circular arc reactor device, centered precisely in a square. A thin cyan emissive ring, a small cyan triangular core, machined blue-black metal, brushed copper windings and radial heat sinks, isolated in near-black studio shadows, with generous black clearance on every side. Perfectly orthographic face-on view, clearly concentric and symmetrical, so a real HTML telemetry ring can be composited over it. Restrained electric ice-blue with subtle burnt copper and red metallic reflections. It feels like a tangible practical sci-fi movie prop photographed in a dark engineering lab. No text, no logos, no letters, no graphic UI overlays, no people, no armor suit, no scenery, no floating symbols. Tightly controlled bloom; mechanical details remain legible.
