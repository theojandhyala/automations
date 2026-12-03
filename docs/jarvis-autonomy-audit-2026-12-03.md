# JARVIS autonomous operator audit — 3 December 2026

## Existing system located

JARVIS is in `theojandhyala/automations`, with a local checkout at `/Users/theojandhyala/Documents/ChatGPT/automations`. It is a React dashboard (`web/`), Cloudflare Worker API and scheduled dispatcher (`worker/`), Supabase data and auth (`supabase/`), and the Cast/DeadSet creative pipeline. The dashboard has a mission queue, agent status, reports, and a `/api/kill` control. Existing publishing uses separate owner approval, product truth, exact final-image review and provider reconciliation paths. The public posting workflow is already operational code and must not be replaced by the new development loop.

The checked-out `codex/deadset-hq-publish` branch at `b5a31eb` has numerous modified and untracked files. The separate `hq-live-connectors` worktree is on `codex/four-account-cloud-setup` (`6994604`) with extensive uncommitted work. The `codex/app-hq-workspaces` worktree is at `e81f66d` with local commits ahead of its remote and additional untracked build output. The task branch was based on this last commit because it contains the app HQ workspace while remaining isolated from those working trees. The live release's exact current deployed SHA was not verified in this audit. Do not deploy this branch or combine it wholesale with the release assets. The source checkout's `AGENTS.md` release instructions and independent `creative-visual-review.ts` remain untouched.

| Business | GitHub repository found | Local source | Audit outcome |
| --- | --- | --- | --- |
| Slope 26 | `theojandhyala/Slope-26` | `Documents/ChatGPT/afterline/Slope-26` | Local `main` was 146 commits behind cached `origin/main` and had modifications; autonomous runs block until safely updated. |
| DeadSet | `theojandhyala/DeadSet` | None verified | GitHub source identified; configure a clean local checkout and a test command. |
| Cast | `theojandhyala/cast-landing-page-build` for the observed checkout; separate `Cast-Fishing-App` repository exists | `Documents/Cast Fishing App` | Local checkout had uncommitted changes; its actual `origin` is `cast-landing-page-build`, so the registry uses that mapping. Decide which source is authoritative before an objective. |
| Reclaim | `theojandhyala/reclaim` | None verified | Configure a clean local checkout and a test command. |
| Life Score | `theojandhyala/lifescore` | None verified | Repository found through installed GitHub search; configure a clean local checkout and a test command. |
| Unrivalled Studio | `theojandhyala/unrivalled-studio-site` | `Documents/ChatGPT/biz/unrivalled-studio-site` | Local source has modifications and no `origin` remote or tracked upstream; blocked until its Git relationship is verified. |

The earlier command centre has only three mapped posting channels in one inspected UI branch; the operator registry covers the six requested businesses without pretending that Cloudflare promotion is configured for all six.

## Stage 1 implementation

Added `operator/` on `codex/jarvis-autonomy` as a local companion. It has a per-business objective queue, loopback control screen, persistent vision and feedback, bounded Codex edits, separate Claude Code no-tools review, configured checks, exact branch/worktree records, a daily report, and emergency stop. Git worktrees preserve existing changes. A run verifies provider subscription sign-in, project remote and upstream freshness, and a test command before work begins. It strips API tokens from subprocess environments, disables Codex network access, and has no deploy, posting, merge, push or payment path. The existing Cloudflare Worker and database are unchanged.

Current caps: three refinement cycles, twelve model turns per Europe/London day, 120 minutes per objective, 35 minutes per provider command, 100 KB command output. These are local process limits, not a promise of provider billing controls or a hardened VM. The Mac must remain on with the operator process running. The Cloudflare connection is a release boundary in this stage; no live Cloudflare status API or write integration has been commissioned.

## Verification and blockers

- Five Node tests pass for project mapping and memory, successful and failing review cycles, emergency stop, daily report, and cross-origin control rejection.
- `codex login status` reports ChatGPT sign-in. A read-only `codex exec` smoke test could not initialize because this managed execution environment cannot write the user's Codex state database or open its in-process app-server. Actual Codex execution is unverified here.
- `claude auth status` reports `loggedIn: false`. Claude review cannot execute until the owner signs in with the Claude subscription. No API key was used or requested.
- The local HTTP server could not be bound in this managed execution sandbox (`EPERM`); the request handler was unit tested without a socket. Browser access on the user's normal Mac remains unverified.
- No live Claude/Codex loop, GitHub push, Cloudflare API call, public post, production deployment, new credential, or additional spending has occurred.

## Next stage

Sign in to Claude Code, validate both CLIs in a normal local terminal, and test one small non-public objective in an up-to-date, clean repository. Resolve source mappings and test commands for each business. After an isolated run produces a reviewed branch and report, connect read-only Cloudflare status through the existing authenticated owner API and add explicit approval requests for any future public action. A remote, always-on service or dedicated sandbox is separate work; subscription CLI sessions on a sleeping Mac cannot do it.
