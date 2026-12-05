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

- Ten default Node tests pass. Claude Code's local execution environment ran the opt-in real macOS sandbox test as well: 11/11 passed on a temporary fixture, including a Node test, denied outside write and denied localhost bind. A first run failed because `/var` and `/private/var` differed; resolving the worktree and scratch paths fixed it. These tests do not prove a complete business objective or a real product build.
- `codex login status` reports ChatGPT sign-in. The managed execution environment could not initialize a smoke test, but Claude Code's normal local environment ran `codex exec` successfully with the runner's shared flags in `read-only` mode and a harmless response. The actual `workspace-write` mode, disabled network setting, `-o` output file, and implementation on a real project remain unverified.
- The authenticated Claude Code desktop app was used for two independent read-only code reviews. A follow-up from its local execution environment verified `claude auth status` as a first-party Claude subscription login and ran the runner's exact no-tools JSON review command through `parseReview` successfully. This runner calls the `claude` CLI, which shares that login; it does not programmatically drive the Desktop interface. No API key was used or requested.
- The local HTTP server could not bind in the managed execution sandbox (`EPERM`), but Claude's local environment bound it on `127.0.0.1` and verified GET 200 plus Host and cross-origin POST rejection. The control UI has not been visually tested in a browser.
- Claude's second review found the first sandbox profile failed even `/usr/bin/true`. The revised profile allows the root directory and file metadata, and the actual-profile toy test passes. Real project builds and macOS privacy prompts remain unverified. Metadata access can reveal filenames elsewhere on the Mac; this is not a hardened VM.
- Subsequent changes block edits to Claude/MCP settings, fail on oversized diffs rather than silently truncate reviewer material, prepare dependencies for `node --test`, and allowlist subprocess environment variables. Locked installs still use `--ignore-scripts`; projects that need a package install script may need a separately reviewed setup path.
- A separate GitHub branch and draft PR were created. No live Claude/Codex objective loop, Cloudflare API call, public post, production deployment, new credential, or additional spending has occurred.

## Next stage

Use the official Claude Code Desktop scheduled-task feature if Desktop sessions are required: it supports local recurring tasks with worktrees while the app is open and Mac awake. This runner uses the CLI from a local process; the Desktop app does not drive the queue. Validate the profile on a real project build, Codex's actual write-mode flags, and one supervised end-to-end objective before enabling `serve --work`. Resolve source branches without discarding uncommitted work. Then connect read-only Cloudflare status through the existing authenticated owner API. A cloud task can run while the Mac is off, but its fresh clone cannot access local files without a separately authorized environment. The credential in the excluded Cast checkout must be revoked by the owner.

## Subsequent staging work

The operator now refuses `serve --work` until `commission <id>` records a successful supervised objective with real Codex and Claude turns and passing checks. Changing the operator's control code invalidates that gate. It saves a private daily Markdown report and carries the owner's earlier brand and product feedback in starter memory. The Git origin guard now requires the exact mapped repository on `github.com`, without embedded credentials. The default suite passes 11 tests; the macOS sandbox integration test remains opt-in and was last verified on a temporary fixture in the earlier Mac environment.

This later cloud workspace has no Claude CLI or access to the user's Mac repositories. A Codex write-mode smoke was attempted only in an isolated disposable fixture; its nested Linux sandbox was refused by the host before any edit. No supervised business objective, real product build or live Cloudflare read-only connection was completed here. The draft remains uncommissioned.
