import { z } from 'zod';
import type { AgentTool } from './types';

/**
 * Tools that steer the run itself rather than touch the outside world. Their
 * effects are applied by the engine (plan and status changes) so every one of
 * them shows up in the live view and the audit trail.
 */

export const updatePlan: AgentTool<{
  start?: string;
  complete?: Array<{ id: string; result: string }>;
  block?: Array<{ id: string; reason: string }>;
  add?: Array<{ title: string; detail?: string }>;
}> = {
  spec: {
    name: 'update_plan',
    description:
      'Keep the visible task queue truthful: mark the task you are starting, complete tasks with a one-line verified result, block tasks with a reason, ' +
      'or add newly discovered tasks. Call it whenever task state changes.',
    input_schema: {
      type: 'object',
      properties: {
        start: { type: 'string', description: 'Task id now in progress' },
        complete: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string' }, result: { type: 'string' } }, required: ['id', 'result'] },
        },
        block: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string' }, reason: { type: 'string' } }, required: ['id', 'reason'] },
        },
        add: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' }, detail: { type: 'string' } }, required: ['title'] },
        },
      },
    },
  },
  roles: ['worker'],
  schema: z.object({
    start: z.string().optional(),
    complete: z.array(z.object({ id: z.string(), result: z.string().max(1000) })).optional(),
    block: z.array(z.object({ id: z.string(), reason: z.string().max(1000) })).optional(),
    add: z.array(z.object({ title: z.string().min(2).max(200), detail: z.string().max(2000).optional() })).max(10).optional(),
  }),
  describe: () => 'Updating the task queue',
  async run(i, { store, run }) {
    const tasks = await store.listTasks(run.id);
    const known = new Set(tasks.map((t) => t.id));
    const unknown = [i.start, ...(i.complete ?? []).map((c) => c.id), ...(i.block ?? []).map((b) => b.id)].filter(
      (id): id is string => Boolean(id) && !known.has(id!),
    );
    if (unknown.length) return { content: `Unknown task id(s): ${unknown.join(', ')}. Current ids:\n${tasks.map((t) => `${t.id} ${t.title}`).join('\n')}`, isError: true };
    if (i.start) {
      for (const t of tasks) if (t.status === 'in_progress' && t.id !== i.start) await store.updateTask(run.id, t.id, 'pending');
      await store.updateTask(run.id, i.start, 'in_progress');
    }
    for (const c of i.complete ?? []) await store.updateTask(run.id, c.id, 'done', c.result);
    for (const b of i.block ?? []) await store.updateTask(run.id, b.id, 'blocked', b.reason);
    const added = await store.addTasks(run.id, i.add ?? [], 'worker', run.round);
    const changes = [
      i.start && `started ${i.start}`,
      i.complete?.length && `completed ${i.complete.length}`,
      i.block?.length && `blocked ${i.block.length}`,
      added.length && `added ${added.length}`,
    ].filter(Boolean);
    return {
      content: `Plan updated (${changes.join(', ') || 'no change'}).${added.length ? `\nNew task ids: ${added.map((t) => `${t.id} ${t.title}`).join('; ')}` : ''}`,
      audit: [{ type: 'plan', title: `Plan: ${changes.join(', ') || 'no change'}`, data: i }],
    };
  },
};

export const note: AgentTool<{ text: string }> = {
  spec: {
    name: 'note',
    description: 'Record a short decision, finding or progress note in the live log (what you decided and why).',
    input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ text: z.string().min(1).max(2000) }),
  describe: (i) => i.text.slice(0, 120),
  async run(i) {
    return { content: 'Noted.', audit: [{ type: 'decision', title: i.text.slice(0, 200), data: { text: i.text } }] };
  },
};

export const askOwner: AgentTool<{ question: string }> = {
  spec: {
    name: 'ask_owner',
    description:
      'Pause the run and ask the owner ONE focused question. Only for genuine blockers: a missing decision, credential, access or fact that ' +
      'you cannot obtain or safely assume. Not for approvals of risky tool calls (those are requested automatically).',
    input_schema: { type: 'object', properties: { question: { type: 'string' } }, required: ['question'] },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ question: z.string().min(5).max(2000) }),
  describe: (i) => `Asking the owner: ${i.question.slice(0, 120)}`,
  async run(i) {
    return { content: 'Question sent to the owner. The run is paused until they reply.', control: { askOwner: i.question } };
  },
};

export const finishPass: AgentTool<{ summary: string; changes: string[]; evidence: string[]; open_issues: string[] }> = {
  spec: {
    name: 'finish_pass',
    description:
      'End this execution pass and hand over to the independent reviewer. Report only what you verified: real commits/PRs/check results as evidence, ' +
      'and anything unfinished or uncertain as open issues. Never claim work you did not observe succeed.',
    input_schema: {
      type: 'object',
      properties: {
        summary: { type: 'string' },
        changes: { type: 'array', items: { type: 'string' } },
        evidence: { type: 'array', items: { type: 'string' } },
        open_issues: { type: 'array', items: { type: 'string' } },
      },
      required: ['summary', 'changes', 'evidence', 'open_issues'],
    },
  },
  roles: ['worker'],
  schema: z.object({
    summary: z.string().min(3).max(4000),
    changes: z.array(z.string().max(500)).max(50),
    evidence: z.array(z.string().max(500)).max(50),
    open_issues: z.array(z.string().max(500)).max(50),
  }),
  describe: () => 'Finishing the pass and handing over to the reviewer',
  async run(i) {
    return {
      content: 'Pass finished; the reviewer will now verify the result independently.',
      audit: [{ type: 'note', title: `Worker pass finished: ${i.summary.slice(0, 160)}`, data: i }],
      control: { finishPass: i },
    };
  },
};

export const submitReview: AgentTool<{
  verdict: 'pass' | 'gaps' | 'blocked';
  summary: string;
  criteria: Array<{ id: string; status: 'pass' | 'fail'; evidence: string }>;
  next_tasks: Array<{ title: string; detail: string }>;
  question?: string;
}> = {
  spec: {
    name: 'submit_review',
    description:
      'Submit the verdict for this round. Grade EVERY acceptance criterion by id with concrete evidence you observed (file contents, commit, CI result, live URL output). ' +
      'verdict "pass" only if every criterion passes; "gaps" with specific next_tasks for the worker otherwise; "blocked" with a question when only the owner can unblock it.',
    input_schema: {
      type: 'object',
      properties: {
        verdict: { type: 'string', enum: ['pass', 'gaps', 'blocked'] },
        summary: { type: 'string' },
        criteria: {
          type: 'array',
          items: {
            type: 'object',
            properties: { id: { type: 'string' }, status: { type: 'string', enum: ['pass', 'fail'] }, evidence: { type: 'string' } },
            required: ['id', 'status', 'evidence'],
          },
        },
        next_tasks: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' }, detail: { type: 'string' } }, required: ['title', 'detail'] },
        },
        question: { type: 'string' },
      },
      required: ['verdict', 'summary', 'criteria', 'next_tasks'],
    },
  },
  roles: ['reviewer'],
  schema: z.object({
    verdict: z.enum(['pass', 'gaps', 'blocked']),
    summary: z.string().min(3).max(4000),
    criteria: z.array(z.object({ id: z.string(), status: z.enum(['pass', 'fail']), evidence: z.string().max(1500) })).max(40),
    next_tasks: z.array(z.object({ title: z.string().min(2).max(200), detail: z.string().max(2000) })).max(12),
    question: z.string().max(2000).optional(),
  }),
  describe: (i) => `Review verdict: ${i.verdict}`,
  async run(i, { run }) {
    const ids = new Set(run.acceptance.map((c) => c.id));
    const graded = new Set(i.criteria.map((c) => c.id));
    const missing = [...ids].filter((id) => !graded.has(id));
    if (missing.length) return { content: `Grade every criterion. Missing: ${missing.join(', ')}.`, isError: true };
    const failing = i.criteria.filter((c) => c.status === 'fail');
    if (i.verdict === 'pass' && failing.length) {
      return { content: `Verdict "pass" is inconsistent with failing criteria ${failing.map((c) => c.id).join(', ')}.`, isError: true };
    }
    if (i.verdict === 'gaps' && !i.next_tasks.length) return { content: 'A "gaps" verdict needs at least one concrete next task.', isError: true };
    if (i.verdict === 'blocked' && !i.question) return { content: 'A "blocked" verdict needs the question only the owner can answer.', isError: true };
    return { content: 'Review recorded.', control: { review: i } };
  },
};

export const CONTROL_TOOLS = [updatePlan, note, askOwner, finishPass, submitReview];
