# JARVIS autonomous operator audit — 3 December 2026

## Existing system located

JARVIS is in `theojandhyala/automations`, with a local checkout at `/Users/theojandhyala/Documents/ChatGPT/automations`. It is a React dashboard (`web/`), Cloudflare Worker API and scheduled dispatcher (`worker/`), Supabase data and auth (`supabase/`), and the Cast/DeadSet creative pipeline. The dashboard has a mission queue, agent status, reports, and a `/api/kill` control. Existing publishing uses separate owner approval, product truth, exact final-image review and provider reconciliation paths. The public posting workflow is already operational code and must not be replaced by the new development loop.

The checked-out `codex/deadset-hq-publish` branch at `b5a31eb` has numerous modified and untracked files. The separate `hq-live-connectors` worktree is on `codex/four-account-cloud-setup` (`6994604`) with extensive uncommitted work. The `codex/app-hq-workspaces` worktree is at `e81f66d` with local commits ahead of its remote and additional untracked build output. The task branch was based on this last commit because it contains the app HQ workspace while remaining isolated from those working trees. The live release's exact current deployed SHA was not verified in this audit. Do not deploy this branch or combine it wholesale with the release assets. The source checkout's `AGENTS.md` release instructions and independent `creative-visual-review.ts` remain untouched.

| Business | GitHub repository found | Local source | Audit outcome |
| --- | --- | --- | --- |
| Slope 26 | `theojandhyala/Slope-26` | `Documents/ChatGPT/afterline/Slope-26` | Local `main` was 146 commits behind cached `origin/main` and had modifications; autonomous runs block until safely updated. |
| DeadSet | Active local `origin`: `theojandhyala/deadsetfit-7cec12f1`; separate `DeadSet` repository exists | `~/deadset` | Dirty `perfection-pass` branch includes a modified tracked `.env`; blocked. |
| Cast | `theojandhyala/cast-landing-page-build` for the observed checkout; separate `Cast-Fishing-App` repository exists | `Documents/Cast Fishing App` | Local checkout had uncommitted changes; its actual `origin` is `cast-landing-page-build`. Another `~/Cast-Fishing-App` checkout has a credential embedded in its origin URL; it is excluded. |
| Reclaim | `theojandhyala/reclaim` | `~/Desktop/addiction app` | Dirty `perfection-pass` branch; blocked until safely reconciled. |
| Life Score | `theojandhyala/lifescore` | `~/LifeScore` | Local branch has no `origin` remote or test plan; blocked. |
| Unrivalled Studio | `theojandhyala/unrivalled-studio-site` | `Documents/ChatGPT/biz/unrivalled-studio-site` | Local source has modifications and no `origin` remote or tracked upstream; blocked until its Git relationship is verified. |

The earlier command centre has only three mapped posting channels in one inspected UI branch; the operator registry covers the six requested businesses without pretending that Cloudflare promotion is configured for all six.

## Stage 1 implementation

Added `operator/` on `codex/jarvis-autonomy` as a local companion. It has a per-business objective queue, loopback control screen, persistent vision and feedback, bounded Codex edits, separate Claude Code review, configured checks, branch/worktree records, a daily report, and emergency stop. A run verifies provider subscription sign-in, clean source, remote and upstream freshness, test command and macOS test sandbox before a model turn. The reviewer uses restricted safe mode, no project settings or MCP servers, and no tools. Test scripts use a restrictive local sandbox; dependency installation ignores package scripts. The existing Cloudflare Worker and database are unchanged. These controls still require a real end-to-end smoke test and do not establish a hardened VM boundary.

Current caps: three refinement cycles, twelve model turns per Europe/London day, 120 minutes per objective, 35 minutes per provider command, 100 KB command output. These are local process limits, not a promise of provider billing controls or a hardened VM. The Mac must remain on with the operator process running. The Cloudflare connection is a release boundary in this stage; no live Cloudflare status API or write integration has been commissioned.

## Verification and blockers

- Eight Node tests pass for project mapping and memory, successful and failing review cycles, queued and active emergency stop, fail-closed sandbox setup, interrupted-run recovery, daily report, and cross-origin control rejection. Provider and actual OS sandbox behavior are not covered by these mocks.
- `codex login status` reports ChatGPT sign-in. A read-only `codex exec` smoke test could not initialize because this managed execution environment cannot write the user's Codex state database or open its in-process app-server. Actual Codex execution is unverified here.
- `claude auth status` reports `loggedIn: false`. The owner has an authenticated Claude Code Desktop app, but that session does not sign in the terminal CLI. The app was used for a real independent read-only code review. No API key was used or requested.
- The local HTTP server could not be bound in this managed execution sandbox (`EPERM`); the request handler was unit tested without a socket. Browser access on the user's normal Mac remains unverified.
- Claude's independent review identified unsandboxed project scripts, reviewer config loading, process-kill limitations, missing dependency setup and incorrect source mappings in the first draft. The branch was revised to block on a test sandbox, restrict the reviewer, escalate process termination and correct the mapping. A follow-up review and normal Mac sandbox smoke are still needed.
- A separate GitHub branch and draft PR were created. No live Claude/Codex objective loop, Cloudflare API call, public post, production deployment, new credential, or additional spending has occurred.

## Next stage

Use the official Claude Code Desktop scheduled-task feature if Desktop sessions are required: it supports local recurring tasks with worktrees while the app is open and Mac awake. The current runner uses a separate terminal CLI sign-in, so do not claim a Desktop task drives this queue yet. Validate the macOS sandbox and CLI integration, or implement and test a Desktop task bridge, before enabling `serve --work`. Resolve source branches without discarding uncommitted work. After a complete non-public objective produces a reviewed branch and report, connect read-only Cloudflare status through the existing authenticated owner API. A cloud task can run while the Mac is off, but its fresh clone cannot access local files without a separately authorized environment. The credential in the excluded Cast checkout must be revoked by the owner.
