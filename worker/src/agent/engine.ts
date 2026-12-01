import type Anthropic from '@anthropic-ai/sdk';
import { errorFields, log } from '../lib/log';
import { findProject } from './projects';
import { notifyOwner } from './notify';
import {
  PLAN_SCHEMA,
  PLANNER_SYSTEM,
  REPORT_SCHEMA,
  REPORTER_SYSTEM,
  REVIEWER_SYSTEM,
  WORKER_SYSTEM,
  plannerPrompt,
  reporterPrompt,
  reviewerKickoff,
  workerKickoff,
} from './prompts';
import { defaultProviderFactory, ProviderError, type ProviderFactory, type TurnResult, type UsageDelta } from './providers';
import { AgentStore, clip, type PendingToolResults, type Transcript } from './store';
import { executeCall, prepareCall, toolboxFor, ALL_TOOLS } from './tools';
import type { AnyTool, ToolActor, ToolContext, ToolControl } from './tools/types';
import {
  ACTIVE_STATUSES,
  type AcceptanceCriterion,
  type AgentEnv,
  type AgentEvent,
  type AgentTask,
  type AgentRun,
  type EventType,
  type ReviewResult,
  type RunReport,
  type RunStatus,
} from './types';

/** What the caller (Durable Object alarm, or the cron fallback) should do next. */
export type StepOutcome = { next: 'now' } | { next: 'later'; delayMs: number } | { next: 'idle' };

export interface EngineDeps {
  providers?: ProviderFactory;
  tools?: AnyTool[];
  now?: () => Date;
}

const LEDGER_TYPES: EventType[] = ['commit', 'change', 'deploy', 'check'];
const MAX_ATTEMPTS = 6;

/**
 * Advances one run by one bounded unit of work: a plan, one model turn plus its
 * tool calls, a review turn, or the final report. Every state change is written
 * to D1 before returning, so the next step can run in a different isolate after
 * a crash, refresh or deploy. Never throws.
 */
export async function stepRun(env: AgentEnv, runId: string, deps: EngineDeps = {}): Promise<StepOutcome> {
  if (!env.OPERATIONS_DB) return { next: 'idle' };
  const store = new AgentStore(env.OPERATIONS_DB, deps.now);
  const run = await store.getRun(runId);
  if (!run) return { next: 'idle' };

  if (!ACTIVE_STATUSES.includes(run.status)) {
    // Waiting states resume only through explicit owner actions (approve, reply, resume).
    if (run.status === 'awaiting_approval') return resumeAfterApprovals(store, run);
    return { next: 'idle' };
  }

  await store.updateRun(run.id, { heartbeat_at: store.now().toISOString() });
  const engine = new Engine(env, store, deps);
  try {
    const outcome = await engine.advance(run);
    await store.updateRun(run.id, { attempts: 0 });
    return outcome;
  } catch (err) {
    return engine.handleFailure(run, err);
  }
}

class Engine {
  private providers: ProviderFactory;
  private tools: AnyTool[];

  constructor(
    private env: AgentEnv,
    private store: AgentStore,
    deps: EngineDeps,
  ) {
    this.providers = deps.providers ?? defaultProviderFactory;
    this.tools = deps.tools ?? ALL_TOOLS;
  }

  async advance(run: AgentRun): Promise<StepOutcome> {
    const limited = this.limitReason(run);
    if (limited && run.status !== 'reporting') {
      await this.store.updateRun(run.id, { blocker: limited });
      await this.store.setStatus(run.id, 'reporting', { current_action: 'Writing the final report' }, ACTIVE_STATUSES);
      return { next: 'now' };
    }
    switch (run.status) {
      case 'queued':
        await this.store.setStatus(run.id, 'planning', { started_at: this.store.now().toISOString(), current_action: 'Planning' }, ['queued']);
        return { next: 'now' };
      case 'planning':
        return this.plan(run);
      case 'working':
        return this.pass(run, 'worker');
      case 'reviewing':
        return this.pass(run, 'reviewer');
      case 'reporting':
        return this.report(run);
      default:
        return { next: 'idle' };
    }
  }

  private limitReason(run: AgentRun): string | null {
    if (run.usage.cost_usd >= run.limits.max_cost_usd) return `Cost limit reached ($${run.usage.cost_usd.toFixed(2)} of $${run.limits.max_cost_usd}).`;
    if (run.started_at && Date.now() - Date.parse(run.started_at) > run.limits.max_minutes * 60_000) {
      return `Time limit reached (${run.limits.max_minutes} minutes).`;
    }
    return null;
  }

  // ------------------------------------------------------------------ plan
  private async plan(run: AgentRun): Promise<StepOutcome> {
    const provider = this.providers(this.env, 'planner');
    const messages = await this.store.listMessages(run.id);
    const result = await provider.turn({
      role: 'planner',
      system: PLANNER_SYSTEM,
      messages: [{ role: 'user', content: plannerPrompt(run, messages) }],
      effort: 'high',
      maxTokens: 16_000,
      outputSchema: PLAN_SCHEMA as unknown as Record<string, unknown>,
    });
    await this.recordUsage(run, result, 'planner');
    if (result.stopReason === 'refusal') return this.block(run, 'The model declined to plan this goal. Rephrase it or adjust the scope, then reply.', 'planning');

    const plan = parseJson<{
      title: string;
      plan_summary: string;
      project_slug: string | null;
      acceptance_criteria: string[];
      tasks: Array<{ title: string; detail: string }>;
      question: string | null;
    }>(result.text);
    if (!plan || !Array.isArray(plan.tasks) || !Array.isArray(plan.acceptance_criteria)) {
      throw new Error('Planner returned an unreadable plan.');
    }

    const acceptance: AcceptanceCriterion[] = plan.acceptance_criteria.slice(0, 8).map((text, i) => ({ id: `C${i + 1}`, text, status: 'unverified' }));
    const projectSlug = run.project_slug ?? (findProject(plan.project_slug) ? plan.project_slug : null);
    await this.store.addTasks(run.id, plan.tasks.slice(0, 12), 'plan', 1);
    await this.store.updateRun(run.id, {
      title: run.title === run.goal.split('\n')[0]?.slice(0, 120) && plan.title ? plan.title.slice(0, 120) : run.title,
      plan_summary: plan.plan_summary,
      project_slug: projectSlug,
      acceptance,
      round: 1,
    });
    await this.store.event(run.id, 'plan', `Plan ready: ${plan.tasks.length} task(s), ${acceptance.length} acceptance criteria`, {
      summary: plan.plan_summary,
      tasks: plan.tasks,
      acceptance,
    }, 'planner');

    if (plan.question) {
      await this.store.addMessage(run.id, 'jarvis', plan.question);
      return this.block(run, plan.question, 'working');
    }
    await this.store.setStatus(run.id, 'working', { current_action: 'Starting round 1' }, ['planning']);
    return { next: 'now' };
  }

  // ----------------------------------------------------------- worker/reviewer
  private async pass(run: AgentRun, actor: ToolActor): Promise<StepOutcome> {
    const toolbox = toolboxFor(actor, this.tools);
    let transcript = await this.store.getTranscript(run.id, actor, run.round);
    if (!transcript) transcript = await this.openTranscript(run, actor);

    const pending = transcript.pending;
    if (pending?.waiting.length) return this.resolveApprovals(run, transcript, actor);

    // Owner messages that arrived since the last turn join the tail user message.
    const owner = await this.store.takeUnconsumedOwnerMessages(run.id);
    const extra: string[] = owner.map((m) => `Owner message (${m.created_at}): ${m.body}`);
    const maxTurns = actor === 'worker' ? run.limits.max_worker_turns : run.limits.max_reviewer_turns;
    if (transcript.turns >= maxTurns + 3) return this.forceClose(run, transcript, actor);
    if (transcript.turns >= maxTurns) {
      extra.push(
        actor === 'worker'
          ? 'Turn budget for this pass is exhausted. Call finish_pass now with an honest account of what is done and what is not.'
          : 'Turn budget for this review is exhausted. Call submit_review now based on the evidence you have.',
      );
    }
    if (extra.length) appendToTail(transcript.messages, extra.join('\n\n'));

    await this.store.updateRun(run.id, { current_action: actor === 'worker' ? 'Thinking about the next step' : 'Reviewer verifying the result' });
    const provider = this.providers(this.env, actor);
    if (!provider.supportsTools) throw new ProviderError('unsupported', `The configured ${actor} model (${provider.model}) cannot use tools.`);
    const result = await provider.turn({
      role: actor,
      system: actor === 'worker' ? WORKER_SYSTEM : REVIEWER_SYSTEM,
      messages: transcript.messages,
      tools: toolbox.specs,
      webTools: true,
      effort: 'high',
      maxTokens: 32_000,
    });
    const fresh = await this.recordUsage(run, result, actor);

    if (result.stopReason === 'refusal') {
      await this.store.saveTranscript(transcript);
      return this.block(fresh, `The model declined to continue (${actor}). Reply with guidance or narrow the goal to resume.`, run.status);
    }
    if (result.stopReason === 'max_tokens' && result.toolCalls.length) {
      // A cut-off tool call must never run. Drop the turn and ask for smaller steps.
      appendToTail(transcript.messages, 'Your last response hit the output limit before a tool call finished. Use smaller steps: commit fewer or shorter files per call.');
      await this.store.saveTranscript(transcript);
      await this.store.event(run.id, 'error', 'Output limit hit mid tool call; retrying with smaller steps', null, actor);
      return { next: 'now' };
    }

    transcript.messages.push({ role: 'assistant', content: result.content });
    transcript.turns += 1;
    if (result.text.trim()) await this.store.event(run.id, 'note', clip(result.text.trim(), 300), { text: clip(result.text, 4000) }, actor);

    if (result.stopReason === 'pause_turn' || (result.stopReason === 'max_tokens' && !result.toolCalls.length)) {
      if (result.stopReason === 'max_tokens') transcript.messages.push({ role: 'user', content: 'Continue.' });
      await this.store.saveTranscript(transcript);
      return { next: 'now' };
    }

    if (!result.toolCalls.length) {
      // Ending without the hand-over tool: the worker is treated as finished;
      // the reviewer is reminded once per turn until its budget runs out.
      if (actor === 'worker') {
        transcript.closed = 1;
        await this.store.saveTranscript(transcript);
        return this.toReview(fresh, { summary: result.text || 'Worker ended the pass without a report.', changes: [], evidence: [], open_issues: ['Worker did not call finish_pass.'] });
      }
      transcript.messages.push({ role: 'user', content: 'Call submit_review with your verdict.' });
      await this.store.saveTranscript(transcript);
      return { next: 'now' };
    }

    const ctx: ToolContext = { env: this.env, store: this.store, run: fresh, actor };
    const state: PendingToolResults = { results: {}, order: result.toolCalls.map((c) => c.id), waiting: [] };
    const control: ToolControl = {};

    for (const call of result.toolCalls) {
      const prepared = prepareCall(toolbox, call.name, call.input, ctx);
      if (prepared.kind === 'refused') {
        state.results[call.id] = toolResult(call.id, prepared.outcome.content, true);
        await this.store.event(run.id, 'tool_result', `${call.name} refused`, { input: call.input, output: prepared.outcome.content }, actor);
        continue;
      }
      if (prepared.kind === 'gated') {
        await this.store.createApproval({
          run_id: run.id,
          category: prepared.gate.category,
          tool_name: call.name,
          tool_use_id: call.id,
          tool_input: call.input,
          summary: prepared.gate.summary,
        });
        state.waiting.push(call.id);
        continue;
      }
      const outcome = await this.runTool(run.id, actor, call.name, prepared.tool, prepared.input, prepared.description, ctx);
      state.results[call.id] = toolResult(call.id, outcome.content, outcome.isError);
      Object.assign(control, outcome.control ?? {});
    }

    if (state.waiting.length) {
      transcript.pending = state;
      await this.store.saveTranscript(transcript);
      const approvals = await this.store.approvalsForToolUses(run.id, state.waiting);
      const summary = approvals.map((a) => a.summary).join('; ');
      await this.store.setStatus(run.id, 'awaiting_approval', { paused_from: run.status, current_action: `Waiting for approval: ${summary}` }, [run.status]);
      const latest = (await this.store.getRun(run.id))!;
      await notifyOwner(this.env, this.store, latest, 'approval_needed', summary);
      return { next: 'idle' };
    }

    transcript.messages.push({ role: 'user', content: state.order.map((id) => state.results[id]!) });
    return this.afterTools(fresh, transcript, actor, control);
  }

  private async afterTools(run: AgentRun, transcript: Transcript, actor: ToolActor, control: ToolControl): Promise<StepOutcome> {
    if (control.finishPass && actor === 'worker') {
      transcript.closed = 1;
      await this.store.saveTranscript(transcript);
      return this.toReview(run, control.finishPass);
    }
    if (control.review && actor === 'reviewer') {
      transcript.closed = 1;
      await this.store.saveTranscript(transcript);
      return this.applyReview(run, { ...control.review, round: run.round });
    }
    await this.store.saveTranscript(transcript);
    if (control.askOwner) {
      await this.store.addMessage(run.id, 'jarvis', control.askOwner);
      return this.block(run, control.askOwner, run.status === 'awaiting_approval' ? run.paused_from ?? 'working' : run.status);
    }
    return { next: 'now' };
  }

  private async runTool(runId: string, actor: ToolActor, name: string, tool: AnyTool, input: unknown, description: string, ctx: ToolContext) {
    await this.store.updateRun(runId, { current_action: description });
    await this.store.event(runId, 'tool_call', description, { tool: name, input: redactLarge(input) }, actor);
    const started = Date.now();
    const outcome = await executeCall(tool, input, ctx);
    await this.store.event(runId, 'tool_result', `${outcome.isError ? '✗' : '✓'} ${description}`, {
      tool: name,
      ms: Date.now() - started,
      error: Boolean(outcome.isError),
      output: clip(outcome.content, 1500),
    }, actor);
    for (const entry of outcome.audit ?? []) await this.store.event(runId, entry.type, entry.title, entry.data ?? null, actor);
    return { ...outcome, content: clip(outcome.content, 12_000) };
  }

  private async openTranscript(run: AgentRun, actor: ToolActor): Promise<Transcript> {
    const [messages, tasks, ledger] = await Promise.all([
      this.store.takeUnconsumedOwnerMessages(run.id).then(() => this.store.listMessages(run.id)),
      this.store.listTasks(run.id),
      this.store.ledger(run.id, LEDGER_TYPES),
    ]);
    let kickoff: string;
    if (actor === 'worker') {
      kickoff = workerKickoff(run, messages, tasks, ledger);
      await this.store.event(run.id, 'status', `Round ${run.round}: worker pass started`, { round: run.round }, 'worker');
    } else {
      const finished = (await this.store.listEvents(run.id, 0, 5000)).filter((e) => e.type === 'note' && e.title.startsWith('Worker pass finished')).at(-1);
      kickoff = reviewerKickoff(run, messages, tasks, ledger, finished?.data);
      await this.store.event(run.id, 'status', `Round ${run.round}: independent review started`, { round: run.round }, 'reviewer');
    }
    const transcript: Transcript = {
      run_id: run.id,
      kind: actor,
      round: run.round,
      messages: [{ role: 'user', content: kickoff }],
      pending: null,
      turns: 0,
      closed: 0,
      updated_at: this.store.now().toISOString(),
    };
    await this.store.saveTranscript(transcript);
    return transcript;
  }

  private async forceClose(run: AgentRun, transcript: Transcript, actor: ToolActor): Promise<StepOutcome> {
    transcript.closed = 1;
    await this.store.saveTranscript(transcript);
    if (actor === 'worker') {
      return this.toReview(run, { summary: 'Worker turn budget exhausted before finish_pass.', changes: [], evidence: [], open_issues: ['Pass ended by the turn limit.'] });
    }
    return this.applyReview(run, {
      verdict: 'gaps',
      summary: 'The reviewer could not reach a verdict within its turn budget.',
      criteria: run.acceptance.map((c) => ({ id: c.id, status: 'fail' as const, evidence: 'Not verified within the review budget.' })),
      next_tasks: [{ title: 'Make the result verifiable', detail: 'Ensure CI results and a clear diff/PR exist so each acceptance criterion can be checked quickly.' }],
      round: run.round,
    });
  }

  // ------------------------------------------------------------ approvals
  private async resolveApprovals(run: AgentRun, transcript: Transcript, actor: ToolActor): Promise<StepOutcome> {
    const pending = transcript.pending!;
    const approvals = await this.store.approvalsForToolUses(run.id, pending.waiting);
    const stillPending = approvals.filter((a) => a.status === 'pending');
    if (stillPending.length) {
      await this.store.setStatus(run.id, 'awaiting_approval', { paused_from: run.status }, [run.status]);
      return { next: 'idle' };
    }
    const toolbox = toolboxFor(actor, this.tools);
    const ctx: ToolContext = { env: this.env, store: this.store, run, actor };
    const control: ToolControl = {};
    for (const approval of approvals) {
      if (approval.status === 'approved') {
        const tool = toolbox.get(approval.tool_name);
        const parsed = tool?.schema.safeParse(approval.tool_input);
        if (!tool || !parsed?.success) {
          pending.results[approval.tool_use_id] = toolResult(approval.tool_use_id, 'Approved, but the call is no longer valid.', true);
          continue;
        }
        const outcome = await this.runTool(run.id, actor, approval.tool_name, tool, parsed.data, `Approved: ${approval.summary}`, ctx);
        pending.results[approval.tool_use_id] = toolResult(approval.tool_use_id, outcome.content, outcome.isError);
        Object.assign(control, outcome.control ?? {});
      } else {
        const note = approval.decision_note ? ` Owner note: ${approval.decision_note}` : '';
        pending.results[approval.tool_use_id] = toolResult(
          approval.tool_use_id,
          `The owner declined this action (${approval.summary}). Do not retry it; continue without it or ask_owner for direction.${note}`,
          true,
        );
      }
    }
    transcript.pending = null;
    transcript.messages.push({ role: 'user', content: pending.order.map((id) => pending.results[id]!) });
    return this.afterTools(run, transcript, actor, control);
  }

  // --------------------------------------------------------------- review
  private async toReview(run: AgentRun, report: NonNullable<ToolControl['finishPass']>): Promise<StepOutcome> {
    if (!run.acceptance.length) await this.store.updateRun(run.id, { acceptance: [{ id: 'C1', text: run.goal, status: 'unverified' }] });
    await this.store.event(run.id, 'note', `Worker pass finished: ${report.summary.slice(0, 160)}`, report, 'worker');
    await this.store.setStatus(run.id, 'reviewing', { current_action: 'Reviewer verifying the result' }, ['working', 'awaiting_approval', 'awaiting_input']);
    return { next: 'now' };
  }

  private async applyReview(run: AgentRun, review: ReviewResult): Promise<StepOutcome> {
    const byId = new Map(review.criteria.map((c) => [c.id, c]));
    const acceptance = run.acceptance.map((c) => {
      const graded = byId.get(c.id);
      return graded ? { ...c, status: graded.status, evidence: graded.evidence } : c;
    });
    await this.store.updateRun(run.id, { acceptance, last_review: review });
    await this.store.event(run.id, 'review', `Round ${review.round} review: ${review.verdict} — ${review.summary.slice(0, 200)}`, review, 'reviewer');

    if (review.verdict === 'pass') {
      await this.store.setStatus(run.id, 'reporting', { current_action: 'Writing the final report', blocker: null }, ['reviewing', 'awaiting_approval']);
      return { next: 'now' };
    }
    if (review.verdict === 'blocked') {
      await this.store.updateRun(run.id, { round: run.round + 1 });
      await this.store.addMessage(run.id, 'jarvis', review.question ?? review.summary);
      return this.block({ ...run, round: run.round + 1 }, review.question ?? review.summary, 'working');
    }
    if (run.round >= run.limits.max_rounds) {
      await this.store.updateRun(run.id, { blocker: `Round limit reached (${run.limits.max_rounds}) with gaps remaining.` });
      await this.store.setStatus(run.id, 'reporting', { current_action: 'Writing the final report' }, ['reviewing', 'awaiting_approval']);
      return { next: 'now' };
    }
    const next = run.round + 1;
    await this.store.addTasks(run.id, review.next_tasks, 'review', next);
    await this.store.updateRun(run.id, { round: next });
    await this.store.setStatus(run.id, 'working', { current_action: `Starting round ${next}` }, ['reviewing', 'awaiting_approval']);
    await this.store.event(run.id, 'decision', `Gaps remain; sending ${review.next_tasks.length} improvement task(s) back to the worker for round ${next}`, null, 'reviewer');
    return { next: 'now' };
  }

  // ---------------------------------------------------------------- report
  private async report(run: AgentRun): Promise<StepOutcome> {
    const outcome: RunStatus = run.last_review?.verdict === 'pass' ? 'succeeded' : 'limit_reached';
    const report = await this.buildReport(run, outcome);
    await this.store.setStatus(run.id, outcome, { report, current_action: null }, ['reporting']);
    await this.store.event(run.id, 'report', `Final report: ${report.summary.slice(0, 200)}`, report);
    await this.store.addMessage(run.id, 'jarvis', report.summary);
    const latest = (await this.store.getRun(run.id))!;
    await notifyOwner(this.env, this.store, latest, outcome === 'succeeded' ? 'finished' : 'failed', report.summary);
    return { next: 'idle' };
  }

  async buildReport(run: AgentRun, outcome: RunStatus): Promise<RunReport> {
    const [tasks, ledger, messages] = await Promise.all([
      this.store.listTasks(run.id),
      this.store.ledger(run.id, LEDGER_TYPES),
      this.store.listMessages(run.id),
    ]);
    try {
      const provider = this.providers(this.env, 'reporter');
      const result = await provider.turn({
        role: 'reporter',
        system: REPORTER_SYSTEM,
        messages: [{ role: 'user', content: reporterPrompt(run, outcome, tasks, ledger, messages) }],
        effort: 'medium',
        maxTokens: 8000,
        outputSchema: REPORT_SCHEMA as unknown as Record<string, unknown>,
      });
      await this.recordUsage(run, result, 'reporter');
      const parsed = parseJson<Omit<RunReport, 'outcome' | 'generated_by'>>(result.text);
      if (parsed?.summary) return { ...parsed, outcome, generated_by: 'model' };
    } catch (err) {
      log.warn('agent report fell back to ledger', { run_id: run.id, ...errorFields(err) });
    }
    return ledgerReport(run, outcome, tasks, ledger);
  }

  // ------------------------------------------------------------- helpers
  private async block(run: AgentRun, question: string, resumeTo: RunStatus): Promise<StepOutcome> {
    await this.store.setStatus(run.id, 'awaiting_input', { blocker: question, paused_from: resumeTo, current_action: 'Waiting for your reply' });
    const latest = (await this.store.getRun(run.id))!;
    await notifyOwner(this.env, this.store, latest, 'input_needed', question);
    return { next: 'idle' };
  }

  private async recordUsage(run: AgentRun, result: TurnResult, actor: string): Promise<AgentRun> {
    const current = (await this.store.getRun(run.id)) ?? run;
    const usage = addUsage(current.usage, result.usage);
    await this.store.updateRun(run.id, { usage });
    await this.store.event(run.id, 'usage', `${actor} call on ${result.model}: $${result.usage.cost_usd.toFixed(4)}`, {
      model: result.model,
      fallback: result.servedByFallback ?? false,
      ...result.usage,
    }, actor);
    return { ...current, usage };
  }

  async handleFailure(run: AgentRun, err: unknown): Promise<StepOutcome> {
    const attempts = run.attempts + 1;
    if (err instanceof ProviderError) {
      if (err.retryable) {
        const delayMs = err.retryAfterMs ?? Math.min(15_000 * 2 ** (attempts - 1), 10 * 60_000);
        await this.store.updateRun(run.id, {
          attempts,
          next_step_at: new Date(Date.now() + delayMs).toISOString(),
          current_action: `${err.message} Next attempt in ${Math.round(delayMs / 1000)}s.`,
        });
        await this.store.event(run.id, 'error', err.message, { kind: err.kind, attempt: attempts, retry_in_ms: delayMs });
        return { next: 'later', delayMs };
      }
      // Configuration, auth, billing or a rejected request: the owner fixes it and resumes.
      await this.store.event(run.id, 'error', err.message, { kind: err.kind });
      return this.block(run, err.message, run.status);
    }
    log.error('agent step failed', { run_id: run.id, attempts, ...errorFields(err) });
    const message = err instanceof Error ? err.message : String(err);
    await this.store.event(run.id, 'error', `Step failed: ${message.slice(0, 300)}`, { attempt: attempts });
    if (attempts >= MAX_ATTEMPTS) {
      const fresh = (await this.store.getRun(run.id)) ?? run;
      const report = await this.buildReport({ ...fresh, blocker: message }, 'failed').catch(() => ledgerReport(fresh, 'failed', [], []));
      await this.store.setStatus(run.id, 'failed', { error: message, attempts, report, current_action: null });
      const latest = (await this.store.getRun(run.id))!;
      await notifyOwner(this.env, this.store, latest, 'failed', message);
      return { next: 'idle' };
    }
    const delayMs = Math.min(10_000 * 2 ** (attempts - 1), 5 * 60_000);
    await this.store.updateRun(run.id, { attempts, next_step_at: new Date(Date.now() + delayMs).toISOString() });
    return { next: 'later', delayMs };
  }
}

/** After an approval decision the run continues from where it paused. */
async function resumeAfterApprovals(store: AgentStore, run: AgentRun): Promise<StepOutcome> {
  const pending = await store.listApprovals(run.id);
  if (pending.some((a) => a.status === 'pending')) return { next: 'idle' };
  const resumeTo = run.paused_from && ACTIVE_STATUSES.includes(run.paused_from) ? run.paused_from : 'working';
  await store.setStatus(run.id, resumeTo, { paused_from: null, current_action: 'Resuming after your decision' }, ['awaiting_approval']);
  return { next: 'now' };
}

/** Builds a report from recorded facts only; used when no model is available. */
export function ledgerReport(run: AgentRun, outcome: RunStatus, tasks: AgentTask[], ledger: AgentEvent[]): RunReport {
  const done = tasks.filter((t) => t.status === 'done');
  const open = tasks.filter((t) => t.status !== 'done' && t.status !== 'skipped');
  return {
    outcome,
    summary: `${outcome.replace(/_/g, ' ')} after ${run.round} round(s): ${done.length}/${tasks.length} task(s) done.${run.blocker ? ` ${run.blocker}` : ''}`,
    changed: ledger.filter((e) => e.type === 'commit' || e.type === 'change').map((e) => e.title),
    shipped: ledger.filter((e) => e.type === 'deploy').map((e) => e.title),
    verification: [
      ...ledger.filter((e) => e.type === 'check').map((e) => e.title),
      ...run.acceptance.map((c) => `${c.id} ${c.status}: ${c.text}${c.evidence ? ` — ${c.evidence}` : ''}`),
    ],
    remaining_issues: [...open.map((t) => `${t.title} (${t.status})`), ...run.acceptance.filter((c) => c.status !== 'pass').map((c) => `${c.id} not passing: ${c.text}`)],
    next_improvements: run.last_review?.next_tasks.map((t) => t.title) ?? [],
    generated_by: 'ledger',
  };
}

function toolResult(id: string, content: string, isError?: boolean): Anthropic.Beta.BetaToolResultBlockParam {
  return { type: 'tool_result', tool_use_id: id, content: content || '(empty)', ...(isError ? { is_error: true } : {}) };
}

/** Adds text to the trailing user message (the only part of history not yet answered). */
function appendToTail(messages: Anthropic.Beta.BetaMessageParam[], text: string): void {
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user') {
    messages.push({ role: 'user', content: text });
    return;
  }
  const blocks: Anthropic.Beta.BetaContentBlockParam[] =
    typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : [...(last.content ?? [])];
  blocks.push({ type: 'text', text });
  last.content = blocks;
}

function addUsage(a: AgentRun['usage'], b: UsageDelta): AgentRun['usage'] {
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    cache_read_tokens: a.cache_read_tokens + b.cache_read_tokens,
    cache_write_tokens: a.cache_write_tokens + b.cache_write_tokens,
    web_searches: a.web_searches + b.web_searches,
    model_calls: a.model_calls + 1,
    cost_usd: Math.round((a.cost_usd + b.cost_usd) * 1e6) / 1e6,
  };
}

function parseJson<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]) as T;
    } catch {
      return null;
    }
  }
}

/** File bodies are kept out of the live log; the commit event records paths. */
function redactLarge(input: unknown): unknown {
  if (!input || typeof input !== 'object') return input;
  const copy = { ...(input as Record<string, unknown>) };
  if (Array.isArray(copy.files)) {
    copy.files = (copy.files as Array<{ path: string; content?: string }>).map((f) => ({ path: f.path, bytes: f.content?.length ?? 0 }));
  }
  if (typeof copy.body === 'string' && copy.body.length > 1500) copy.body = `${copy.body.slice(0, 1500)}…`;
  return copy;
}
