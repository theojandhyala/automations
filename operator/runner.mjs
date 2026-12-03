import { mkdir, readFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import { STATE_DIR, LIMITS, projects, readObjective, updateObjective, event, memory, stopped, lock, dayTurns, command, safeEnv, assertRepo, validateWorktree } from './lib.mjs';

const remoteActions = 'No network calls, spending, publishing, deployments, pushes, merges, account changes, or production data writes. Only edit this isolated branch. Do not access secrets or files outside this worktree.';
const protectedPaths = /(?:^|\/)(?:\.env(?:\.|$)|\.dev\.vars$|\.github\/workflows\/|wrangler\.jsonc$|wrangler\.toml$|credentials(?:\.|$)|service.account)/i;

export function parseReview(output) {
  let value = JSON.parse(output);
  if (value.structured_output) value = value.structured_output;
  else if (typeof value.result === 'string') value = JSON.parse(value.result);
  if (!['pass', 'revise'].includes(value.verdict) || !Array.isArray(value.findings) || value.findings.some(f => typeof f !== 'string')) {
    throw new Error('Reviewer did not return a valid verdict and findings');
  }
  return { verdict: value.verdict, findings: value.findings.slice(0, 12).map(x => x.slice(0, 1000)) };
}

export async function providerPreflight() {
  const codex = await command('codex', ['login', 'status'], { timeout: 15_000 });
  if (!/Logged in using ChatGPT/i.test(codex)) throw new Error('Codex must be signed in with ChatGPT, not API billing');
  const claude = JSON.parse(await command('claude', ['auth', 'status'], { timeout: 15_000 }));
  if (claude.loggedIn !== true || /api.?key/i.test(claude.authMethod || '') || claude.apiProvider !== 'firstParty') {
    throw new Error('Claude Code subscription sign-in is required; API billing is disabled');
  }
}

export async function makeWorktree(id, project) {
  const repo = await assertRepo(project.local);
  const remote = (await command('git', ['-C', repo, 'remote', 'get-url', 'origin'], { cwd: repo, timeout: 10_000 })).trim();
  if (!remote.replace(/\.git$/, '').endsWith(project.repository) && !remote.replace(/\.git$/, '').endsWith(project.repository.replace('/', ':'))) {
    throw new Error(`Origin remote does not match ${project.repository}; inspect the project mapping`);
  }
  await command('git', ['-c', 'core.hooksPath=/dev/null', '-C', repo, 'fetch', '--no-tags', 'origin'], { cwd: repo, timeout: 60_000, env: { ...safeEnv(), GIT_TERMINAL_PROMPT: '0' } });
  try {
    const behind = Number((await command('git', ['-C', repo, 'rev-list', '--count', 'HEAD..@{upstream}'], { cwd: repo, timeout: 15_000 })).trim());
    if (behind > 0) throw new Error(`Local branch is ${behind} commits behind its tracked upstream; update safely before autonomous work`);
  } catch (error) {
    if (!/no upstream configured|no upstream|upstream branch/i.test(error.message)) throw error;
  }
  const dest = join(STATE_DIR, 'worktrees', id);
  await mkdir(join(STATE_DIR, 'worktrees'), { recursive: true, mode: 0o700 });
  await command('git', ['-c', 'core.hooksPath=/dev/null', '-C', repo, 'worktree', 'add', '-b', `jarvis/${id}`, dest, 'HEAD'], { cwd: repo, timeout: 120_000 });
  await validateWorktree(dest);
  return dest;
}

async function assertChangesSafe(path) {
  const status = await command('git', ['-C', path, 'status', '--porcelain', '--untracked-files=all'], { cwd: path });
  const paths = status.split('\n').filter(Boolean).map(line => line.slice(3));
  const protectedFile = paths.find(p => protectedPaths.test(p));
  if (protectedFile) throw new Error(`Protected file changed: ${protectedFile}`);
  return paths;
}

export function dependencyRoots(project) {
  return [...new Set(project.tests.filter(([bin]) => bin === 'npm').map(([, ...args]) => {
    const index = args.indexOf('--prefix');
    return index < 0 ? '.' : args[index + 1];
  }))];
}
async function exists(path) { return access(path).then(() => true, () => false); }
async function prepareDependencies(id, path, project, signal) {
  for (const root of dependencyRoots(project)) {
    const dir = join(path, root);
    if (await exists(join(dir, 'node_modules'))) continue;
    if (!await exists(join(dir, 'package-lock.json'))) throw new Error(`Missing lockfile in ${root}; cannot install reproducible test dependencies`);
    await event(id, 'setup', `Installing locked dependencies in ${root}`);
    await command('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], {
      cwd: dir, signal, timeout: 12 * 60_000, maxBytes: 30_000,
      env: { ...safeEnv(), npm_config_update_notifier: 'false' },
    });
  }
}

async function diff(path) {
  await command('git', ['-C', path, 'add', '-N', '.'], { cwd: path });
  return command('git', ['-C', path, 'diff', '--no-ext-diff', 'HEAD'], { cwd: path, maxBytes: 60_000 });
}

async function modelTurn(id, provider, bin, args, path, prompt, signal) {
  if (await stopped()) throw new Error('Stopped by owner');
  if (await dayTurns() >= LIMITS.turnsPerDay) throw new Error('Daily model turn limit reached');
  await event(id, 'model-turn', `${provider} started`);
  const output = await command(bin, args, {
    cwd: path, input: prompt, signal, timeout: LIMITS.commandMinutes * 60_000,
    env: { ...safeEnv(), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
  });
  await event(id, 'model-result', `${provider} completed`);
  return output;
}

async function implement(id, path, prompt, signal) {
  const outputFile = join(STATE_DIR, 'messages', `${id}-${Date.now()}.txt`);
  await mkdir(join(STATE_DIR, 'messages'), { recursive: true, mode: 0o700 });
  await modelTurn(id, 'Codex', 'codex', [
    'exec', '--ignore-user-config', '-s', 'workspace-write', '-c', 'sandbox_workspace_write.network_access=false',
    '-c', 'approval_policy="never"', '-C', path, '--ephemeral', '-o', outputFile, '-'
  ], path, prompt, signal);
  return (await readFile(outputFile, 'utf8')).slice(0, 4000);
}

async function review(id, path, material, signal) {
  const schema = JSON.stringify({ type: 'object', properties: { verdict: { type: 'string', enum: ['pass', 'revise'] }, findings: { type: 'array', items: { type: 'string' } } }, required: ['verdict', 'findings'], additionalProperties: false });
  const prompt = `You are the independent JARVIS code reviewer. Check the actual diff against the objective, tests and vision. Fail on incomplete work, safety, product truth, or untested behavior. Give specific actionable findings. Do not approve uncertain changes. Return JSON.\n\n${material}`;
  const output = await modelTurn(id, 'Claude Code review', 'claude', [
    '-p', '--tools', '', '--permission-mode', 'plan', '--output-format', 'json', '--json-schema', schema
  ], path, prompt, signal);
  return parseReview(output);
}

async function tests(id, path, project, signal) {
  const results = [];
  const checks = [['git', ['-C', path, 'diff', '--check']], ...project.tests.map(([bin, ...args]) => [bin, args])];
  for (const [bin, args] of checks) {
    if (await stopped()) throw new Error('Stopped by owner');
    const label = `${bin} ${args.join(' ')}`;
    try {
      const output = await command(bin, args, { cwd: path, signal, timeout: 12 * 60_000, maxBytes: 30_000 });
      results.push({ command: label, passed: true, output: output.slice(-2000) });
      await event(id, 'test-pass', label);
    } catch (error) {
      results.push({ command: label, passed: false, output: error.message.slice(-2000) });
      await event(id, 'test-fail', `${label}: ${error.message.slice(-600)}`);
    }
  }
  return results;
}

export async function runObjective(id, adapters = {}) {
  const unlock = await lock();
  let monitor, deadlineTimer, controller, expired = false;
  try {
    if (await stopped()) throw new Error('JARVIS is stopped. Use resume explicitly.');
    const objective = await readObjective(id);
    if (objective.status !== 'queued') throw new Error('Only a queued objective can start');
    if (adapters.preflight) await adapters.preflight(); else await providerPreflight();
    const registry = await projects();
    const project = registry[objective.project];
    if (!project?.local) throw new Error(`${objective.project} needs a local repository mapping`);
    if (!project.tests?.length) throw new Error(`${objective.project} needs a configured test command before autonomous work`);
    const path = adapters.makeWorktree ? await adapters.makeWorktree(id, project) : await makeWorktree(id, project);
    await updateObjective(id, o => { o.worktree = path; o.status = 'running'; });
    await event(id, 'branch', `Created isolated branch jarvis/${id}`);
    controller = new AbortController();
    monitor = setInterval(() => { stopped().then(stop => { if (stop) controller.abort(); }).catch(() => controller.abort()); }, 800);
    deadlineTimer = setTimeout(() => { expired = true; controller.abort(); }, LIMITS.minutes * 60_000);
    if (adapters.prepareDependencies) await adapters.prepareDependencies(id, path, project, controller.signal);
    else await prepareDependencies(id, path, project, controller.signal);
    const started = Date.now();
    const projectMemory = await memory(objective.project);
    let lastReview = null, lastTests = [], lastSummary = '';
    for (let cycle = 1; cycle <= LIMITS.cycles; cycle++) {
      if (controller.signal.aborted || await stopped()) throw new Error('Stopped by owner');
      if (Date.now() - started > LIMITS.minutes * 60_000) throw new Error('Objective time limit reached');
      await updateObjective(id, o => { o.cycle = cycle; });
      await event(id, 'cycle', `Cycle ${cycle}/${LIMITS.cycles}`);
      const prompt = `JARVIS objective for ${project.name}: ${objective.description}\n\nVision: ${projectMemory.vision.slice(0, 8000)}\nPrior feedback: ${JSON.stringify(projectMemory.feedback).slice(0, 5000)}\nPrevious review: ${JSON.stringify(lastReview)}\nPrevious tests: ${JSON.stringify(lastTests)}\n\n${remoteActions}\nImplement or refine the objective in this branch. Keep existing behavior. Finish with a concise summary. Do not change protected infrastructure or secrets.`;
      lastSummary = adapters.implement ? await adapters.implement(id, path, prompt, controller.signal) : await implement(id, path, prompt, controller.signal);
      const changed = await assertChangesSafe(path);
      lastTests = adapters.tests ? await adapters.tests(id, path, project, controller.signal) : await tests(id, path, project, controller.signal);
      const patch = await diff(path);
      const material = `Objective: ${objective.description}\nVision: ${projectMemory.vision.slice(0, 4000)}\nChanged files: ${changed.join(', ')}\nTests: ${JSON.stringify(lastTests)}\nDiff:\n${patch}`;
      lastReview = adapters.review ? await adapters.review(id, path, material, controller.signal) : await review(id, path, material, controller.signal);
      await event(id, 'review', `${lastReview.verdict}: ${lastReview.findings.join('; ')}`);
      if (lastReview.verdict === 'pass' && lastTests.every(t => t.passed) && changed.length) break;
    }
    const completed = lastReview?.verdict === 'pass' && lastTests.every(t => t.passed) && (await assertChangesSafe(path)).length > 0;
    const final = await updateObjective(id, o => {
      o.status = completed ? 'ready-for-owner-review' : 'needs-work';
      o.report = { summary: lastSummary, review: lastReview, tests: lastTests, branch: `jarvis/${id}`, changed: o.events.filter(e => e.type === 'cycle').length, approvalRequired: ['production deployment', 'new public post', 'additional spending', 'merge'] };
    });
    return final;
  } catch (error) {
    const current = await readObjective(id);
    const reason = expired ? 'Objective time limit reached' : error.message;
    if ((current.status === 'queued' || current.status === 'running') && !(current.status === 'queued' && await stopped())) {
      await updateObjective(id, o => { o.status = !expired && (controller?.signal.aborted || awaitStopMessage(error)) ? 'stopped' : 'blocked'; o.report = { error: reason }; });
      await event(id, 'blocked', reason);
    }
    throw new Error(reason);
  } finally {
    if (monitor) clearInterval(monitor);
    if (deadlineTimer) clearTimeout(deadlineTimer);
    await unlock();
  }
}
function awaitStopMessage(error) { return /stopped by owner/i.test(error.message); }
