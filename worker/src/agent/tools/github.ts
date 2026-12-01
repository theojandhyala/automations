import { z } from 'zod';
import { isAllowedRepo } from '../projects';
import { clip } from '../store';
import type { AgentEnv } from '../types';
import { ToolRefusal, type AgentTool, type Gate } from './types';

const API = 'https://api.github.com';
const BRANCH_PREFIX = 'jarvis/';

export class GitHubError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function gh<T = unknown>(env: AgentEnv, path: string, init: RequestInit = {}): Promise<T> {
  if (!env.GITHUB_TOKEN) {
    throw new ToolRefusal('GitHub is not configured. Set the GITHUB_TOKEN Worker secret (fine-grained token for the registered repos).');
  }
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'jarvis-agent',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!res.ok) {
    let message = text;
    try {
      message = (JSON.parse(text) as { message?: string }).message ?? text;
    } catch {
      /* keep raw text */
    }
    throw new GitHubError(`GitHub ${init.method ?? 'GET'} ${path} → ${res.status}: ${message.slice(0, 300)}`, res.status);
  }
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as T;
  }
}

function repoParts(repo: string): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ToolRefusal(`"${repo}" is not an owner/name repository.`);
  if (!isAllowedRepo(repo)) throw new ToolRefusal(`${repo} is not a registered Jarvis project repository.`);
  return repo;
}

const encodePath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

function safePath(p: string): string {
  const clean = p.replace(/^\/+/, '');
  if (!clean || clean.split('/').some((s) => s === '..' || s === '.')) throw new ToolRefusal(`Invalid path "${p}".`);
  return clean;
}

function assertAgentBranch(branch: string): void {
  if (!branch.startsWith(BRANCH_PREFIX) || !/^[\w./-]+$/.test(branch) || branch.includes('..')) {
    throw new ToolRefusal(`Jarvis only writes to branches named ${BRANCH_PREFIX}<topic>. Got "${branch}".`);
  }
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\n/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export async function defaultBranch(env: AgentEnv, repo: string): Promise<string> {
  const info = await gh<{ default_branch: string }>(env, `/repos/${repo}`);
  return info.default_branch;
}

const SENSITIVE_FILE = /(^|\/)(\.env[^/]*|\.dev\.vars[^/]*|[^/]*secret[^/]*|[^/]*\.pem|[^/]*\.p8|[^/]*\.key)$/i;
const WORKFLOW_FILE = /^\.github\/workflows\//;
const DEPLOY_WORKFLOW = /deploy|release|publish|submit|production|prod\b/i;

// ------------------------------------------------------------------ read tools

const repoField = { type: 'string', description: 'owner/name of a registered project repository' } as const;

export const githubReadFile: AgentTool<{ repo: string; path: string; ref?: string }> = {
  spec: {
    name: 'github_read_file',
    description: 'Read a text file from a registered repository at a branch, tag or commit (default branch when ref is omitted).',
    input_schema: {
      type: 'object',
      properties: { repo: repoField, path: { type: 'string' }, ref: { type: 'string' } },
      required: ['repo', 'path'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string(), path: z.string(), ref: z.string().optional() }),
  describe: (i) => `Reading ${i.repo}/${i.path}${i.ref ? `@${i.ref}` : ''}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const data = await gh<{ type: string; content?: string; encoding?: string; size: number; sha: string }>(
      env,
      `/repos/${repo}/contents/${encodePath(safePath(i.path))}${i.ref ? `?ref=${encodeURIComponent(i.ref)}` : ''}`,
    );
    if (Array.isArray(data)) return { content: `${i.path} is a directory; use github_list_dir.`, isError: true };
    if (data.type !== 'file' || data.encoding !== 'base64' || !data.content) {
      return { content: `${i.path} is not a readable text file (type ${data.type}, ${data.size} bytes).`, isError: true };
    }
    return { content: `sha ${data.sha}, ${data.size} bytes\n\n${clip(decodeBase64Utf8(data.content), 40_000)}` };
  },
};

export const githubListDir: AgentTool<{ repo: string; path?: string; ref?: string }> = {
  spec: {
    name: 'github_list_dir',
    description: 'List a directory in a registered repository.',
    input_schema: {
      type: 'object',
      properties: { repo: repoField, path: { type: 'string', description: 'Directory path; empty for the root' }, ref: { type: 'string' } },
      required: ['repo'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string(), path: z.string().optional(), ref: z.string().optional() }),
  describe: (i) => `Listing ${i.repo}/${i.path ?? ''}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const path = i.path ? encodePath(safePath(i.path)) : '';
    const data = await gh<Array<{ name: string; type: string; size: number }>>(
      env,
      `/repos/${repo}/contents/${path}${i.ref ? `?ref=${encodeURIComponent(i.ref)}` : ''}`,
    );
    if (!Array.isArray(data)) return { content: 'That path is a file; use github_read_file.', isError: true };
    return { content: data.map((e) => `${e.type === 'dir' ? 'dir ' : 'file'} ${e.name}${e.type === 'file' ? ` (${e.size} B)` : ''}`).join('\n') || '(empty)' };
  },
};

export const githubSearchCode: AgentTool<{ repo: string; query: string }> = {
  spec: {
    name: 'github_search_code',
    description: "Search code in a registered repository's default branch (GitHub code search syntax).",
    input_schema: { type: 'object', properties: { repo: repoField, query: { type: 'string' } }, required: ['repo', 'query'] },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string(), query: z.string().min(1).max(200) }),
  describe: (i) => `Searching ${i.repo} for “${i.query}”`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const data = await gh<{ total_count: number; items: Array<{ path: string }> }>(
      env,
      `/search/code?q=${encodeURIComponent(`${i.query} repo:${repo}`)}&per_page=30`,
    );
    return { content: `${data.total_count} match(es)\n${data.items.map((x) => x.path).join('\n')}` };
  },
};

export const githubRepoInfo: AgentTool<{ repo: string }> = {
  spec: {
    name: 'github_repo_info',
    description: 'Default branch, recent branches and open pull requests for a registered repository.',
    input_schema: { type: 'object', properties: { repo: repoField }, required: ['repo'] },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string() }),
  describe: (i) => `Inspecting ${i.repo}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const [info, branches, pulls] = await Promise.all([
      gh<{ default_branch: string; pushed_at: string; private: boolean }>(env, `/repos/${repo}`),
      gh<Array<{ name: string }>>(env, `/repos/${repo}/branches?per_page=50`),
      gh<Array<{ number: number; title: string; head: { ref: string }; html_url: string }>>(env, `/repos/${repo}/pulls?state=open&per_page=20`),
    ]);
    return {
      content: [
        `default branch: ${info.default_branch} (last push ${info.pushed_at})`,
        `branches: ${branches.map((b) => b.name).join(', ')}`,
        `open PRs: ${pulls.map((p) => `#${p.number} ${p.title} [${p.head.ref}] ${p.html_url}`).join('; ') || 'none'}`,
      ].join('\n'),
    };
  },
};

export const githubCompare: AgentTool<{ repo: string; base: string; head: string }> = {
  spec: {
    name: 'github_compare',
    description: 'Compare two refs: commits and changed files with patch excerpts. Use it to verify what really changed.',
    input_schema: {
      type: 'object',
      properties: { repo: repoField, base: { type: 'string' }, head: { type: 'string' } },
      required: ['repo', 'base', 'head'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string(), base: z.string(), head: z.string() }),
  describe: (i) => `Comparing ${i.repo} ${i.base}...${i.head}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const data = await gh<{
      status: string;
      ahead_by: number;
      behind_by: number;
      commits: Array<{ sha: string; commit: { message: string } }>;
      files?: Array<{ filename: string; status: string; additions: number; deletions: number; patch?: string }>;
    }>(env, `/repos/${repo}/compare/${encodeURIComponent(i.base)}...${encodeURIComponent(i.head)}`);
    const files = (data.files ?? [])
      .map((f) => `${f.status} ${f.filename} (+${f.additions}/-${f.deletions})\n${clip(f.patch ?? '', 2500)}`)
      .join('\n\n');
    return {
      content: clip(
        `${data.status}: ahead ${data.ahead_by}, behind ${data.behind_by}\ncommits:\n${data.commits
          .map((c) => `${c.sha.slice(0, 8)} ${c.commit.message.split('\n')[0]}`)
          .join('\n')}\n\nfiles:\n${files}`,
        40_000,
      ),
    };
  },
};

// ----------------------------------------------------------------- write tools

export const githubCreateBranch: AgentTool<{ repo: string; branch: string; from?: string }> = {
  spec: {
    name: 'github_create_branch',
    description: `Create a working branch named ${BRANCH_PREFIX}<topic> from the default branch (or "from"). Jarvis never writes to other branches.`,
    input_schema: {
      type: 'object',
      properties: { repo: repoField, branch: { type: 'string' }, from: { type: 'string' } },
      required: ['repo', 'branch'],
    },
  },
  roles: ['worker'],
  schema: z.object({ repo: z.string(), branch: z.string(), from: z.string().optional() }),
  describe: (i) => `Creating branch ${i.branch} in ${i.repo}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    assertAgentBranch(i.branch);
    const from = i.from ?? (await defaultBranch(env, repo));
    const base = await gh<{ object: { sha: string } }>(env, `/repos/${repo}/git/ref/heads/${encodePath(from)}`);
    try {
      await gh(env, `/repos/${repo}/git/refs`, {
        method: 'POST',
        body: JSON.stringify({ ref: `refs/heads/${i.branch}`, sha: base.object.sha }),
      });
    } catch (err) {
      if (err instanceof GitHubError && err.status === 422) {
        return { content: `Branch ${i.branch} already exists; keep using it (existing work is preserved).` };
      }
      throw err;
    }
    return {
      content: `Created ${i.branch} at ${base.object.sha.slice(0, 8)} from ${from}.`,
      audit: [{ type: 'change', title: `Branch ${i.branch} created in ${repo}`, data: { repo, branch: i.branch, from, sha: base.object.sha } }],
    };
  },
};

interface WriteInput {
  repo: string;
  branch: string;
  message: string;
  files?: Array<{ path: string; content: string }>;
  delete?: string[];
}

export const githubCommitFiles: AgentTool<WriteInput> = {
  spec: {
    name: 'github_commit_files',
    description:
      `Create one atomic commit on a ${BRANCH_PREFIX}* branch that writes full file contents and/or deletes files. ` +
      'Always read a file before overwriting it and send the complete new content.',
    input_schema: {
      type: 'object',
      properties: {
        repo: repoField,
        branch: { type: 'string' },
        message: { type: 'string', description: 'Commit message' },
        files: {
          type: 'array',
          items: {
            type: 'object',
            properties: { path: { type: 'string' }, content: { type: 'string' } },
            required: ['path', 'content'],
          },
        },
        delete: { type: 'array', items: { type: 'string' } },
      },
      required: ['repo', 'branch', 'message'],
    },
  },
  roles: ['worker'],
  schema: z.object({
    repo: z.string(),
    branch: z.string(),
    message: z.string().min(3).max(2000),
    files: z.array(z.object({ path: z.string(), content: z.string().max(400_000) })).max(40).optional(),
    delete: z.array(z.string()).max(40).optional(),
  }),
  describe: (i) =>
    `Committing ${(i.files?.length ?? 0) + (i.delete?.length ?? 0)} file change(s) to ${i.repo}@${i.branch}: ${i.message.split('\n')[0]}`,
  gate(i): Gate | null {
    assertAgentBranch(i.branch);
    if (i.delete?.length) return { category: 'destructive', summary: `Delete ${i.delete.join(', ')} in ${i.repo}@${i.branch}` };
    const paths = (i.files ?? []).map((f) => safePath(f.path));
    const secret = paths.find((p) => SENSITIVE_FILE.test(p));
    if (secret) return { category: 'secrets_or_permissions', summary: `Write secret-bearing file ${secret} in ${i.repo}` };
    const workflow = paths.find((p) => WORKFLOW_FILE.test(p));
    if (workflow) return { category: 'secrets_or_permissions', summary: `Change CI workflow ${workflow} in ${i.repo} (CI has deploy permissions)` };
    return null;
  },
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    assertAgentBranch(i.branch);
    if (!i.files?.length && !i.delete?.length) return { content: 'Nothing to commit.', isError: true };
    const ref = await gh<{ object: { sha: string } }>(env, `/repos/${repo}/git/ref/heads/${encodePath(i.branch)}`);
    const parent = await gh<{ tree: { sha: string } }>(env, `/repos/${repo}/git/commits/${ref.object.sha}`);
    const tree = [
      ...(i.files ?? []).map((f) => ({ path: safePath(f.path), mode: '100644', type: 'blob', content: f.content })),
      ...(i.delete ?? []).map((p) => ({ path: safePath(p), mode: '100644', type: 'blob', sha: null })),
    ];
    const newTree = await gh<{ sha: string }>(env, `/repos/${repo}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: parent.tree.sha, tree }),
    });
    const commit = await gh<{ sha: string; html_url: string }>(env, `/repos/${repo}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({ message: i.message, tree: newTree.sha, parents: [ref.object.sha] }),
    });
    // Not forced: a concurrent push to the branch makes this fail instead of overwriting it.
    await gh(env, `/repos/${repo}/git/refs/heads/${encodePath(i.branch)}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha, force: false }),
    });
    const files = [...(i.files ?? []).map((f) => f.path), ...(i.delete ?? []).map((p) => `${p} (deleted)`)];
    return {
      content: `Committed ${commit.sha.slice(0, 8)} to ${i.branch}: ${commit.html_url}`,
      audit: [
        {
          type: 'commit',
          title: `${repo}@${i.branch} ${commit.sha.slice(0, 8)}: ${i.message.split('\n')[0]}`,
          data: { repo, branch: i.branch, sha: commit.sha, url: commit.html_url, files },
        },
      ],
    };
  },
};

export const githubOpenPr: AgentTool<{ repo: string; head: string; base?: string; title: string; body: string }> = {
  spec: {
    name: 'github_open_pull_request',
    description: 'Open a pull request from a jarvis/* branch into the default branch (or base). Merging needs owner approval.',
    input_schema: {
      type: 'object',
      properties: {
        repo: repoField,
        head: { type: 'string' },
        base: { type: 'string' },
        title: { type: 'string' },
        body: { type: 'string' },
      },
      required: ['repo', 'head', 'title', 'body'],
    },
  },
  roles: ['worker'],
  schema: z.object({ repo: z.string(), head: z.string(), base: z.string().optional(), title: z.string().min(3).max(200), body: z.string().max(20_000) }),
  describe: (i) => `Opening PR in ${i.repo}: ${i.title}`,
  async run(i, { env, run }) {
    const repo = repoParts(i.repo);
    assertAgentBranch(i.head);
    const base = i.base ?? (await defaultBranch(env, repo));
    try {
      const pr = await gh<{ number: number; html_url: string }>(env, `/repos/${repo}/pulls`, {
        method: 'POST',
        body: JSON.stringify({ head: i.head, base, title: i.title, body: `${i.body}\n\n---\n_Opened by Jarvis run ${run.id}._`, draft: false }),
      });
      return {
        content: `Opened #${pr.number}: ${pr.html_url}`,
        audit: [{ type: 'change', title: `PR #${pr.number} opened in ${repo}`, data: { repo, number: pr.number, url: pr.html_url, head: i.head, base } }],
      };
    } catch (err) {
      if (err instanceof GitHubError && err.status === 422) {
        const existing = await gh<Array<{ number: number; html_url: string }>>(
          env,
          `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${repo.split('/')[0]}:${i.head}`)}`,
        );
        if (existing[0]) return { content: `A PR already exists for ${i.head}: #${existing[0].number} ${existing[0].html_url}` };
      }
      throw err;
    }
  },
};

export const githubMergePr: AgentTool<{ repo: string; number: number; method?: 'squash' | 'merge' | 'rebase' }> = {
  spec: {
    name: 'github_merge_pull_request',
    description: 'Merge a pull request. Always requires explicit owner approval; the run pauses until the owner decides.',
    input_schema: {
      type: 'object',
      properties: { repo: repoField, number: { type: 'integer' }, method: { type: 'string', enum: ['squash', 'merge', 'rebase'] } },
      required: ['repo', 'number'],
    },
  },
  roles: ['worker'],
  schema: z.object({ repo: z.string(), number: z.number().int().positive(), method: z.enum(['squash', 'merge', 'rebase']).optional() }),
  describe: (i) => `Merging ${i.repo}#${i.number}`,
  gate: (i) => ({ category: 'merge', summary: `Merge ${i.repo}#${i.number} (${i.method ?? 'squash'})` }),
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const res = await gh<{ sha: string; merged: boolean; message: string }>(env, `/repos/${repo}/pulls/${i.number}/merge`, {
      method: 'PUT',
      body: JSON.stringify({ merge_method: i.method ?? 'squash' }),
    });
    return {
      content: `${res.merged ? 'Merged' : 'Not merged'}: ${res.message} (${res.sha?.slice(0, 8) ?? 'no sha'})`,
      isError: !res.merged,
      audit: res.merged ? [{ type: 'change', title: `Merged ${repo}#${i.number}`, data: { repo, number: i.number, sha: res.sha } }] : [],
    };
  },
};

// ------------------------------------------------------------- CI as commands

export const githubListWorkflows: AgentTool<{ repo: string }> = {
  spec: {
    name: 'github_list_workflows',
    description: 'List the GitHub Actions workflows in a repository. CI workflows are how Jarvis runs commands and tests.',
    input_schema: { type: 'object', properties: { repo: repoField }, required: ['repo'] },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string() }),
  describe: (i) => `Listing CI workflows in ${i.repo}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const data = await gh<{ workflows: Array<{ id: number; name: string; path: string; state: string }> }>(env, `/repos/${repo}/actions/workflows`);
    return { content: data.workflows.map((w) => `${w.path} — ${w.name} (${w.state})`).join('\n') || 'No workflows. Commands and tests cannot run in CI for this repo until one is added.' };
  },
};

export const githubRunWorkflow: AgentTool<{ repo: string; workflow: string; ref: string; inputs?: Record<string, string> }> = {
  spec: {
    name: 'github_run_workflow',
    description:
      'Dispatch a workflow_dispatch GitHub Actions workflow on a ref to run builds/tests/commands. Deploy/release workflows require owner approval. ' +
      'Then poll github_workflow_runs and read results with github_workflow_run.',
    input_schema: {
      type: 'object',
      properties: {
        repo: repoField,
        workflow: { type: 'string', description: 'Workflow file name, e.g. ci.yml' },
        ref: { type: 'string' },
        inputs: { type: 'object', additionalProperties: { type: 'string' } },
      },
      required: ['repo', 'workflow', 'ref'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string(), workflow: z.string().regex(/^[\w.-]+\.ya?ml$/), ref: z.string(), inputs: z.record(z.string()).optional() }),
  describe: (i) => `Running ${i.workflow} on ${i.repo}@${i.ref}`,
  gate(i) {
    // Check-only workflows are safe to run on any ref; anything that can ship needs the owner.
    if (DEPLOY_WORKFLOW.test(i.workflow) || Object.values(i.inputs ?? {}).some((v) => DEPLOY_WORKFLOW.test(v))) {
      return { category: 'deploy', summary: `Run deploy/release workflow ${i.workflow} on ${i.repo}@${i.ref}` };
    }
    return null;
  },
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    await gh(env, `/repos/${repo}/actions/workflows/${encodeURIComponent(i.workflow)}/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: i.ref, inputs: i.inputs ?? {} }),
    });
    return {
      content: `Dispatched ${i.workflow} on ${i.ref}. It takes a few seconds to appear; check github_workflow_runs.`,
      audit: [{ type: DEPLOY_WORKFLOW.test(i.workflow) ? 'deploy' : 'check', title: `Dispatched ${i.workflow} on ${repo}@${i.ref}`, data: { repo, workflow: i.workflow, ref: i.ref } }],
    };
  },
};

export const githubWorkflowRuns: AgentTool<{ repo: string; branch?: string; workflow?: string }> = {
  spec: {
    name: 'github_workflow_runs',
    description: 'Recent GitHub Actions runs (optionally for a branch or workflow) with status and conclusion.',
    input_schema: {
      type: 'object',
      properties: { repo: repoField, branch: { type: 'string' }, workflow: { type: 'string' } },
      required: ['repo'],
    },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string(), branch: z.string().optional(), workflow: z.string().optional() }),
  describe: (i) => `Checking CI runs in ${i.repo}${i.branch ? `@${i.branch}` : ''}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const base = i.workflow ? `/repos/${repo}/actions/workflows/${encodeURIComponent(i.workflow)}/runs` : `/repos/${repo}/actions/runs`;
    const data = await gh<{ workflow_runs: Array<{ id: number; name: string; status: string; conclusion: string | null; head_branch: string; head_sha: string; created_at: string; html_url: string }> }>(
      env,
      `${base}?per_page=8${i.branch ? `&branch=${encodeURIComponent(i.branch)}` : ''}`,
    );
    return {
      content:
        data.workflow_runs
          .map((r) => `${r.id} ${r.name} [${r.head_branch}@${r.head_sha.slice(0, 7)}] ${r.status}${r.conclusion ? `/${r.conclusion}` : ''} ${r.created_at} ${r.html_url}`)
          .join('\n') || 'No runs found.',
    };
  },
};

export const githubWorkflowRun: AgentTool<{ repo: string; run_id: number }> = {
  spec: {
    name: 'github_workflow_run',
    description: 'Jobs, steps and the log tail of failed jobs for one GitHub Actions run. This is the test/command output.',
    input_schema: { type: 'object', properties: { repo: repoField, run_id: { type: 'integer' } }, required: ['repo', 'run_id'] },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string(), run_id: z.number().int().positive() }),
  describe: (i) => `Reading CI run ${i.run_id} in ${i.repo}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const run = await gh<{ status: string; conclusion: string | null; html_url: string; head_sha: string; name: string }>(env, `/repos/${repo}/actions/runs/${i.run_id}`);
    const jobs = await gh<{ jobs: Array<{ id: number; name: string; status: string; conclusion: string | null; steps?: Array<{ name: string; conclusion: string | null }> }> }>(
      env,
      `/repos/${repo}/actions/runs/${i.run_id}/jobs?per_page=30`,
    );
    const parts = [`${run.name}: ${run.status}${run.conclusion ? `/${run.conclusion}` : ''} at ${run.head_sha.slice(0, 8)} ${run.html_url}`];
    for (const job of jobs.jobs) {
      parts.push(`job ${job.name}: ${job.status}/${job.conclusion ?? '-'}`);
      for (const step of job.steps ?? []) if (step.conclusion && step.conclusion !== 'success' && step.conclusion !== 'skipped') parts.push(`  step ${step.name}: ${step.conclusion}`);
      if (job.conclusion === 'failure') {
        const log = await gh<string>(env, `/repos/${repo}/actions/jobs/${job.id}/logs`).catch((e: Error) => `(logs unavailable: ${e.message})`);
        parts.push(`  log tail:\n${String(log).slice(-6000)}`);
      }
    }
    const finished = run.status === 'completed';
    return {
      content: clip(parts.join('\n'), 30_000),
      audit: finished
        ? [{ type: 'check', title: `CI ${run.name} ${run.conclusion} at ${run.head_sha.slice(0, 8)}`, data: { repo, run_id: i.run_id, conclusion: run.conclusion, url: run.html_url, sha: run.head_sha } }]
        : [],
    };
  },
};

export const githubCommitChecks: AgentTool<{ repo: string; ref: string }> = {
  spec: {
    name: 'github_commit_checks',
    description: 'Check runs and statuses reported for a commit or branch (CI, deploy previews).',
    input_schema: { type: 'object', properties: { repo: repoField, ref: { type: 'string' } }, required: ['repo', 'ref'] },
  },
  roles: ['worker', 'reviewer'],
  schema: z.object({ repo: z.string(), ref: z.string() }),
  describe: (i) => `Reading checks for ${i.repo}@${i.ref}`,
  async run(i, { env }) {
    const repo = repoParts(i.repo);
    const checks = await gh<{ check_runs: Array<{ name: string; status: string; conclusion: string | null; html_url: string; output?: { summary?: string | null } }> }>(
      env,
      `/repos/${repo}/commits/${encodeURIComponent(i.ref)}/check-runs?per_page=50`,
    );
    const status = await gh<{ state: string; statuses: Array<{ context: string; state: string; target_url: string | null }> }>(
      env,
      `/repos/${repo}/commits/${encodeURIComponent(i.ref)}/status`,
    );
    return {
      content:
        [
          ...checks.check_runs.map((c) => `check ${c.name}: ${c.status}/${c.conclusion ?? '-'} ${c.html_url}${c.output?.summary ? ` — ${c.output.summary.slice(0, 300)}` : ''}`),
          `combined status: ${status.state}`,
          ...status.statuses.map((s) => `status ${s.context}: ${s.state} ${s.target_url ?? ''}`),
        ].join('\n') || 'No checks reported.',
    };
  },
};

export const GITHUB_TOOLS = [
  githubRepoInfo,
  githubListDir,
  githubReadFile,
  githubSearchCode,
  githubCompare,
  githubCreateBranch,
  githubCommitFiles,
  githubOpenPr,
  githubMergePr,
  githubListWorkflows,
  githubRunWorkflow,
  githubWorkflowRuns,
  githubWorkflowRun,
  githubCommitChecks,
];
