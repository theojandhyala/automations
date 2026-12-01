import type { Env } from '../types';

/**
 * The agent's bindings and secrets (AGENT_RUNNER, ANTHROPIC_API_KEY,
 * GITHUB_TOKEN, CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, AGENT_MODEL,
 * AGENT_REVIEWER_MODEL, AGENT_NOTIFY_WEBHOOK_URL) come from the generated
 * Worker env; the secrets are optional there because a deployment without them
 * is supported: runs stop with an honest "not configured" blocker instead.
 */
export type AgentEnv = Env;

export type RunStatus =
  | 'queued'
  | 'planning'
  | 'working'
  | 'reviewing'
  | 'reporting'
  | 'awaiting_approval'
  | 'awaiting_input'
  | 'paused'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'limit_reached';

export const ACTIVE_STATUSES: RunStatus[] = ['queued', 'planning', 'working', 'reviewing', 'reporting'];
export const WAITING_STATUSES: RunStatus[] = ['awaiting_approval', 'awaiting_input', 'paused'];
export const TERMINAL_STATUSES: RunStatus[] = ['succeeded', 'failed', 'cancelled', 'limit_reached'];

export interface RunLimits {
  max_rounds: number;
  max_cost_usd: number;
  max_minutes: number;
  max_worker_turns: number;
  max_reviewer_turns: number;
}

export const DEFAULT_LIMITS: RunLimits = {
  max_rounds: 5,
  max_cost_usd: 15,
  max_minutes: 240,
  max_worker_turns: 30,
  max_reviewer_turns: 16,
};

export interface RunUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  web_searches: number;
  model_calls: number;
  cost_usd: number;
}

export const EMPTY_USAGE: RunUsage = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  web_searches: 0,
  model_calls: 0,
  cost_usd: 0,
};

export interface AcceptanceCriterion {
  id: string;
  text: string;
  status: 'unverified' | 'pass' | 'fail';
  evidence?: string;
}

export interface ReviewResult {
  verdict: 'pass' | 'gaps' | 'blocked';
  summary: string;
  criteria: Array<{ id: string; status: 'pass' | 'fail'; evidence: string }>;
  next_tasks: Array<{ title: string; detail: string }>;
  question?: string;
  round: number;
}

export interface RunReport {
  outcome: RunStatus;
  summary: string;
  changed: string[];
  shipped: string[];
  verification: string[];
  remaining_issues: string[];
  next_improvements: string[];
  generated_by: 'model' | 'ledger';
}

export interface AgentRun {
  id: string;
  title: string;
  goal: string;
  project_slug: string | null;
  status: RunStatus;
  paused_from: RunStatus | null;
  round: number;
  limits: RunLimits;
  usage: RunUsage;
  acceptance: AcceptanceCriterion[];
  plan_summary: string | null;
  current_action: string | null;
  blocker: string | null;
  last_review: ReviewResult | null;
  report: RunReport | null;
  error: string | null;
  attempts: number;
  next_step_at: string | null;
  heartbeat_at: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface AgentMessage {
  id: string;
  run_id: string;
  author: 'owner' | 'jarvis' | 'system';
  body: string;
  created_at: string;
  consumed_at: string | null;
}

export type TaskStatus = 'pending' | 'in_progress' | 'done' | 'blocked' | 'skipped';

export interface AgentTask {
  id: string;
  run_id: string;
  position: number;
  title: string;
  detail: string | null;
  status: TaskStatus;
  origin: 'plan' | 'review' | 'owner' | 'worker';
  round: number;
  result: string | null;
  created_at: string;
  updated_at: string;
}

export type EventType =
  | 'status'
  | 'plan'
  | 'action'
  | 'tool_call'
  | 'tool_result'
  | 'note'
  | 'message'
  | 'review'
  | 'approval'
  | 'change'
  | 'commit'
  | 'deploy'
  | 'check'
  | 'decision'
  | 'usage'
  | 'error'
  | 'report';

export interface AgentEvent {
  seq: number;
  run_id: string;
  at: string;
  type: EventType;
  actor: string;
  title: string;
  data: unknown;
}

export type ApprovalCategory =
  | 'purchase_or_payment'
  | 'legal_agreement'
  | 'app_store_submission'
  | 'public_post'
  | 'destructive'
  | 'secrets_or_permissions'
  | 'deploy'
  | 'merge'
  | 'account_change'
  | 'external_write';

export interface AgentApproval {
  id: string;
  run_id: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  category: ApprovalCategory;
  tool_name: string;
  tool_use_id: string;
  tool_input: Record<string, unknown>;
  summary: string;
  requested_at: string;
  decided_at: string | null;
  decision_note: string | null;
}
