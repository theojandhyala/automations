import { z } from 'zod';
import { PROJECTS } from './projects';
import { modelFor } from './providers';
import {
  ControlError,
  cancelRun,
  createRun,
  decideApproval,
  pauseRun,
  postMessage,
  resumeRun,
  retryRun,
  storeFor,
} from './control';
import type { AgentStore } from './store';
import type { AgentEnv, AgentRun } from './types';

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const createSchema = z.object({
  goal: z.string().trim().min(5).max(20_000),
  title: z.string().trim().min(2).max(120).optional(),
  project_slug: z.string().max(40).nullable().optional(),
  limits: z
    .object({
      max_rounds: z.number().int().optional(),
      max_cost_usd: z.number().optional(),
      max_minutes: z.number().int().optional(),
      max_worker_turns: z.number().int().optional(),
      max_reviewer_turns: z.number().int().optional(),
    })
    .optional(),
});
const messageSchema = z.object({ body: z.string().trim().min(1).max(20_000) });
const decisionSchema = z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().max(2000).optional() });

const UUID = '[0-9a-f-]{36}';

/** Public summary of a run for lists (no transcripts). */
function summary(run: AgentRun) {
  return {
    id: run.id,
    title: run.title,
    status: run.status,
    project_slug: run.project_slug,
    round: run.round,
    current_action: run.current_action,
    blocker: run.blocker,
    usage: run.usage,
    limits: run.limits,
    created_at: run.created_at,
    updated_at: run.updated_at,
    started_at: run.started_at,
    finished_at: run.finished_at,
  };
}

async function snapshot(store: AgentStore, runId: string, afterSeq: number) {
  const run = await store.getRun(runId);
  if (!run) return null;
  const [tasks, approvals, messages, events] = await Promise.all([
    store.listTasks(runId),
    store.listApprovals(runId),
    store.listMessages(runId),
    store.listEvents(runId, afterSeq, 300),
  ]);
  return { run, tasks, approvals, messages, events, server_time: new Date().toISOString() };
}

/**
 * Owner-only agent API, mounted at /api/agent/* behind the router's existing
 * authentication. Returns null for paths it does not own.
 */
export async function handleAgentApi(req: Request, env: AgentEnv, ctx: ExecutionContext, path: string): Promise<Response | null> {
  if (!path.startsWith('/agent/')) return null;
  try {
    return await route(req, env, ctx, path.slice('/agent'.length));
  } catch (err) {
    if (err instanceof ControlError) return json({ error: err.message }, err.status);
    if (err instanceof z.ZodError) return json({ error: 'invalid request', issues: err.issues }, 400);
    throw err;
  }
}

async function route(req: Request, env: AgentEnv, ctx: ExecutionContext, path: string): Promise<Response> {
  const method = req.method;

  if (path === '/status' && method === 'GET') {
    return json({
      storage: Boolean(env.OPERATIONS_DB),
      durable_runner: Boolean(env.AGENT_RUNNER),
      claude: Boolean(env.ANTHROPIC_API_KEY),
      github: Boolean(env.GITHUB_TOKEN),
      cloudflare_api: Boolean(env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID),
      browser: Boolean(env.BROWSER),
      push_notifications: Boolean(env.AGENT_NOTIFY_WEBHOOK_URL),
      models: { worker: modelFor(env, 'worker'), reviewer: modelFor(env, 'reviewer') },
    });
  }

  if (path === '/projects' && method === 'GET') {
    return json({ projects: PROJECTS.map((p) => ({ slug: p.slug, name: p.name, summary: p.summary, repos: p.repos, live_urls: p.liveUrls })) });
  }

  if (path === '/runs' && method === 'GET') {
    const runs = await storeFor(env).listRuns(60);
    return json({ runs: runs.map(summary) });
  }

  if (path === '/runs' && method === 'POST') {
    const body = createSchema.parse(await req.json().catch(() => ({})));
    const run = await createRun(env, body, ctx);
    return json({ run: summary(run) }, 201);
  }

  const live = path.match(new RegExp(`^/runs/(${UUID})(/live)?$`));
  if (live && method === 'GET') {
    const store = storeFor(env);
    const url = new URL(req.url);
    const after = Math.max(0, Number(url.searchParams.get('after') ?? 0) || 0);
    const since = url.searchParams.get('since');
    const wait = live[2] ? Math.min(Math.max(Number(url.searchParams.get('wait') ?? 20) || 0, 0), 25) : 0;
    const deadline = Date.now() + wait * 1000;
    // Long poll: return as soon as there is a new event or the run changed.
    for (;;) {
      const snap = await snapshot(store, live[1]!, after);
      if (!snap) return json({ error: 'Run not found.' }, 404);
      const changed = snap.events.length > 0 || !since || snap.run.updated_at !== since;
      if (changed || Date.now() >= deadline) return json(snap);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  const action = path.match(new RegExp(`^/runs/(${UUID})/(messages|pause|resume|cancel|retry)$`));
  if (action && method === 'POST') {
    const [, runId, verb] = action as unknown as [string, string, string];
    let run: AgentRun;
    if (verb === 'messages') run = await postMessage(env, runId, messageSchema.parse(await req.json().catch(() => ({}))).body, ctx);
    else if (verb === 'pause') run = await pauseRun(env, runId);
    else if (verb === 'resume') run = await resumeRun(env, runId, ctx);
    else if (verb === 'cancel') run = await cancelRun(env, runId);
    else run = await retryRun(env, runId, ctx);
    return json({ run: summary(run) });
  }

  const approval = path.match(new RegExp(`^/runs/(${UUID})/approvals/(${UUID})$`));
  if (approval && method === 'POST') {
    const body = decisionSchema.parse(await req.json().catch(() => ({})));
    const run = await decideApproval(env, approval[1]!, approval[2]!, body.decision, body.note, ctx);
    return json({ run: summary(run) });
  }

  return json({ error: 'not found' }, 404);
}
