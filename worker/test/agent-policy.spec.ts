import { env } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareCall, toolboxFor } from '../src/agent/tools';
import { AgentStore } from '../src/agent/store';
import { DEFAULT_LIMITS, EMPTY_USAGE, type AgentEnv, type AgentRun } from '../src/agent/types';
import type { ToolContext } from '../src/agent/tools/types';
import { stubFetch, jsonResponse } from './helpers';
import { githubCommitFiles } from '../src/agent/tools/github';

afterEach(() => vi.unstubAllGlobals());

const run: AgentRun = {
  id: 'run', title: 't', goal: 'g', project_slug: 'slope26', status: 'working', paused_from: null, round: 1,
  limits: DEFAULT_LIMITS, usage: EMPTY_USAGE, acceptance: [], plan_summary: null, current_action: null, blocker: null,
  last_review: null, report: null, error: null, attempts: 0, next_step_at: null, heartbeat_at: null,
  created_at: '', updated_at: '', started_at: null, finished_at: null,
};
const ctx = (actor: 'worker' | 'reviewer' = 'worker', extra: Partial<AgentEnv> = {}): ToolContext => ({
  env: { ...env, ...extra } as unknown as AgentEnv,
  store: {} as AgentStore,
  run,
  actor,
});
const worker = toolboxFor('worker');
const reviewer = toolboxFor('reviewer');
const repo = 'theojandhyala/Slope-26';

describe('agent policy gates', () => {
  it('lets ordinary branch commits run but gates deletions, secrets and CI workflow changes', () => {
    const base = { repo, branch: 'jarvis/build-51', message: 'Add notes' };
    expect(prepareCall(worker, 'github_commit_files', { ...base, files: [{ path: 'docs/BUILD-51.md', content: '# 51' }] }, ctx()).kind).toBe('ready');
    const del = prepareCall(worker, 'github_commit_files', { ...base, delete: ['README.md'] }, ctx());
    expect(del).toMatchObject({ kind: 'gated', gate: { category: 'destructive' } });
    const secret = prepareCall(worker, 'github_commit_files', { ...base, files: [{ path: 'worker/.dev.vars', content: 'X=1' }] }, ctx());
    expect(secret).toMatchObject({ kind: 'gated', gate: { category: 'secrets_or_permissions' } });
    const ci = prepareCall(worker, 'github_commit_files', { ...base, files: [{ path: '.github/workflows/ci.yml', content: 'on: push' }] }, ctx());
    expect(ci).toMatchObject({ kind: 'gated', gate: { category: 'secrets_or_permissions' } });
  });

  it('refuses writes outside jarvis/* branches, unregistered repos and path traversal', () => {
    const files = [{ path: 'a.md', content: 'x' }];
    expect(prepareCall(worker, 'github_commit_files', { repo, branch: 'main', message: 'x y z', files }, ctx()).kind).toBe('refused');
    expect(prepareCall(worker, 'github_commit_files', { repo, branch: 'jarvis/x', message: 'x y z', files: [{ path: '../etc/passwd', content: '' }] }, ctx()).kind).toBe('refused');
    expect(prepareCall(worker, 'github_create_branch', { repo, branch: 'feature/x' }, ctx()).kind).toBe('ready'); // refused at run time
    expect(prepareCall(worker, 'unknown_tool', {}, ctx()).kind).toBe('refused');
    expect(prepareCall(worker, 'github_read_file', { repo: 1 }, ctx()).kind).toBe('refused');
  });

  it('refuses an unregistered repository at execution time', async () => {
    const outcome = await githubCommitFiles.run(
      { repo: 'someone/else', branch: 'jarvis/x', message: 'hello', files: [{ path: 'a', content: 'b' }] },
      ctx('worker', { GITHUB_TOKEN: 't' }),
    ).catch((e: Error) => e);
    expect(String(outcome)).toMatch(/not a registered Jarvis project/);
  });

  it('always gates merges, deploy workflows and live-changing platform writes', () => {
    expect(prepareCall(worker, 'github_merge_pull_request', { repo, number: 3 }, ctx())).toMatchObject({ kind: 'gated', gate: { category: 'merge' } });
    expect(prepareCall(worker, 'github_run_workflow', { repo, workflow: 'deploy.yml', ref: 'jarvis/x' }, ctx())).toMatchObject({ kind: 'gated', gate: { category: 'deploy' } });
    expect(prepareCall(worker, 'github_run_workflow', { repo, workflow: 'ci.yml', ref: 'jarvis/x' }, ctx()).kind).toBe('ready');
    expect(prepareCall(worker, 'cloudflare_api', { method: 'GET', path: '/accounts/{account_id}/workers/scripts' }, ctx()).kind).toBe('ready');
    expect(prepareCall(worker, 'cloudflare_api', { method: 'PUT', path: '/accounts/{account_id}/workers/scripts/x' }, ctx())).toMatchObject({ gate: { category: 'deploy' } });
    expect(prepareCall(worker, 'cloudflare_api', { method: 'PUT', path: '/accounts/{account_id}/workers/scripts/x/secrets' }, ctx())).toMatchObject({ gate: { category: 'secrets_or_permissions' } });
    expect(prepareCall(worker, 'app_store_connect', { method: 'POST', path: '/v1/reviewSubmissions' }, ctx())).toMatchObject({ gate: { category: 'app_store_submission' } });
    expect(prepareCall(worker, 'app_store_connect', { method: 'PATCH', path: '/v1/subscriptionPrices/1' }, ctx())).toMatchObject({ gate: { category: 'purchase_or_payment' } });
    expect(prepareCall(worker, 'app_store_connect', { method: 'GET', path: '/v1/apps' }, ctx()).kind).toBe('ready');
    expect(prepareCall(worker, 'supabase_request', { method: 'DELETE', path: '/rest/v1/apps?id=eq.1' }, ctx())).toMatchObject({ gate: { category: 'destructive' } });
  });

  it('gives the reviewer read-only tools plus submit_review', () => {
    const names = reviewer.specs.map((s) => s.name);
    expect(names).toContain('submit_review');
    expect(names).toContain('browser_inspect');
    for (const write of ['github_commit_files', 'github_create_branch', 'github_open_pull_request', 'github_merge_pull_request', 'finish_pass', 'update_plan']) {
      expect(names).not.toContain(write);
    }
    expect(prepareCall(reviewer, 'github_commit_files', {}, ctx('reviewer')).kind).toBe('refused');
  });

  it('commits atomically through the git data API without force-pushing', async () => {
    const { calls } = stubFetch([
      { match: /git\/ref\/heads\/jarvis%2Fx|git\/ref\/heads\/jarvis\/x/, respond: () => jsonResponse({ object: { sha: 'parent' } }) },
      { match: /git\/commits\/parent/, respond: () => jsonResponse({ tree: { sha: 'tree0' } }) },
      { match: /git\/trees$/, respond: () => jsonResponse({ sha: 'tree1' }) },
      { match: /git\/commits$/, respond: () => jsonResponse({ sha: 'newsha123', html_url: 'https://github.com/c/newsha123' }) },
      { match: /git\/refs\/heads\//, respond: () => jsonResponse({}) },
    ]);
    const outcome = await githubCommitFiles.run(
      { repo, branch: 'jarvis/x', message: 'Add notes', files: [{ path: 'docs/a.md', content: 'hi' }] },
      ctx('worker', { GITHUB_TOKEN: 't' }),
    );
    expect(outcome.content).toContain('newsha12');
    expect(outcome.audit?.[0]).toMatchObject({ type: 'commit' });
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.body).toEqual({ sha: 'newsha123', force: false });
    const tree = calls.find((c) => c.url.endsWith('/git/trees'))!;
    expect(tree.body).toMatchObject({ base_tree: 'tree0', tree: [{ path: 'docs/a.md', content: 'hi' }] });
  });

  it('reports a missing GitHub token as a refusal, not a fabricated success', async () => {
    const outcome = await githubCommitFiles.run(
      { repo, branch: 'jarvis/x', message: 'Add notes', files: [{ path: 'a.md', content: 'x' }] },
      ctx('worker', { GITHUB_TOKEN: undefined }),
    ).catch((e: Error) => e);
    expect(String(outcome)).toMatch(/GITHUB_TOKEN/);
  });
});
