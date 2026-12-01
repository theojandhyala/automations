import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import worker from '../src/index';
import schema from '../migrations/0004_agent_runs.sql?raw';
import { stepRun, type StepOutcome } from '../src/agent/engine';
import { cancelRun, createRun, decideApproval, pauseRun, postMessage, resumeRun } from '../src/agent/control';
import { AgentStore } from '../src/agent/store';
import { CONTROL_TOOLS } from '../src/agent/tools/control';
import { ProviderError, type ModelProvider, type ModelRole, type TurnRequest, type TurnResult } from '../src/agent/providers';
import type { AgentTool, AnyTool } from '../src/agent/tools/types';
import type { AgentEnv } from '../src/agent/types';
import { apiRequest, authRoute, stubFetch } from './helpers';

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_OPERATIONS_DB: D1Database;
    }
  }
}

const db = env.TEST_OPERATIONS_DB;
const agentEnv = { ...env, OPERATIONS_DB: db } as unknown as AgentEnv;
const store = new AgentStore(db);

beforeAll(async () => {
  const statements = schema.replace(/^--.*$/gm, '').split(';').map((s) => s.trim()).filter(Boolean);
  for (const sql of statements) await db.prepare(sql).run();
});
beforeEach(async () => {
  await db.batch(['agent_transcripts', 'agent_approvals', 'agent_events', 'agent_tasks', 'agent_messages', 'agent_runs'].map((t) => db.prepare(`DELETE FROM ${t}`)));
});
afterEach(() => vi.unstubAllGlobals());

// ------------------------------------------------------------ fake model

type Script = (req: TurnRequest) => TurnResult | Promise<TurnResult>;
let toolSeq = 0;

function usage(cost = 0.01) {
  return { input_tokens: 100, output_tokens: 50, cache_read_tokens: 0, cache_write_tokens: 0, web_searches: 0, cost_usd: cost };
}
function text(t: string, cost?: number): TurnResult {
  return { content: [{ type: 'text', text: t }], stopReason: 'end_turn', toolCalls: [], text: t, usage: usage(cost), model: 'claude-opus-5-5' };
}
function calls(...list: Array<[string, Record<string, unknown>]>): TurnResult {
  const toolCalls = list.map(([name, input]) => ({ id: `toolu_${++toolSeq}`, name, input }));
  return {
    content: toolCalls.map((c) => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.input })),
    stopReason: 'tool_use',
    toolCalls,
    text: '',
    usage: usage(),
    model: 'claude-opus-5-5',
  };
}

class ScriptedProviders {
  seen: Array<{ role: ModelRole; req: TurnRequest }> = [];
  constructor(private scripts: Partial<Record<ModelRole, Script[]>>) {}
  factory = (_env: AgentEnv, role: ModelRole): ModelProvider => ({
    id: 'fake',
    model: 'claude-opus-5-5',
    supportsTools: true,
    turn: async (req) => {
      this.seen.push({ role, req: structuredClone(req) });
      const next = this.scripts[role]?.shift();
      if (!next) throw new Error(`no scripted ${role} turn left`);
      return next(req);
    },
  });
}

const plan = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    title: 'Update Slope 26 build notes',
    plan_summary: 'Add Build 51 notes and verify CI.',
    project_slug: 'slope26',
    acceptance_criteria: ['docs/BUILD-51.md exists on the branch', 'CI passes on the branch'],
    tasks: [
      { title: 'Write notes', detail: 'Create docs/BUILD-51.md' },
      { title: 'Verify CI', detail: 'Run the check workflow' },
    ],
    question: null,
    ...extra,
  });

/** A fake repository write that records a commit, plus a gated deploy. */
const fakeCommit: AgentTool<{ path: string }> = {
  spec: { name: 'fake_commit', description: 'commit', input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
  roles: ['worker'],
  schema: z.object({ path: z.string() }),
  describe: (i) => `Committing ${i.path}`,
  run: async (i) => ({ content: `committed ${i.path} at abc1234`, audit: [{ type: 'commit', title: `jarvis/notes abc1234: ${i.path}`, data: { sha: 'abc1234' } }] }),
};
let deployed = 0;
const fakeDeploy: AgentTool<{ target: string }> = {
  spec: { name: 'fake_deploy', description: 'deploy', input_schema: { type: 'object', properties: { target: { type: 'string' } }, required: ['target'] } },
  roles: ['worker'],
  schema: z.object({ target: z.string() }),
  describe: (i) => `Deploying ${i.target}`,
  gate: (i) => ({ category: 'deploy', summary: `Deploy ${i.target}` }),
  run: async (i) => {
    deployed += 1;
    return { content: `deployed ${i.target}`, audit: [{ type: 'deploy', title: `Deployed ${i.target}` }] };
  },
};
const TOOLS: AnyTool[] = [...CONTROL_TOOLS, fakeCommit, fakeDeploy];

async function drive(runId: string, providers: ScriptedProviders, maxSteps = 40): Promise<StepOutcome> {
  let outcome: StepOutcome = { next: 'now' };
  for (let i = 0; i < maxSteps && outcome.next === 'now'; i++) {
    outcome = await stepRun(agentEnv, runId, { providers: providers.factory, tools: TOOLS });
  }
  return outcome;
}

async function taskId(runId: string, index: number) {
  return (await store.listTasks(runId))[index]!.id;
}

// ------------------------------------------------------------------ tests

describe('agent engine: act → verify → improve', () => {
  it('plans, works, reviews, loops on gaps, then passes and reports with verified evidence', async () => {
    const run = await createRun(agentEnv, { goal: 'Add Build 51 notes to Slope 26', project_slug: 'slope26' });
    let tasks: string[] = [];
    const providers = new ScriptedProviders({
      planner: [() => text(plan())],
      worker: [
        async () => {
          tasks = (await store.listTasks(run.id)).map((t) => t.id);
          return calls(['update_plan', { start: tasks[0] }]);
        },
        () => calls(['fake_commit', { path: 'docs/BUILD-51.md' }]),
        () => calls(['update_plan', { complete: [{ id: tasks[0], result: 'abc1234' }] }], ['finish_pass', { summary: 'Notes written', changes: ['docs/BUILD-51.md'], evidence: ['abc1234'], open_issues: ['CI not run'] }]),
        // round 2
        () => calls(['fake_commit', { path: '.github/ci-fix' }]),
        () => calls(['finish_pass', { summary: 'CI verified', changes: [], evidence: ['CI green'], open_issues: [] }]),
      ],
      reviewer: [
        () => calls(['submit_review', {
          verdict: 'gaps',
          summary: 'Notes exist but CI was never run.',
          criteria: [{ id: 'C1', status: 'pass', evidence: 'file at abc1234' }, { id: 'C2', status: 'fail', evidence: 'no CI run' }],
          next_tasks: [{ title: 'Run CI on the branch', detail: 'Dispatch ci.yml on jarvis/notes and read the result' }],
        }]),
        () => calls(['submit_review', {
          verdict: 'pass',
          summary: 'All criteria verified.',
          criteria: [{ id: 'C1', status: 'pass', evidence: 'file at abc1234' }, { id: 'C2', status: 'pass', evidence: 'CI run 42 success' }],
          next_tasks: [],
        }]),
      ],
      reporter: [() => text(JSON.stringify({ summary: 'Build 51 notes added and CI verified.', changed: ['docs/BUILD-51.md'], shipped: [], verification: ['CI run 42 success'], remaining_issues: [], next_improvements: ['Open a PR'] }))],
    });

    const outcome = await drive(run.id, providers);
    expect(outcome.next).toBe('idle');
    const done = (await store.getRun(run.id))!;
    expect(done.status).toBe('succeeded');
    expect(done.round).toBe(2);
    expect(done.acceptance.map((c) => c.status)).toEqual(['pass', 'pass']);
    expect(done.report?.generated_by).toBe('model');
    expect(done.report?.summary).toContain('Build 51');
    // Usage is summed across planner, 5 worker turns, 2 reviews and the report.
    expect(done.usage.model_calls).toBe(9);
    expect(done.usage.cost_usd).toBeCloseTo(0.09, 5);

    const allTasks = await store.listTasks(run.id);
    expect(allTasks.map((t) => [t.origin, t.status])).toEqual([['plan', 'done'], ['plan', 'pending'], ['review', 'pending']]);
    expect(allTasks[2]!.round).toBe(2);
    const ledger = await store.ledger(run.id, ['commit']);
    expect(ledger).toHaveLength(2);

    // The round-2 worker started a fresh, bounded transcript seeded with the reviewer's gaps.
    const round2 = providers.seen.filter((s) => s.role === 'worker')[3]!.req;
    expect(round2.messages).toHaveLength(1);
    expect(JSON.stringify(round2.messages[0])).toContain('Run CI on the branch');
    // The reviewer is shown the tool ledger, not just the worker's claims.
    const review1 = providers.seen.find((s) => s.role === 'reviewer')!.req;
    expect(JSON.stringify(review1.messages[0])).toContain('jarvis/notes abc1234');
    expect(review1.tools?.map((t) => t.name)).not.toContain('fake_commit');
  });

  it('pauses on a gated call, executes only after approval, and reports a decline to the model', async () => {
    deployed = 0;
    const run = await createRun(agentEnv, { goal: 'Ship it', project_slug: 'jarvis' });
    const providers = new ScriptedProviders({
      planner: [() => text(plan())],
      worker: [
        () => calls(['fake_deploy', { target: 'production' }], ['fake_commit', { path: 'a.md' }]),
        (req) => {
          const results = JSON.stringify(req.messages.at(-1));
          expect(results).toContain('deployed production');
          expect(results).toContain('committed a.md');
          return calls(['fake_deploy', { target: 'production-again' }]);
        },
        (req) => {
          expect(JSON.stringify(req.messages.at(-1))).toContain('The owner declined');
          return calls(['finish_pass', { summary: 'done', changes: [], evidence: [], open_issues: [] }]);
        },
      ],
      reviewer: [() => calls(['ask_owner', { question: 'Which environment?' }])],
    });

    expect((await drive(run.id, providers)).next).toBe('idle');
    let current = (await store.getRun(run.id))!;
    expect(current.status).toBe('awaiting_approval');
    expect(deployed).toBe(0);
    const [approval] = await store.listApprovals(run.id);
    expect(approval).toMatchObject({ status: 'pending', category: 'deploy', summary: 'Deploy production' });
    // Stepping again without a decision does nothing.
    expect((await stepRun(agentEnv, run.id, { providers: providers.factory, tools: TOOLS })).next).toBe('idle');

    await decideApproval(agentEnv, run.id, approval!.id, 'approved', undefined);
    await drive(run.id, providers);
    expect(deployed).toBe(1);
    current = (await store.getRun(run.id))!;
    expect(current.status).toBe('awaiting_approval');

    const second = (await store.listApprovals(run.id)).find((a) => a.status === 'pending')!;
    await decideApproval(agentEnv, run.id, second.id, 'rejected', 'not today');
    await drive(run.id, providers);
    expect(deployed).toBe(1);
    current = (await store.getRun(run.id))!;
    expect(current.status).toBe('awaiting_input');
    expect(current.blocker).toBe('Which environment?');
    await expect(decideApproval(agentEnv, run.id, second.id, 'approved', undefined)).rejects.toThrow(/already decided/);
  });

  it('delivers owner messages sent mid-run into the next model turn and resumes a run waiting for input', async () => {
    const run = await createRun(agentEnv, { goal: 'Tidy README', project_slug: 'cast' });
    const providers = new ScriptedProviders({
      planner: [() => text(plan({ question: 'Which README section?' }))],
      worker: [
        (req) => {
          expect(JSON.stringify(req.messages[0])).toContain('The install section please');
          return calls(['note', { text: 'starting' }]);
        },
        (req) => {
          expect(JSON.stringify(req.messages.at(-1))).toContain('Owner message');
          expect(JSON.stringify(req.messages.at(-1))).toContain('also fix typos');
          return calls(['finish_pass', { summary: 'Pass done', changes: [], evidence: [], open_issues: [] }]);
        },
      ],
      reviewer: [() => calls(['submit_review', { verdict: 'pass', summary: 'All good', criteria: [{ id: 'C1', status: 'pass', evidence: 'x' }, { id: 'C2', status: 'pass', evidence: 'y' }], next_tasks: [] }])],
      reporter: [() => { throw new ProviderError('rate_limited', 'busy'); }],
    });
    await drive(run.id, providers);
    expect((await store.getRun(run.id))!.status).toBe('awaiting_input');

    await postMessage(agentEnv, run.id, 'The install section please');
    expect((await store.getRun(run.id))!.status).toBe('working');
    // One worker turn, then the owner adds direction while the run is active.
    await stepRun(agentEnv, run.id, { providers: providers.factory, tools: TOOLS });
    await postMessage(agentEnv, run.id, 'also fix typos');
    await drive(run.id, providers);

    const done = (await store.getRun(run.id))!;
    expect(done.status).toBe('succeeded');
    // The reporter was unavailable, so the report comes from the ledger only.
    expect(done.report?.generated_by).toBe('ledger');
    const thread = await store.listMessages(run.id);
    expect(thread.filter((m) => m.author === 'owner').every((m) => m.consumed_at)).toBe(true);
  });
});

describe('agent engine: resilience and limits', () => {
  it('backs off on rate limits without failing, and resets after a success', async () => {
    const run = await createRun(agentEnv, { goal: 'Anything at all', project_slug: null });
    const providers = new ScriptedProviders({
      planner: [() => { throw new ProviderError('rate_limited', 'Rate limited', 30_000); }, () => text(plan())],
    });
    await stepRun(agentEnv, run.id, { providers: providers.factory, tools: TOOLS }); // queued → planning
    const outcome = await stepRun(agentEnv, run.id, { providers: providers.factory, tools: TOOLS });
    expect(outcome).toEqual({ next: 'later', delayMs: 30_000 });
    let current = (await store.getRun(run.id))!;
    expect(current.status).toBe('planning');
    expect(current.attempts).toBe(1);
    await stepRun(agentEnv, run.id, { providers: providers.factory, tools: TOOLS });
    current = (await store.getRun(run.id))!;
    expect(current.status).toBe('working');
    expect(current.attempts).toBe(0);
  });

  it('blocks honestly when Claude is not configured, and resumes after the owner replies', async () => {
    const run = await createRun(agentEnv, { goal: 'Check the Cast site', project_slug: 'cast' });
    await stepRun(agentEnv, run.id); // queued → planning, default provider factory
    await stepRun(agentEnv, run.id);
    const blocked = (await store.getRun(run.id))!;
    expect(blocked.status).toBe('awaiting_input');
    expect(blocked.blocker).toMatch(/ANTHROPIC_API_KEY/);
    const resumed = await resumeRun(agentEnv, run.id);
    expect(resumed.status).toBe('planning');
  });

  it('stops at the cost limit and reports from the ledger', async () => {
    const run = await createRun(agentEnv, { goal: 'Expensive work', project_slug: 'deadset', limits: { max_cost_usd: 0.5 } });
    const providers = new ScriptedProviders({
      planner: [() => text(plan(), 0.6)],
      reporter: [() => { throw new ProviderError('overloaded', 'down'); }],
    });
    await drive(run.id, providers);
    const done = (await store.getRun(run.id))!;
    expect(done.status).toBe('limit_reached');
    expect(done.blocker).toMatch(/Cost limit/);
    expect(done.report?.remaining_issues.length).toBeGreaterThan(0);
  });

  it('stops after the round limit with gaps remaining', async () => {
    const run = await createRun(agentEnv, { goal: 'Never satisfied', project_slug: 'reclaim', limits: { max_rounds: 1 } });
    const gaps = () => calls(['submit_review', { verdict: 'gaps', summary: 'nope', criteria: [{ id: 'C1', status: 'fail', evidence: '-' }, { id: 'C2', status: 'fail', evidence: '-' }], next_tasks: [{ title: 'more', detail: 'more' }] }]);
    const providers = new ScriptedProviders({
      planner: [() => text(plan())],
      worker: [() => text('I did a thing.')],
      reviewer: [gaps],
      reporter: [() => text(JSON.stringify({ summary: 'Stopped at the round limit.', changed: [], shipped: [], verification: [], remaining_issues: ['C1', 'C2'], next_improvements: [] }))],
    });
    await drive(run.id, providers);
    const done = (await store.getRun(run.id))!;
    expect(done.status).toBe('limit_reached');
    expect(done.blocker).toMatch(/Round limit/);
  });

  it('rejects inconsistent reviews so a "pass" always means every criterion passed', async () => {
    const run = await createRun(agentEnv, { goal: 'Strict review', project_slug: 'lifescore' });
    const providers = new ScriptedProviders({
      planner: [() => text(plan())],
      worker: [() => calls(['finish_pass', { summary: 'Pass done', changes: [], evidence: [], open_issues: [] }])],
      reviewer: [
        () => calls(['submit_review', { verdict: 'pass', summary: 'looks fine', criteria: [{ id: 'C1', status: 'pass', evidence: 'x' }, { id: 'C2', status: 'fail', evidence: 'y' }], next_tasks: [] }]),
        (req) => {
          expect(JSON.stringify(req.messages.at(-1))).toContain('inconsistent');
          return calls(['submit_review', { verdict: 'blocked', summary: 'needs owner', criteria: [{ id: 'C1', status: 'pass', evidence: 'x' }, { id: 'C2', status: 'fail', evidence: 'y' }], next_tasks: [], question: 'Grant CI access?' }]);
        },
      ],
    });
    await drive(run.id, providers);
    const current = (await store.getRun(run.id))!;
    expect(current.status).toBe('awaiting_input');
    expect(current.round).toBe(2);
    expect(current.last_review?.verdict).toBe('blocked');
  });

  it('pause, resume and cancel are honoured by the step loop', async () => {
    const run = await createRun(agentEnv, { goal: 'Pausable', project_slug: 'jarvis' });
    await pauseRun(agentEnv, run.id);
    expect((await stepRun(agentEnv, run.id)).next).toBe('idle');
    expect((await store.getRun(run.id))!.status).toBe('paused');
    const resumed = await resumeRun(agentEnv, run.id);
    expect(resumed.status).toBe('queued');
    const cancelled = await cancelRun(agentEnv, run.id);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.report?.outcome).toBe('cancelled');
    expect((await stepRun(agentEnv, run.id)).next).toBe('idle');
    // A message on a finished run reopens it for another round.
    const reopened = await postMessage(agentEnv, run.id, 'Actually, try again');
    expect(reopened.status).toBe('queued');
  });
});

describe('agent API', () => {
  async function call(req: Request, bindings: AgentEnv = agentEnv): Promise<Response> {
    const ctx = createExecutionContext();
    const res = await worker.fetch(req, bindings as never, ctx);
    await waitOnExecutionContext(ctx);
    return res;
  }

  it('is owner-only', async () => {
    stubFetch([authRoute]);
    expect((await call(apiRequest('/agent/runs', { token: null }))).status).toBe(401);
  });

  it('creates a run, lists it, returns a live snapshot and accepts messages', async () => {
    stubFetch([authRoute]);
    const created = await call(apiRequest('/agent/runs', { method: 'POST', body: JSON.stringify({ goal: 'Update Slope 26', project_slug: 'slope26' }) }));
    expect(created.status).toBe(201);
    const { run } = (await created.json()) as { run: { id: string; status: string } };
    expect(run.status).toBe('queued');

    const list = (await (await call(apiRequest('/agent/runs'))).json()) as { runs: Array<{ id: string }> };
    expect(list.runs.map((r) => r.id)).toContain(run.id);

    const live = (await (await call(apiRequest(`/agent/runs/${run.id}/live?after=0&wait=0`))).json()) as { events: Array<{ seq: number }>; messages: unknown[] };
    expect(live.events.length).toBeGreaterThan(0);
    expect(live.messages).toHaveLength(1);

    const msg = await call(apiRequest(`/agent/runs/${run.id}/messages`, { method: 'POST', body: JSON.stringify({ body: 'Also bump the build number' }) }));
    expect(msg.status).toBe(200);
    expect((await call(apiRequest('/agent/runs', { method: 'POST', body: JSON.stringify({ goal: 'x' }) }))).status).toBe(400);
    expect((await call(apiRequest('/agent/runs', { method: 'POST', body: JSON.stringify({ goal: 'Hello there', project_slug: 'nope' }) }))).status).toBe(400);
  });

  it('reports configuration without exposing secret values', async () => {
    stubFetch([authRoute]);
    const res = await call(apiRequest('/agent/status'), { ...agentEnv, ANTHROPIC_API_KEY: 'sk-ant-secret' } as AgentEnv);
    const body = await res.text();
    expect(body).not.toContain('sk-ant-secret');
    expect(JSON.parse(body)).toMatchObject({ claude: true, github: false, storage: true });
  });
});
