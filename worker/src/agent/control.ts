import { errorFields, log } from '../lib/log';
import { findProject } from './projects';
import { stepRun, ledgerReport } from './engine';
import { AgentStore } from './store';
import {
  ACTIVE_STATUSES,
  DEFAULT_LIMITS,
  TERMINAL_STATUSES,
  WAITING_STATUSES,
  type AgentEnv,
  type AgentRun,
  type RunLimits,
  type RunStatus,
} from './types';

export class ControlError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

export function storeFor(env: AgentEnv): AgentStore {
  if (!env.OPERATIONS_DB) throw new ControlError('The OPERATIONS_DB D1 binding is required for agent runs.', 503);
  return new AgentStore(env.OPERATIONS_DB);
}

/**
 * Wakes the run's Durable Object. Without the binding (local tools, a partial
 * deploy) the cron watchdog still advances runs one step per minute.
 */
export async function wake(env: AgentEnv, runId: string, ctx?: ExecutionContext): Promise<'durable_object' | 'cron'> {
  if (env.AGENT_RUNNER) {
    const stub = env.AGENT_RUNNER.get(env.AGENT_RUNNER.idFromName(runId)) as unknown as { poke(id: string): Promise<void> };
    const poke = stub.poke(runId).catch((err: unknown) => log.error('agent wake failed', { run_id: runId, ...errorFields(err) }));
    if (ctx) ctx.waitUntil(poke);
    else await poke;
    return 'durable_object';
  }
  return 'cron';
}

export async function createRun(
  env: AgentEnv,
  input: { goal: string; title?: string; project_slug?: string | null; limits?: Partial<RunLimits> },
  ctx?: ExecutionContext,
): Promise<AgentRun> {
  if (input.project_slug && !findProject(input.project_slug)) throw new ControlError(`Unknown project "${input.project_slug}".`, 400);
  const limits = clampLimits(input.limits);
  const store = storeFor(env);
  const run = await store.createRun({ ...input, limits });
  await wake(env, run.id, ctx);
  return run;
}

function clampLimits(limits?: Partial<RunLimits>): Partial<RunLimits> {
  if (!limits) return {};
  const clamp = (v: number | undefined, min: number, max: number) => (v === undefined ? undefined : Math.min(Math.max(v, min), max));
  return {
    max_rounds: clamp(limits.max_rounds, 1, 20),
    max_cost_usd: clamp(limits.max_cost_usd, 0.5, 500),
    max_minutes: clamp(limits.max_minutes, 5, 24 * 60),
    max_worker_turns: clamp(limits.max_worker_turns, 4, 80),
    max_reviewer_turns: clamp(limits.max_reviewer_turns, 3, 40),
  };
}

async function mustGet(store: AgentStore, runId: string): Promise<AgentRun> {
  const run = await store.getRun(runId);
  if (!run) throw new ControlError('Run not found.', 404);
  return run;
}

/**
 * An owner message joins the thread. A run waiting for input resumes; a
 * finished run reopens for another round with the message as new direction;
 * an active run picks it up on its next model turn.
 */
export async function postMessage(env: AgentEnv, runId: string, body: string, ctx?: ExecutionContext): Promise<AgentRun> {
  const store = storeFor(env);
  const run = await mustGet(store, runId);
  await store.addMessage(run.id, 'owner', body);
  if (run.status === 'awaiting_input') {
    const resumeTo = resumable(run.paused_from);
    await store.setStatus(run.id, resumeTo, { blocker: null, paused_from: null, attempts: 0, next_step_at: null, current_action: 'Resuming with your reply' }, ['awaiting_input']);
  } else if (TERMINAL_STATUSES.includes(run.status)) {
    await reopen(store, run, 'Reopened by your message');
  }
  await wake(env, run.id, ctx);
  return mustGet(store, run.id);
}

async function reopen(store: AgentStore, run: AgentRun, reason: string): Promise<void> {
  const round = run.round + 1;
  const limits: RunLimits = {
    ...run.limits,
    max_rounds: Math.max(run.limits.max_rounds, round + DEFAULT_LIMITS.max_rounds - 1),
    max_cost_usd: Math.max(run.limits.max_cost_usd, run.usage.cost_usd + DEFAULT_LIMITS.max_cost_usd),
    max_minutes: Math.max(run.limits.max_minutes, minutesSince(run.started_at) + DEFAULT_LIMITS.max_minutes),
  };
  await store.updateRun(run.id, { round, limits, report: null, error: null, blocker: null, finished_at: null, attempts: 0, next_step_at: null });
  await store.setStatus(run.id, run.acceptance.length ? 'working' : 'queued', { current_action: reason });
}

function minutesSince(iso: string | null): number {
  return iso ? Math.ceil((Date.now() - Date.parse(iso)) / 60_000) : 0;
}

function resumable(status: RunStatus | null): RunStatus {
  return status && ACTIVE_STATUSES.includes(status) ? status : 'working';
}

export async function pauseRun(env: AgentEnv, runId: string): Promise<AgentRun> {
  const store = storeFor(env);
  const run = await mustGet(store, runId);
  if (!ACTIVE_STATUSES.includes(run.status) && run.status !== 'awaiting_approval' && run.status !== 'awaiting_input') {
    throw new ControlError(`A ${run.status} run cannot be paused.`);
  }
  const from = run.status === 'awaiting_approval' || run.status === 'awaiting_input' ? run.paused_from : run.status;
  await store.setStatus(run.id, 'paused', { paused_from: from, current_action: 'Paused by you' }, [run.status]);
  return mustGet(store, run.id);
}

export async function resumeRun(env: AgentEnv, runId: string, ctx?: ExecutionContext): Promise<AgentRun> {
  const store = storeFor(env);
  const run = await mustGet(store, runId);
  if (!WAITING_STATUSES.includes(run.status)) throw new ControlError(`A ${run.status} run is not waiting.`);
  const pendingApprovals = (await store.listApprovals(run.id)).some((a) => a.status === 'pending');
  const target: RunStatus = pendingApprovals ? 'awaiting_approval' : resumable(run.paused_from);
  await store.setStatus(run.id, target, {
    paused_from: pendingApprovals ? run.paused_from : null,
    blocker: null,
    attempts: 0,
    next_step_at: null,
    current_action: pendingApprovals ? 'Waiting for approval' : 'Resuming',
  }, [run.status]);
  await wake(env, run.id, ctx);
  return mustGet(store, run.id);
}

export async function cancelRun(env: AgentEnv, runId: string, reason = 'Cancelled by you'): Promise<AgentRun> {
  const store = storeFor(env);
  const run = await mustGet(store, runId);
  if (TERMINAL_STATUSES.includes(run.status)) throw new ControlError(`The run is already ${run.status}.`);
  for (const approval of await store.listApprovals(run.id)) {
    if (approval.status === 'pending') await store.decideApproval(approval.id, 'cancelled', reason);
  }
  const report = ledgerReport({ ...run, blocker: reason }, 'cancelled', await store.listTasks(run.id), await store.ledger(run.id, ['commit', 'change', 'deploy', 'check']));
  await store.setStatus(run.id, 'cancelled', { blocker: reason, report, current_action: null }, [run.status]);
  return mustGet(store, run.id);
}

/** Retries a failed or limit-stopped run, or a run stuck behind a provider error. */
export async function retryRun(env: AgentEnv, runId: string, ctx?: ExecutionContext): Promise<AgentRun> {
  const store = storeFor(env);
  const run = await mustGet(store, runId);
  if (run.status === 'failed' || run.status === 'limit_reached' || run.status === 'cancelled') {
    await reopen(store, run, 'Retrying');
  } else if (run.status === 'awaiting_input' || run.status === 'paused') {
    return resumeRun(env, runId, ctx);
  } else if (ACTIVE_STATUSES.includes(run.status)) {
    await store.updateRun(run.id, { attempts: 0, next_step_at: null });
  } else {
    throw new ControlError(`A ${run.status} run cannot be retried.`);
  }
  await wake(env, run.id, ctx);
  return mustGet(store, run.id);
}

export async function decideApproval(
  env: AgentEnv,
  runId: string,
  approvalId: string,
  decision: 'approved' | 'rejected',
  note: string | undefined,
  ctx?: ExecutionContext,
): Promise<AgentRun> {
  const store = storeFor(env);
  const run = await mustGet(store, runId);
  const approval = await store.getApproval(approvalId);
  if (!approval || approval.run_id !== run.id) throw new ControlError('Approval not found.', 404);
  if (!(await store.decideApproval(approval.id, decision, note))) throw new ControlError('That approval was already decided.');
  await store.event(run.id, 'approval', `${decision === 'approved' ? 'Approved' : 'Declined'}: ${approval.summary}`, { approval_id: approval.id, decision, note: note ?? null }, 'owner');
  if (run.status === 'awaiting_approval') await wake(env, run.id, ctx);
  return mustGet(store, run.id);
}

/**
 * Cron safety net: re-wakes any active run whose heartbeat went quiet (an
 * evicted object, a lost alarm) and, without a Durable Object binding, steps
 * active runs directly so the system still works in a degraded mode.
 */
export async function agentWatchdog(env: AgentEnv): Promise<number> {
  if (!env.OPERATIONS_DB) return 0;
  const store = new AgentStore(env.OPERATIONS_DB);
  const staleBefore = new Date(Date.now() - 3 * 60_000).toISOString();
  const stale = await store.runsNeedingAttention(staleBefore);
  for (const run of stale) {
    if (env.AGENT_RUNNER) await wake(env, run.id);
    else await stepRun(env, run.id).catch((err) => log.error('agent cron step failed', { run_id: run.id, ...errorFields(err) }));
  }
  return stale.length;
}
