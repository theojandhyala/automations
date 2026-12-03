# J.A.R.V.I.S. local operator — stage 1

This adds a local development loop beside the existing JARVIS dashboard and Cloudflare publishing worker. It does not change production infrastructure, social schedules, posts, or credentials.

## Start

From this repository, with Node 20+, Claude Code and Codex installed and signed in:

```sh
node operator/cli.mjs doctor
node operator/cli.mjs serve --work
```

Open `http://127.0.0.1:8788` on this Mac. Submit one objective and leave the process running while you are at school. The operator creates a `jarvis/<objective-id>` Git worktree in the mapped repository, uses Codex in `workspace-write` with network disabled, runs configured checks, asks Claude Code for an independent no-tools review, and refines up to three cycles. The final branch is left for owner review. It is never merged, pushed, deployed or published by this process.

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

`stop` sets a persistent emergency stop and terminates an active model process. `resume` is explicit. A 12-turn daily cap, three-cycle cap, two-hour objective deadline, per-command timeout and output cap constrain work. The local UI polls progress every four seconds and shows queue, tests, review findings and a daily report. State and memory live in the ignored `.local/jarvis-operator` folder in the user's automations checkout; set `JARVIS_STATE_DIR` to choose another private location. The runner strips API keys and provider tokens from subprocess environments. It checks tracked credential-looking files and protected changes. CLI subscription sign-in is verified by `doctor`; no API key is needed. Do not set an Anthropic API key if intending to use the Claude subscription.

For repositories with npm build checks, JARVIS installs lockfile-pinned dependencies in its isolated worktree with `npm ci --ignore-scripts --no-audit --no-fund` before editing. This uses the package registry and may fail offline. Package scripts for the configured test/build still run and are not a hardened security boundary.

## Current project mappings

`projects.json` records all six businesses and JARVIS. Slope 26, Cast and Unrivalled Studio have observed local Git paths. The Cast checkout points to `cast-landing-page-build`; a separate `Cast-Fishing-App` repository also exists on GitHub. DeadSet, Reclaim and Life Score have GitHub repositories but no verified local checkout in the searched development folders, so use `configure` after cloning them and `configure-test <project> npm:build|npm:test|node:test` after inspecting their scripts. A run checks the origin remote, fetches the latest tracked branch, blocks stale local branches, and refuses projects without a test command. The `doctor` command checks actual paths before a run. The current Slope 26 checkout is behind its tracked branch and will be blocked until updated safely.

## Release boundaries and next stage

The existing Cloudflare system remains the source of truth for Cast and DeadSet promotion and final-image review. This operator does not call its API. A later stage can add read-only status through the owner's authenticated API and a guarded request queue, after checking current live release provenance. The system cannot run when this Mac is off or asleep; no launch-at-login daemon has been installed. No claim of a working remote control plane, full provider isolation, or production deployment is made. Model-generated code and repository tests run on the user's machine; a dedicated sandbox VM is needed for a stronger credential and filesystem boundary.

Run `npm --prefix operator test` for the local gate. A live Claude/Codex smoke test is separately recorded in the audit; mocked tests alone do not prove provider authentication or complete autonomous delivery.
