import { mkdir, readFile, writeFile, rename, open, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const STATE_DIR = process.env.JARVIS_STATE_DIR || join(homedir(), 'Documents/ChatGPT/automations/.local/jarvis-operator');
const registryPath = new URL('./projects.json', import.meta.url);
export const LIMITS = Object.freeze({ cycles: 3, turnsPerDay: 12, minutes: 120, outputBytes: 100_000, commandMinutes: 35 });
const forbiddenEnv = /(?:API_KEY|ACCESS_TOKEN|SECRET|PASSWORD|PRIVATE_KEY|CREDENTIAL|AUTH_TOKEN|CLOUDFLARE|SUPABASE|STRIPE|WRANGLER|AWS_|GITHUB_TOKEN|GH_TOKEN|ANTHROPIC_|OPENAI_|CLAUDE_CODE_USE_|CODEX_HOME)/i;

export function safeEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !forbiddenEnv.test(key)));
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
export async function event(id, type, detail) {
  return updateObjective(id, o => { o.events.push({ at: now(), type, detail: String(detail).slice(0, 4000) }); });
}
export async function feedback(project, text) {
  const config = await projects();
  if (!config[project] || !text || text.length > 4000) throw new Error('Invalid project or feedback');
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
export function command(bin, args, { cwd, input, timeout = 60_000, signal, maxBytes = LIMITS.outputBytes, env = safeEnv() } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let output = '', bytes = 0, done = false;
    const kill = () => { if (done) return; try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); } };
    const timer = setTimeout(kill, timeout);
    signal?.addEventListener('abort', kill, { once: true });
    const append = chunk => { bytes += chunk.length; if (bytes <= maxBytes) output += chunk.toString(); else kill(); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.on('error', error => { done = true; clearTimeout(timer); reject(error); });
    child.on('close', code => {
      if (done) return;
      done = true; clearTimeout(timer); signal?.removeEventListener('abort', kill);
      if (signal?.aborted) return reject(new Error('Stopped by owner'));
      if (bytes > maxBytes) return reject(new Error(`Command output exceeded ${maxBytes} bytes`));
      if (code !== 0) return reject(new Error(`${bin} exited ${code}: ${output.slice(-1800)}`));
      resolvePromise(output);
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
    const pid = Number((await readFile(path, 'utf8')).trim());
    let active = true;
    try { process.kill(pid, 0); } catch (check) { if (check.code === 'ESRCH') active = false; }
    if (active || !Number.isSafeInteger(pid) || pid < 1) throw new Error('Another JARVIS run is active (or its lock needs inspection)');
    await rm(path, { force: true });
    fd = await open(path, 'wx', 0o600);
  }
  await fd.writeFile(`${process.pid}\n`);
  return async () => { await fd.close(); await rm(path, { force: true }); };
}
export async function dayTurns() {
  const items = await listObjectives();
  const today = londonDay();
  return items.flatMap(o => o.events).filter(e => londonDay(new Date(e.at)) === today && e.type === 'model-turn').length;
}
export async function validateWorktree(path) {
  const files = (await command('git', ['-C', path, 'ls-files'], { cwd: path })).split('\n');
  const unsafe = files.find(f => /(?:^|\/)(?:\.env(?:\.|$)|\.dev\.vars$|\.npmrc$|id_rsa$|credentials(?:\.|$)|service.account)/i.test(f));
  if (unsafe) throw new Error(`Tracked credential-looking file: ${unsafe}`);
  return stat(path);
}
