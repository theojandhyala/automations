# J.A.R.V.I.S. local operator — stage 1

This adds a local development loop beside the existing JARVIS dashboard and Cloudflare publishing worker. It does not change production infrastructure, social schedules, posts, or credentials.

## Start

From this repository, with Node 20+, inspect readiness first:

```sh
node operator/cli.mjs doctor
node operator/cli.mjs serve
```

Open `http://127.0.0.1:8788` on this Mac to see the queue and submit an objective. `serve --work` refuses to start until a supervised objective passes and is commissioned. The operator creates a `jarvis/<objective-id>` Git worktree in a clean, up-to-date mapped repository, uses Codex in `workspace-write` with network disabled, runs configured checks inside a macOS sandbox, asks Claude Code for an independent no-tools review, and refines up to three cycles. The final branch is left for owner review. It is never merged, pushed, deployed or published by this process.

Automatic pickup now has an explicit gate. A supervised `run <id>` must finish with real Codex and Claude turns, passing checks and an owner-reviewable worktree. Inspect that result, then run `commission <id>`; only then will `serve --work` start. A change to the operator's control code invalidates the commission record. The queue can still be viewed without commissioning.

CLI examples:

```sh
node operator/cli.mjs objective slope26 "Improve turn animation and verify the controls still respond quickly"
node operator/cli.mjs run <objective-id> # supervised first run after doctor passes
node operator/cli.mjs status
node operator/cli.mjs report
node operator/cli.mjs commission <successful-objective-id>
node operator/cli.mjs feedback slope26 "Reduce knee hinging; keep turns gentle"
node operator/cli.mjs vision slope26 "My updated design standard..."
node operator/cli.mjs configure reclaim /absolute/path/to/reclaim
node operator/cli.mjs stop
node operator/cli.mjs resume
```

`stop` sets a persistent emergency stop and sends SIGTERM then SIGKILL to an active process group. `resume` is explicit. A 12-turn daily cap, three-cycle cap, two-hour objective deadline, per-command timeout and captured-output cap constrain work. The local UI polls progress every four seconds and shows queue, tests, review findings and a daily report. State and memory live in the ignored `.local/jarvis-operator` folder in the user's automations checkout; set `JARVIS_STATE_DIR` to choose another private location. The runner allowlists subprocess environment variables and checks tracked credential-looking files and protected changes. `doctor` checks CLI subscription sign-in. The CLI shares the observed Claude login from the desktop app, but this runner does not drive the desktop interface.

Each terminal objective writes a private Markdown report to `STATE_DIR/reports/YYYY-MM-DD.md`. `report` refreshes that file and prints the same day's structured status. The starter memory in `vision/` records the owner's known direction and prior feedback; `feedback` appends new dated notes without replacing it. The existing Cloudflare system is still separate, and its live status has not been wired into this screen.

For repositories with npm build checks, JARVIS installs lockfile-pinned dependencies from the official npm registry in its isolated worktree with `npm ci --ignore-scripts --no-audit --no-fund` before editing. Project build/test scripts run only through a restrictive `sandbox-exec` profile: no network, no home credential access, and writes confined to the worktree and a private scratch folder. A failed sandbox smoke test blocks the objective before any model turn. The profile passed a real Mac toy test and a full supervised objective; it is not a substitute for a dedicated VM.

## Current project mappings

`projects.json` records all six businesses and JARVIS. Slope 26, Cast, DeadSet, Reclaim, Life Score and Unrivalled Studio have observed local paths. The active `~/deadset` checkout points to `deadsetfit-7cec12f1`; a separate `DeadSet` repository exists. The observed Cast checkout points to `cast-landing-page-build`; another `Cast-Fishing-App` checkout has a credential in its Git remote URL and is excluded. Life Score and Unrivalled Studio have no verified `origin` in their local checkout. JARVIS is mapped locally to a clean clone in the ignored operator state directory. A run refuses dirty source trees, mismatched remotes, missing upstream, stale branches, and missing test commands. Several current local trees remain blocked until their own work is safely reconciled.

## Release boundaries and next stage

The existing Cloudflare system remains the source of truth for Cast and DeadSet promotion and final-image review. This operator does not call its API. A later stage can add read-only status through the owner's authenticated API and a guarded request queue, after checking current live release provenance. The system cannot run when this Mac is off or asleep; no launch-at-login daemon has been installed. No claim of a working remote control plane, full provider isolation, or production deployment is made. Model-generated code and repository tests run on the user's machine; a dedicated sandbox VM is needed for a stronger credential and filesystem boundary.

The origin check accepts only credential-free `github.com` HTTPS or SSH URLs for the exact mapped repository. A token embedded in a Git remote must be revoked and removed before that checkout can be used.

## Start at Mac login

After a supervised objective is commissioned, stop any manually started server and run `node operator/mac-login-agent.mjs --print` to inspect the login configuration. Run `node operator/mac-login-agent.mjs` in a normal Terminal session to install and start it. The installer refuses to replace another login configuration or start while port 8788 is in use. This only runs while this Mac is awake and the user is signed in. Logs remain in the private state folder; the worker still checks the emergency stop, commission fingerprint, source cleanliness, subscriptions, and test sandbox before each queued objective.

Run `npm --prefix operator test` for the local gate. On the normal Mac, `JARVIS_REAL_SANDBOX_TEST=1 npm --prefix operator test` also exercises the actual profile with a toy Node test, outside-write denial and localhost-bind denial; all 14 tests passed after the feedback-form change. A supervised Codex implementation then passed the operator tests, Worker typecheck, web build and Claude Code review in two cycles on 3 December 2026. That result is in a separate draft review branch. The full business-project mappings and live Cloudflare status are still unverified.
