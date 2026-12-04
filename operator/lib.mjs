import { mkdir, readFile, writeFile, rename, open, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';

export const STATE_DIR = process.env.JARVIS_STATE_DIR || join(homedir(), 'Documents/ChatGPT/automations/.local/jarvis-operator');
const registryPath = new URL('./projects.json', import.meta.url);
export const LIMITS = Object.freeze({ cycles: 3, turnsPerDay: 12, minutes: 120, outputBytes: 100_000, commandMinutes: 35 });
const allowedEnv = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'TMPDIR']);

export function safeEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => allowedEnv.has(key)));
}
// Git's fetch runs before the isolated model and test processes. Some Macs reach GitHub
// through an HTTPS proxy; pass only proxy routing to this one validated remote fetch.
export function gitFetchEnv(env = process.env) {
  const proxyKeys = new Set(['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'all_proxy', 'no_proxy']);
  return { ...safeEnv(env), ...Object.fromEntries(Object.entries(env).filter(([key]) => proxyKeys.has(key))) };
}
export async function projects() {
  const defaults = JSON.parse(await readFile(registryPath, 'utf8'));
  const overrides = await readJSON(join(STATE_DIR, 'projects.json'), {});
  return Object.fromEntries(Object.entries(defaults).map(([slug, p]) => [slug, { ...p, ...overrides[slug] }]));
}
export async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}
export async function saveJSON(file, data) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  try { await rename(temp, file); } finally { await rm(temp, { force: true }); }
}
export const now = () => new Date().toISOString();
export function londonDay(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(value);
  const field = name => parts.find(x => x.type === name).value;
  return `${field('year')}-${field('month')}-${field('day')}`;
}
export const fileFor = (id) => join(STATE_DIR, 'objectives', `${id}.json`);
export async function readObjective(id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid objective ID');
  const value = await readJSON(fileFor(id), null);
  if (!value) throw new Error('Objective not found');
  return value;
}
export async function updateObjective(id, mutator) {
  const value = await readObjective(id);
  mutator(value);
  value.updatedAt = now();
  await saveJSON(fileFor(id), value);
  return value;
}
export async function submit(project, description) {
  const available = await projects();
  if (!available[project]) throw new Error(`Unknown project: ${project}`);
  if (!description || description.length < 8 || description.length > 4000) throw new Error('Objective must be 8–4000 characters');
  const id = randomUUID();
  const objective = { id, project, description, status: 'queued', createdAt: now(), updatedAt: now(), events: [], cycle: 0, worktree: null, report: null };
  await saveJSON(fileFor(id), objective);
  return objective;
}
export async function listObjectives() {
  const { readdir } = await import('node:fs/promises');
  let names;
  try { names = await readdir(join(STATE_DIR, 'objectives')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  const items = await Promise.all(names.filter(n => /^[a-f0-9-]{36}\.json$/.test(n)).map(n => readJSON(join(STATE_DIR, 'objectives', n), null)));
  return items.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function writeDailyReport(date = londonDay()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid report date');
  const items = (await listObjectives()).filter(o =>
    londonDay(new Date(o.createdAt)) === date || londonDay(new Date(o.updatedAt)) === date);
  const clean = value => String(value ?? '').replace(/\s+/g, ' ').slice(0, 1000);
  const lines = [`# J.A.R.V.I.S. daily report — ${date}`, '', `Generated: ${now()}`, `Objectives: ${items.length}`, ''];
  for (const o of items) {
    lines.push(`## ${clean(o.project)} — ${clean(o.status)}`, '', `Objective: ${clean(o.description)}`, `Cycles: ${o.cycle}`, `Branch: ${clean(o.report?.branch || 'none')}`);
    if (o.report?.summary) lines.push(`Work: ${clean(o.report.summary)}`);
    if (o.report?.review) lines.push(`Independent review: ${clean(o.report.review.verdict)} — ${clean(o.report.review.findings?.join('; ') || 'no findings')}`);
    if (o.report?.tests?.length) lines.push(`Checks: ${o.report.tests.filter(t => t.passed).length}/${o.report.tests.length} passed`);
    if (o.report?.error) lines.push(`Blocked: ${clean(o.report.error)}`);
    lines.push('');
  }
  lines.push('Production deployment, new public posts, spending and merging require separate owner approval.', '');
  const folder = join(STATE_DIR, 'reports');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const target = join(folder, `${date}.md`), temp = `${target}.${randomUUID()}.tmp`;
  await writeFile(temp, lines.join('\n'), { flag: 'wx', mode: 0o600 });
  try { await rename(temp, target); } finally { await rm(temp, { force: true }); }
  return target;
}
export async function event(id, type, detail) {
  return updateObjective(id, o => { o.events.push({ at: now(), type, detail: String(detail).slice(0, 4000) }); });
}
export async function feedback(project, text) {
  const config = await projects();
  if (!config[project] || typeof text !== 'string' || !text.trim() || text.length > 4000) throw new Error('Invalid project or feedback');
  const path = join(STATE_DIR, 'memory', `${project}.json`);
  const rows = await readJSON(path, []);
  rows.push({ at: now(), text });
  await saveJSON(path, rows);
}
export async function memory(project) {
  const vision = await readFile(join(STATE_DIR, 'memory', `${project}.md`), 'utf8').catch(async e => {
    if (e.code !== 'ENOENT') throw e;
    return readFile(new URL(`./vision/${project}.md`, import.meta.url), 'utf8').catch(err => err.code === 'ENOENT' ? '' : Promise.reject(err));
  });
  const feedback = await readJSON(join(STATE_DIR, 'memory', `${project}.json`), []);
  return { vision, feedback: feedback.slice(-12) };
}
export async function stop() {
  await saveJSON(join(STATE_DIR, 'STOP.json'), { at: now(), reason: 'Owner emergency stop' });
}
export async function resume() { await rm(join(STATE_DIR, 'STOP.json'), { force: true }); }
export async function stopped() { return !!(await readJSON(join(STATE_DIR, 'STOP.json'), null)); }
async function operatorFingerprint() {
  const hash = createHash('sha256');
  for (const name of ['cli.mjs', 'lib.mjs', 'runner.mjs', 'server.mjs', 'projects.json']) {
    hash.update(name);
    hash.update(await readFile(new URL(`./${name}`, import.meta.url)));
  }
  return hash.digest('hex');
}
export async function commissioned() {
  const record = await readJSON(join(STATE_DIR, 'commission.json'), null);
  return !!(record?.objectiveId && record.fingerprint === await operatorFingerprint());
}
export async function commissionObjective(id) {
  const objective = await readObjective(id);
  const turns = objective.events.filter(e => e.type === 'model-turn').map(e => e.detail);
  const report = objective.report;
  if (objective.status !== 'ready-for-owner-review' || !objective.worktree ||
      report?.review?.verdict !== 'pass' || !report.tests?.length || !report.tests.every(t => t.passed) ||
      !turns.includes('Codex started') || !turns.includes('Claude Code review started')) {
    throw new Error('Commissioning requires a completed supervised objective with real Codex and Claude turns, passing checks and a reviewable worktree');
  }
  await stat(objective.worktree);
  const record = { objectiveId: id, at: now(), fingerprint: await operatorFingerprint() };
  await saveJSON(join(STATE_DIR, 'commission.json'), record);
  return record;
}
export function assertSafePath(path) {
  if (!path || !path.startsWith('/') || path === '/' || path === homedir()) throw new Error('Configure a specific absolute repository path');
  return resolve(path);
}
export async function assertRepo(path) {
  path = assertSafePath(path);
  const result = await command('git', ['-C', path, 'rev-parse', '--show-toplevel'], { cwd: path, timeout: 10_000 });
  if (resolve(result.trim()) !== path) throw new Error('Configured path must be the Git repository root');
  return path;
}
export function assertGitHubRemote(remote, expectedRepository) {
  let repository;
  if (remote.startsWith('git@github.com:')) {
    repository = remote.slice('git@github.com:'.length);
  } else {
    let url;
    try { url = new URL(remote); } catch { throw new Error('Origin must use github.com over HTTPS or SSH'); }
    if (!['https:', 'ssh:'].includes(url.protocol) || url.hostname.toLowerCase() !== 'github.com' ||
        url.port || url.search || url.hash || url.password ||
        (url.protocol === 'https:' ? url.username : url.username !== 'git')) {
      throw new Error('Origin must be a credential-free github.com HTTPS or SSH URL');
    }
    repository = url.pathname.replace(/^\//, '');
  }
  repository = repository.replace(/\.git$/i, '');
  if (repository.toLowerCase() !== expectedRepository.toLowerCase()) throw new Error(`Origin remote does not match ${expectedRepository}`);
  return repository;
}
export function command(bin, args, { cwd, input, timeout = 60_000, signal, maxBytes = LIMITS.outputBytes, failOnOverflow = false, env = safeEnv() } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let output = '', bytes = 0, done = false, reason = null, grace;
    const finish = (error, value) => {
      if (done) return;
      done = true; clearTimeout(timer); clearTimeout(grace); signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolvePromise(value);
    };
    const send = code => { try { if (process.platform !== 'win32') process.kill(-child.pid, code); else child.kill(code); } catch { try { child.kill(code); } catch {} } };
    const kill = message => {
      if (done || reason) return;
      reason = message; send('SIGTERM');
      grace = setTimeout(() => { send('SIGKILL'); finish(new Error(reason)); }, 3000);
    };
    const abort = () => kill('Stopped by owner');
    const timer = setTimeout(() => kill(`Command timed out after ${timeout} ms`), timeout);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const append = chunk => {
      if (done) return;
      bytes += chunk.length;
      if (failOnOverflow && bytes > maxBytes) return kill(`Command output exceeded ${maxBytes} bytes; review the change in smaller pieces`);
      output = (output + chunk.toString()).slice(-maxBytes);
    };
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.on('error', error => finish(error));
    child.on('close', code => {
      if (done) return;
      if (reason) return finish(new Error(reason));
      if (code !== 0) return finish(new Error(`${bin} exited ${code}: ${output.slice(-1800)}`));
      finish(null, output);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input || '');
  });
}
export async function lock() {
  await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  const path = join(STATE_DIR, 'runner.lock');
  let fd;
  try { fd = await open(path, 'wx', 0o600); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const reaperPath = join(STATE_DIR, 'runner.reaper.lock');
    let reaper;
    try { reaper = await open(reaperPath, 'wx', 0o600); }
    catch { throw new Error('Another JARVIS run or lock recovery is active'); }
    try {
      const pid = Number((await readFile(path, 'utf8')).trim());
      let active = true;
      if (Number.isSafeInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); } catch (check) { if (check.code === 'ESRCH') active = false; }
      }
      if (active) throw new Error('Another JARVIS run is active (or its lock needs inspection)');
      await rm(path, { force: true });
      fd = await open(path, 'wx', 0o600);
      await fd.writeFile(`${process.pid}\n`);
    } finally { await reaper.close(); await rm(reaperPath, { force: true }); }
  }
  if (await fd.stat().then(s => s.size === 0)) await fd.writeFile(`${process.pid}\n`);
  return async () => { await fd.close(); await rm(path, { force: true }); };
}
export async function recoverInterrupted() {
  const path = join(STATE_DIR, 'runner.lock');
  const value = await readFile(path, 'utf8').catch(e => e.code === 'ENOENT' ? null : Promise.reject(e));
  if (value !== null) {
    const pid = Number(value.trim());
    if (!Number.isSafeInteger(pid) || pid < 1) return 0;
    try { process.kill(pid, 0); return 0; } catch (error) { if (error.code !== 'ESRCH') return 0; }
  }
  const items = await listObjectives();
  const running = items.filter(o => o.status === 'running');
  for (const item of running) {
    await updateObjective(item.id, o => { o.status = 'interrupted'; o.report = { error: 'Previous operator process ended. Inspect its worktree before submitting a new objective.', worktree: o.worktree }; });
    await event(item.id, 'interrupted', 'Recovered state after operator process ended');
  }
  return running.length;
}
export async function dayTurns() {
  const items = await listObjectives();
  const today = londonDay();
  return items.flatMap(o => o.events).filter(e => londonDay(new Date(e.at)) === today && e.type === 'model-turn').length;
}
export async function validateWorktree(path) {
  const files = (await command('git', ['-C', path, 'ls-files'], { cwd: path })).split('\n');
  const publicEnv = new Set(['web/.env.example', 'web/.env.production']);
  const unsafe = files.find(f => !publicEnv.has(f) && /(?:^|\/)(?:\.env(?:\.|$)|\.dev\.vars$|\.npmrc$|id_rsa$|credentials(?:\.|$)|service.account)/i.test(f));
  if (unsafe) throw new Error(`Tracked credential-looking file: ${unsafe}`);
  for (const file of files.filter(f => publicEnv.has(f))) {
    const lines = (await readFile(join(path, file), 'utf8')).split(/\r?\n/).map(line => line.trim());
    if (lines.some(line => line && !line.startsWith('#') && !/^VITE_SUPABASE_(?:URL|ANON_KEY)=/.test(line))) {
      throw new Error(`Unexpected key in public web environment file: ${file}`);
    }
  }
  return stat(path);
}
