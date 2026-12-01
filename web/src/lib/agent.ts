import { api } from './supabase';

export type RunStatus =
  | 'queued' | 'planning' | 'working' | 'reviewing' | 'reporting'
  | 'awaiting_approval' | 'awaiting_input' | 'paused'
  | 'succeeded' | 'failed' | 'cancelled' | 'limit_reached';

export interface RunUsage { input_tokens: number; output_tokens: number; cache_read_tokens: number; model_calls: number; web_searches: number; cost_usd: number }
export interface RunLimits { max_rounds: number; max_cost_usd: number; max_minutes: number; max_worker_turns: number; max_reviewer_turns: number }

export interface RunSummary {
  id: string;
  title: string;
  status: RunStatus;
  project_slug: string | null;
  round: number;
  current_action: string | null;
  blocker: string | null;
  usage: RunUsage;
  limits: RunLimits;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface Criterion { id: string; text: string; status: 'unverified' | 'pass' | 'fail'; evidence?: string }
export interface Review { verdict: 'pass' | 'gaps' | 'blocked'; summary: string; round: number; next_tasks: Array<{ title: string; detail: string }> }
export interface Report { outcome: RunStatus; summary: string; changed: string[]; shipped: string[]; verification: string[]; remaining_issues: string[]; next_improvements: string[]; generated_by: 'model' | 'ledger' }

export interface Run extends RunSummary {
  goal: string;
  plan_summary: string | null;
  acceptance: Criterion[];
  last_review: Review | null;
  report: Report | null;
  error: string | null;
  paused_from: RunStatus | null;
}

export interface Task { id: string; position: number; title: string; detail: string | null; status: 'pending' | 'in_progress' | 'done' | 'blocked' | 'skipped'; origin: string; round: number; result: string | null }
export interface Approval { id: string; status: 'pending' | 'approved' | 'rejected' | 'cancelled'; category: string; tool_name: string; tool_input: Record<string, unknown>; summary: string; requested_at: string; decided_at: string | null; decision_note: string | null }
export interface Message { id: string; author: 'owner' | 'jarvis' | 'system'; body: string; created_at: string; consumed_at: string | null }
export interface RunEvent { seq: number; at: string; type: string; actor: string; title: string; data: Record<string, unknown> | null }

export interface Snapshot { run: Run; tasks: Task[]; approvals: Approval[]; messages: Message[]; events: RunEvent[]; server_time: string }
export interface AgentStatus { storage: boolean; durable_runner: boolean; claude: boolean; github: boolean; cloudflare_api: boolean; browser: boolean; push_notifications: boolean; models: { worker: string; reviewer: string } }
export interface Project { slug: string; name: string; summary: string; repos: string[]; live_urls: string[] }

export const agentApi = {
  status: () => api<AgentStatus>('/agent/status'),
  projects: () => api<{ projects: Project[] }>('/agent/projects'),
  runs: () => api<{ runs: RunSummary[] }>('/agent/runs'),
  create: (body: { goal: string; project_slug: string | null; limits?: Partial<RunLimits> }) =>
    api<{ run: RunSummary }>('/agent/runs', { method: 'POST', body: JSON.stringify(body) }),
  live: (id: string, after: number, since: string | null, wait: number, signal?: AbortSignal) =>
    api<Snapshot>(`/agent/runs/${id}/live?after=${after}&wait=${wait}${since ? `&since=${encodeURIComponent(since)}` : ''}`, { signal }),
  message: (id: string, body: string) => api<{ run: RunSummary }>(`/agent/runs/${id}/messages`, { method: 'POST', body: JSON.stringify({ body }) }),
  control: (id: string, verb: 'pause' | 'resume' | 'cancel' | 'retry') => api<{ run: RunSummary }>(`/agent/runs/${id}/${verb}`, { method: 'POST', body: '{}' }),
  decide: (id: string, approvalId: string, decision: 'approved' | 'rejected', note?: string) =>
    api<{ run: RunSummary }>(`/agent/runs/${id}/approvals/${approvalId}`, { method: 'POST', body: JSON.stringify({ decision, note }) }),
};

export const ACTIVE: RunStatus[] = ['queued', 'planning', 'working', 'reviewing', 'reporting'];
export const WAITING: RunStatus[] = ['awaiting_approval', 'awaiting_input', 'paused'];
export const DONE: RunStatus[] = ['succeeded', 'failed', 'cancelled', 'limit_reached'];

export const STATUS_LABEL: Record<RunStatus, string> = {
  queued: 'Queued', planning: 'Planning', working: 'Working', reviewing: 'Reviewing', reporting: 'Reporting',
  awaiting_approval: 'Needs approval', awaiting_input: 'Needs your input', paused: 'Paused',
  succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled', limit_reached: 'Stopped at limit',
};

export function tone(status: RunStatus): 'live' | 'wait' | 'ok' | 'bad' | 'idle' {
  if (ACTIVE.includes(status)) return 'live';
  if (WAITING.includes(status)) return 'wait';
  if (status === 'succeeded') return 'ok';
  if (status === 'failed' || status === 'limit_reached') return 'bad';
  return 'idle';
}

export function elapsed(from: string | null, to: string | null, now = Date.now()): string {
  if (!from) return '—';
  const ms = Math.max(0, (to ? Date.parse(to) : now) - Date.parse(from));
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}

export const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}`;
