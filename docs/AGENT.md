# Jarvis autonomous agent

The `/agent` workspace turns a goal into a durable, self-checking run. You type a
goal (and keep messaging while it works). Jarvis then plans it, executes it in the
background with tools, has a **separate reviewer** verify the real result
against acceptance criteria, and loops until the criteria pass, a limit is hit,
or it genuinely needs you.

```
goal ─► planner ─► worker pass (tools) ─► finish_pass
                         ▲                     │
                         │ gaps → new tasks     ▼
                         └──────────── reviewer (read-only tools, re-runs CI,
                                        inspects live URLs) ─► submit_review
                                                     │ pass / limit
                                                     ▼
                                               final report
```

## How it runs

| Piece | Where | Notes |
| --- | --- | --- |
| Run state | D1 `OPERATIONS_DB`, `worker/migrations/0004_agent_runs.sql` | runs, thread, tasks, append-only events (audit trail), approvals, per-pass transcripts |
| Driver | Durable Object `AgentRunner` (`src/agent/runner-do.ts`) | one per run; each alarm runs **one bounded step** (a plan, one model turn + its tool calls, a review turn, or the report) and schedules the next. Alarms survive deploys and evictions |
| Watchdog | the existing every-minute cron | re-wakes any run whose heartbeat went quiet; steps runs directly if the DO binding is missing |
| Engine | `src/agent/engine.ts` | planner → worker → reviewer → improve loop, limits, approvals, retries/backoff |
| Models | `src/agent/providers/*` | `ModelProvider` interface. Claude (`@anthropic-ai/sdk`, default `claude-opus-5-5`, adaptive thinking, server-side refusal fallback, web search/fetch) is primary; Workers AI is available for tool-free roles via `AGENT_MODEL=workers-ai:<model>`. Add a provider by implementing `turn()` |
| Tools | `src/agent/tools/*` | GitHub (read, branch, atomic commit, PR, merge, Actions dispatch/results), `http_check`, `browser_inspect` (Browser Rendering), Cloudflare API, Supabase REST, App Store Connect, Jarvis data, and the plan/note/ask/finish/review controls |
| API | `/api/agent/*` (owner-only, behind the existing auth) | `GET status, projects, runs`, `POST runs`, `GET runs/:id/live?after=&since=&wait=` (long poll), `POST runs/:id/{messages,pause,resume,cancel,retry}`, `POST runs/:id/approvals/:approvalId` |
| UI | `web/src/pages/Agent.tsx` | composer, run list, live run view: status, current action, elapsed, rounds, spend vs budget, plan/queue, acceptance criteria, approvals, live log + audit filter, thread, final report |

Each pass is a fresh, bounded conversation seeded with the goal, the whole
owner thread, the queue, the last review and the **verified ledger**: the
commits, checks, changes and deploys that tools actually recorded. Context
therefore stays small however long a run goes, and the reviewer judges what
tools observed, not what the worker claimed.

## Safety

- Writes go only to `jarvis/*` branches of repositories registered in
  `src/agent/projects.ts`. Commits never force-push; integration is via PR.
- These calls **pause the run for your approval** (with the exact call shown):
  merges, deploy/release workflows, Cloudflare writes, deletions, secret/CI
  workflow/permission changes, App Store submissions, pricing/offers,
  agreements, Supabase writes and other account changes. A decline goes back to
  the model as "do not retry".
- Credential tables are unreachable; secret values are never returned by the
  status API. Text in repos and web pages is treated as data, not instructions.
- A `pass` verdict is rejected unless every criterion passes with evidence.
  Reports are built from the audit ledger when no model is available.
- Limits per run (editable in the composer): rounds (default 5), cost (default
  $15, priced from real token usage), minutes (default 240) and turns per pass.

## Commands, tests and deploys

A Worker has no shell, so commands and tests run in **GitHub Actions**. The
agent dispatches `workflow_dispatch` workflows on its branch and reads job
results and failing log tails. Repos without a suitable workflow need one added
(that change is approval-gated). Deploys only happen through a project's own
deploy workflow or the Cloudflare API, and always after your approval.

## Setup

1. Apply the D1 migration:
   `cd worker && npx wrangler d1 migrations apply jarvis-operations --remote`
2. Secrets (never in source):
   ```
   wrangler secret put ANTHROPIC_API_KEY
   wrangler secret put GITHUB_TOKEN          # fine-grained: contents, pull requests, actions (RW) on the registered repos
   wrangler secret put CLOUDFLARE_API_TOKEN  # optional; read access is enough until you approve writes
   wrangler secret put AGENT_NOTIFY_WEBHOOK_URL  # optional, e.g. https://ntfy.sh/<private-topic> for phone pushes
   ```
   Set `CLOUDFLARE_ACCOUNT_ID` as a var if you use the Cloudflare tool.
   `AGENT_MODEL` / `AGENT_REVIEWER_MODEL` switch models without a code change.
3. Deploy as usual. `wrangler.jsonc` declares the `AGENT_RUNNER` Durable Object
   and its migration (`v1-agent-runner`).

`/agent` shows which pieces are configured. A missing key stops a run with a
plain blocker that you can resume after fixing it.

## Tests

`worker/test/agent-engine.spec.ts` drives full runs with a scripted model: the
act → verify → improve loop, approvals (approve and decline), owner messages
mid-run, rate-limit backoff, missing-key blockers, cost and round limits, review
consistency, pause/resume/cancel/reopen and the API. `agent-policy.spec.ts`
covers the gates, branch/repo refusals, the read-only reviewer toolbox and
atomic, non-forced commits.
