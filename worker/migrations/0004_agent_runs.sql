-- Jarvis autonomous agent: durable runs, the owner/agent thread, the visible
-- task queue, an append-only audit trail, approval gates and the per-pass model
-- transcripts that let a run resume after a refresh, crash, rate limit or deploy.
-- Contains no credentials; secrets stay in Worker secrets.

CREATE TABLE IF NOT EXISTS "agent_runs" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "goal" TEXT NOT NULL,
  "project_slug" TEXT,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "paused_from" TEXT,
  "round" INTEGER NOT NULL DEFAULT 0,
  "limits" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("limits")),
  "usage" TEXT NOT NULL DEFAULT '{}' CHECK (json_valid("usage")),
  "acceptance" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("acceptance")),
  "plan_summary" TEXT,
  "current_action" TEXT,
  "blocker" TEXT,
  "last_review" TEXT CHECK ("last_review" IS NULL OR json_valid("last_review")),
  "report" TEXT CHECK ("report" IS NULL OR json_valid("report")),
  "error" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "next_step_at" TEXT,
  "heartbeat_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "started_at" TEXT,
  "finished_at" TEXT,
  CHECK ("status" IN ('queued','planning','working','reviewing','reporting','awaiting_approval','awaiting_input','paused','succeeded','failed','cancelled','limit_reached'))
);
CREATE INDEX IF NOT EXISTS "agent_runs_status_idx" ON "agent_runs" ("status", "updated_at");
CREATE INDEX IF NOT EXISTS "agent_runs_created_idx" ON "agent_runs" ("created_at");

CREATE TABLE IF NOT EXISTS "agent_messages" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "run_id" TEXT NOT NULL REFERENCES "agent_runs"("id") ON DELETE CASCADE,
  "author" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "consumed_at" TEXT,
  CHECK ("author" IN ('owner','jarvis','system'))
);
CREATE INDEX IF NOT EXISTS "agent_messages_run_idx" ON "agent_messages" ("run_id", "created_at");

CREATE TABLE IF NOT EXISTS "agent_tasks" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "run_id" TEXT NOT NULL REFERENCES "agent_runs"("id") ON DELETE CASCADE,
  "position" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "detail" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "origin" TEXT NOT NULL DEFAULT 'plan',
  "round" INTEGER NOT NULL DEFAULT 1,
  "result" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ("status" IN ('pending','in_progress','done','blocked','skipped')),
  CHECK ("origin" IN ('plan','review','owner','worker'))
);
CREATE INDEX IF NOT EXISTS "agent_tasks_run_idx" ON "agent_tasks" ("run_id", "position");

-- Append-only: rows are never updated or deleted by the application.
CREATE TABLE IF NOT EXISTS "agent_events" (
  "seq" INTEGER PRIMARY KEY AUTOINCREMENT,
  "run_id" TEXT NOT NULL REFERENCES "agent_runs"("id") ON DELETE CASCADE,
  "at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "type" TEXT NOT NULL,
  "actor" TEXT NOT NULL DEFAULT 'system',
  "title" TEXT NOT NULL,
  "data" TEXT CHECK ("data" IS NULL OR json_valid("data"))
);
CREATE INDEX IF NOT EXISTS "agent_events_run_idx" ON "agent_events" ("run_id", "seq");

CREATE TABLE IF NOT EXISTS "agent_approvals" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "run_id" TEXT NOT NULL REFERENCES "agent_runs"("id") ON DELETE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "category" TEXT NOT NULL,
  "tool_name" TEXT NOT NULL,
  "tool_use_id" TEXT NOT NULL,
  "tool_input" TEXT NOT NULL CHECK (json_valid("tool_input")),
  "summary" TEXT NOT NULL,
  "requested_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  "decided_at" TEXT,
  "decision_note" TEXT,
  CHECK ("status" IN ('pending','approved','rejected','cancelled'))
);
CREATE INDEX IF NOT EXISTS "agent_approvals_run_idx" ON "agent_approvals" ("run_id", "status");

-- One bounded conversation per pass (planner, worker round N, reviewer round N).
CREATE TABLE IF NOT EXISTS "agent_transcripts" (
  "run_id" TEXT NOT NULL REFERENCES "agent_runs"("id") ON DELETE CASCADE,
  "kind" TEXT NOT NULL,
  "round" INTEGER NOT NULL,
  "messages" TEXT NOT NULL DEFAULT '[]' CHECK (json_valid("messages")),
  "pending" TEXT CHECK ("pending" IS NULL OR json_valid("pending")),
  "turns" INTEGER NOT NULL DEFAULT 0,
  "closed" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY ("run_id", "kind", "round"),
  CHECK ("kind" IN ('worker','reviewer'))
);
