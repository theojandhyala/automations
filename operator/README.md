# J.A.R.V.I.S. local operator — stage 1

This adds a local development loop beside the existing JARVIS dashboard and Cloudflare publishing worker. It does not change production infrastructure, social schedules, posts, or credentials.

## Start

From this repository, with Node 20+, inspect readiness first:

```sh
node operator/cli.mjs doctor
node operator/cli.mjs serve
```

Open `http://127.0.0.1:8788` on this Mac to see the queue and submit an objective. **The unattended worker is not commissioned yet.** `serve --work` attempts queued objectives; it is not an activation gate. Do not start it until the macOS sandbox, Codex execution, real project checks and one supervised objective pass. The operator is designed to create a `jarvis/<objective-id>` Git worktree in a clean, up-to-date mapped repository, use Codex in `workspace-write` with network disabled, run configured checks inside a macOS sandbox, ask Claude Code for an independent no-tools review, and refine up to three cycles. The final branch is left for owner review. It is never merged, pushed, deployed or published by this process.

CLI examples:

```sh
node operator/cli.mjs objective slope26 "Improve turn animation and verify the controls still respond quickly"
node operator/cli.mjs status
node operator/cli.mjs report
node operator/cli.mjs feedback slope26 "Reduce knee hinging; keep turns gentle"
node operator/cli.mjs vision slope26 "My updated design standard..."
node operator/cli.mjs configure reclaim /absolute/path/to/reclaim
node operator/cli.mjs stop
node operator/cli.mjs resume
```

`stop` sets a persistent emergency stop and sends SIGTERM then SIGKILL to an active process group. `resume` is explicit. A 12-turn daily cap, three-cycle cap, two-hour objective deadline, per-command timeout and captured-output cap constrain work. The local UI polls progress every four seconds and shows queue, tests, review findings and a daily report. State and memory live in the ignored `.local/jarvis-operator` folder in the user's automations checkout; set `JARVIS_STATE_DIR` to choose another private location. The runner allowlists subprocess environment variables and checks tracked credential-looking files and protected changes. `doctor` checks CLI subscription sign-in. The CLI shares the observed Claude login from the desktop app, but this runner does not drive the desktop interface.

For repositories with npm build checks, JARVIS installs lockfile-pinned dependencies from the official npm registry in its isolated worktree with `npm ci --ignore-scripts --no-audit --no-fund` before editing. Project build/test scripts run only through a restrictive `sandbox-exec` profile: no network, no home credential access, and writes confined to the worktree and a private scratch folder. A failed sandbox smoke test blocks the objective before any model turn. This profile still needs validation on a normal Mac and is not a substitute for a dedicated VM.

## Current project mappings

`projects.json` records all six businesses and JARVIS. Slope 26, Cast, DeadSet, Reclaim, Life Score and Unrivalled Studio have observed local paths. The active `~/deadset` checkout points to `deadsetfit-7cec12f1`; a separate `DeadSet` repository exists. The observed Cast checkout points to `cast-landing-page-build`; another `Cast-Fishing-App` checkout has a credential in its Git remote URL and is excluded. Life Score and Unrivalled Studio have no verified `origin` in their local checkout. JARVIS itself has no runnable checkout mapping until the current release base is chosen. A run refuses dirty source trees, mismatched remotes, missing upstream, stale branches, and missing test commands. Several current local trees will remain blocked until their own work is safely reconciled.

## Release boundaries and next stage

The existing Cloudflare system remains the source of truth for Cast and DeadSet promotion and final-image review. This operator does not call its API. A later stage can add read-only status through the owner's authenticated API and a guarded request queue, after checking current live release provenance. The system cannot run when this Mac is off or asleep; no launch-at-login daemon has been installed. No claim of a working remote control plane, full provider isolation, or production deployment is made. Model-generated code and repository tests run on the user's machine; a dedicated sandbox VM is needed for a stronger credential and filesystem boundary.

Run `npm --prefix operator test` for the local gate. On the normal Mac, `JARVIS_REAL_SANDBOX_TEST=1 npm --prefix operator test` also exercises the actual profile with a toy Node test, outside-write denial and localhost-bind denial; all 11 tests passed there. The Claude CLI review, read-only Codex invocation and local server smoke are recorded in the audit. Codex write-mode implementation and a complete autonomous run remain unverified.
