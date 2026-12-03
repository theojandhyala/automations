import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';

const root = await mkdtemp(join(tmpdir(), 'jarvis-test-'));
process.env.JARVIS_STATE_DIR = join(root, 'state');
const lib = await import('../lib.mjs');
const runner = await import('../runner.mjs');
const { createServer, dailyReport } = await import('../server.mjs');

function git(path, ...args) {
  const result = spawnSync('git', ['-C', path, ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}
async function repo(name) {
  const path = join(root, name);
  await mkdir(path);
  git(path, 'init', '-q');
  git(path, 'config', 'user.name', 'JARVIS Test');
  git(path, 'config', 'user.email', 'jarvis@example.invalid');
  await writeFile(join(path, 'README.md'), 'Existing product\n');
  git(path, 'add', '.'); git(path, 'commit', '-qm', 'Initial');
  return path;
}

test('queues six businesses, retains feedback, and strips paid credentials', async () => {
  const keys = Object.keys(await lib.projects());
  for (const key of ['slope26', 'deadset', 'cast', 'reclaim', 'lifescore', 'unrivalled']) assert.ok(keys.includes(key));
  const item = await lib.submit('deadset', 'Improve workout logging safely');
  assert.equal((await lib.readObjective(item.id)).status, 'queued');
  await lib.feedback('deadset', 'Keep the workout screen readable.');
  assert.match(JSON.stringify(await lib.memory('deadset')), /workout screen readable/);
  assert.deepEqual(lib.safeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'charge-me', CLOUDFLARE_API_TOKEN: 'sensitive' }), { PATH: '/bin' });
  assert.throws(() => runner.parseReview('{"verdict":"pass"}'), /valid verdict/);
  assert.deepEqual(runner.dependencyRoots({ tests: [['npm', '--prefix', 'web', 'run', 'build'], ['npm', '--prefix', 'worker', 'run', 'typecheck'], ['node', '--test']] }), ['web', 'worker', '.']);
  assert.equal(lib.assertGitHubRemote('https://github.com/theojandhyala/automations.git', 'theojandhyala/automations'), 'theojandhyala/automations');
  assert.equal(lib.assertGitHubRemote('git@github.com:theojandhyala/automations.git', 'theojandhyala/automations'), 'theojandhyala/automations');
  assert.throws(() => lib.assertGitHubRemote('https://evil.example/theojandhyala/automations', 'theojandhyala/automations'), /github.com/);
  assert.throws(() => lib.assertGitHubRemote('https://token@github.com/theojandhyala/automations', 'theojandhyala/automations'), /credential-free/);
  assert.throws(() => lib.assertGitHubRemote('https://github.com/other/theojandhyala/automations', 'theojandhyala/automations'), /does not match/);
});

test('only the known public web environment files pass source validation', async () => {
  const path = await repo('public-env');
  await mkdir(join(path, 'web'));
  await writeFile(join(path, 'web', '.env.example'), 'VITE_SUPABASE_URL=https://example.invalid\nVITE_SUPABASE_ANON_KEY=public-placeholder\n');
  await writeFile(join(path, 'web', '.env.production'), '# public browser configuration\nVITE_SUPABASE_URL=https://example.invalid\n');
  git(path, 'add', 'web');
  await lib.validateWorktree(path);
  await writeFile(join(path, 'web', '.env.production'), 'SERVICE_ROLE_KEY=secret\n');
  await assert.rejects(lib.validateWorktree(path), /Unexpected key/);
  await writeFile(join(path, 'web', '.env.local'), 'PRIVATE_KEY=secret\n');
  git(path, 'add', 'web/.env.local');
  await assert.rejects(lib.validateWorktree(path), /Tracked credential-looking file/);
});

test('large diffs fail closed instead of reaching review as truncated material', async () => {
  const path = await repo('large-diff');
  const item = await lib.submit('cast', 'Make a change larger than the review limit');
  let reviewed = false;
  await assert.rejects(runner.runObjective(item.id, {
    preflight: async () => {}, prepareDependencies: async () => {}, testSandbox: async () => ({}), makeWorktree: async () => path,
    implement: async () => { await writeFile(join(path, 'large.txt'), 'a'.repeat(65_000)); return 'Large change'; },
    tests: async () => [{ command: 'fixture', passed: true }],
    review: async () => { reviewed = true; return { verdict: 'pass', findings: [] }; }
  }), /exceeded 60000 bytes/);
  assert.equal(reviewed, false);
  assert.equal((await lib.readObjective(item.id)).status, 'blocked');
});

test('a changed Claude or MCP configuration is blocked before tests or review', async () => {
  const path = await repo('hook-config');
  const item = await lib.submit('cast', 'Make a safe local app improvement');
  let checked = false;
  await assert.rejects(runner.runObjective(item.id, {
    preflight: async () => {}, prepareDependencies: async () => {}, testSandbox: async () => ({}), makeWorktree: async () => path,
    implement: async () => { await writeFile(join(path, '.mcp.json'), '{}'); return 'Config'; },
    tests: async () => { checked = true; return []; }
  }), /Protected file changed/);
  assert.equal(checked, false);
});

test('automatic pickup cannot be commissioned from mocked or incomplete work', async () => {
  const item = await lib.submit('deadset', 'Test a supervised objective gate');
  assert.equal(await lib.commissioned(), false);
  await lib.updateObjective(item.id, o => { o.status = 'ready-for-owner-review'; o.worktree = root; o.report = { review: { verdict: 'pass' }, tests: [{ passed: true }] }; });
  await assert.rejects(lib.commissionObjective(item.id), /real Codex and Claude turns/);
  const queued = await lib.submit('cast', 'Leave the queue untouched before commissioning');
  const { server, tick } = createServer({ work: true, port: 9898 });
  try { await tick(); } finally { server.emit('close'); }
  assert.equal((await lib.readObjective(queued.id)).status, 'queued');
});

test('real macOS sandbox runs a harmless Node test and denies network and outside writes', { skip: process.platform !== 'darwin' || process.env.JARVIS_REAL_SANDBOX_TEST !== '1' }, async () => {
  const path = await repo('sandbox-real');
  await writeFile(join(path, 'sandbox.test.mjs'), "import test from 'node:test'; test('ok', () => {});\n");
  const { profile, scratch, worktree } = await runner.testSandbox('real-smoke', path);
  const env = { ...lib.safeEnv(), HOME: scratch, TMPDIR: scratch };
  await lib.command('/usr/bin/sandbox-exec', ['-f', profile, 'node', '--test'], { cwd: worktree, env });
  await assert.rejects(lib.command('/usr/bin/sandbox-exec', ['-f', profile, 'node', '-e', "require('fs').writeFileSync('/tmp/jarvis-forbidden-output', 'x')"], { cwd: worktree, env }), /exited/);
  await assert.rejects(lib.command('/usr/bin/sandbox-exec', ['-f', profile, 'node', '-e', "require('net').createServer().on('error', () => process.exit(2)).listen(0, '127.0.0.1', () => process.exit(0))"], { cwd: worktree, env, timeout: 10_000 }), /exited/);
});

test('isolated cycle records tests and independent approval before owner review', async () => {
  const path = await repo('project');
  const item = await lib.submit('cast', 'Make a simple local feature change');
  let reviewInput = '';
  const final = await runner.runObjective(item.id, {
    preflight: async () => {},
    prepareDependencies: async () => {},
    testSandbox: async () => ({}),
    makeWorktree: async () => path,
    implement: async () => { await writeFile(join(path, 'feature.txt'), 'Working change\n'); return 'Feature created'; },
    tests: async () => [{ command: 'fixture test', passed: true, output: 'pass' }],
    review: async (_id, _path, material) => { reviewInput = material; return { verdict: 'pass', findings: [] }; }
  });
  assert.equal(final.status, 'ready-for-owner-review');
  assert.match(reviewInput, /Working change/);
  assert.equal(final.report.review.verdict, 'pass');
  assert.ok(final.report.approvalRequired.includes('new public post'));
  assert.equal((await readFile(join(path, 'README.md'), 'utf8')), 'Existing product\n');
  assert.match(await readFile(join(lib.STATE_DIR, 'reports', `${lib.londonDay()}.md`), 'utf8'), /Independent review: pass/);
});

test('failing review and tests consume a bounded number of cycles', async () => {
  const path = await repo('needs-work');
  const item = await lib.submit('slope26', 'Make a testable game improvement');
  let attempts = 0;
  const final = await runner.runObjective(item.id, {
    preflight: async () => {},
    prepareDependencies: async () => {},
    testSandbox: async () => ({}),
    makeWorktree: async () => path,
    implement: async () => { await writeFile(join(path, 'change.txt'), String(++attempts)); return 'Attempt'; },
    tests: async () => [{ command: 'test', passed: false, output: 'failed' }],
    review: async () => ({ verdict: 'revise', findings: ['Fix the failed test'] })
  });
  assert.equal(attempts, lib.LIMITS.cycles);
  assert.equal(final.status, 'needs-work');
  assert.equal(final.cycle, lib.LIMITS.cycles);
});

test('emergency stop holds queued work and reports the block', async () => {
  const item = await lib.submit('reclaim', 'Improve the app onboarding experience');
  await lib.stop();
  await assert.rejects(runner.runObjective(item.id, { makeWorktree: async () => { throw Error('Must not run'); } }), /stopped/i);
  assert.equal((await lib.readObjective(item.id)).status, 'queued');
  await lib.resume();
  assert.equal(await lib.stopped(), false);
});

test('emergency stop aborts an active objective and leaves it stopped', async () => {
  const path = await repo('active-stop');
  const item = await lib.submit('cast', 'Run long enough to trigger the emergency stop');
  const run = runner.runObjective(item.id, {
    preflight: async () => {}, prepareDependencies: async () => {}, testSandbox: async () => ({}), makeWorktree: async () => path,
    implement: (_id, _path, _prompt, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Stopped by owner')), { once: true })),
  });
  await new Promise(resolve => setTimeout(resolve, 100));
  await lib.stop();
  await assert.rejects(run, /Stopped by owner/);
  assert.equal((await lib.readObjective(item.id)).status, 'stopped');
  await lib.resume();
});

test('test sandbox failure blocks before an agent turn', async () => {
  const path = await repo('sandbox-hold');
  const item = await lib.submit('deadset', 'Make a safe workout change');
  let modelRan = false;
  await assert.rejects(runner.runObjective(item.id, {
    preflight: async () => {}, prepareDependencies: async () => {}, makeWorktree: async () => path,
    testSandbox: async () => { throw new Error('sandbox unavailable'); },
    implement: async () => { modelRan = true; }
  }), /sandbox unavailable/);
  assert.equal(modelRan, false);
  assert.equal((await lib.readObjective(item.id)).status, 'blocked');
});

test('an abandoned running objective is marked interrupted without losing its worktree', async () => {
  const item = await lib.submit('reclaim', 'Improve a testable onboarding flow');
  await lib.updateObjective(item.id, o => { o.status = 'running'; o.worktree = '/tmp/held-branch'; });
  assert.ok(await lib.recoverInterrupted() >= 1);
  const after = await lib.readObjective(item.id);
  assert.equal(after.status, 'interrupted');
  assert.equal(after.worktree, '/tmp/held-branch');
});

test('local UI rejects cross-origin mutation and exposes daily report', async () => {
  const { server, origin, handler } = createServer({ port: 9899 });
  async function request(method, url, headers = {}, body = '') {
    const req = Readable.from([body]);
    Object.assign(req, { method, url, headers: { host: '127.0.0.1:9899', ...headers } });
    let status = 200, text = '';
    const res = { writeHead(code) { status = code; }, end(value) { text = String(value ?? ''); } };
    await handler(req, res);
    return { status, text, json: () => JSON.parse(text) };
  }
  try {
    const html = (await request('GET', '/')).text;
    const csrf = html.match(/name="jarvis-csrf" content="([a-f0-9]+)"/)[1];
    const blocked = await request('POST', '/api/stop', { origin: 'https://evil.example', 'x-jarvis-csrf': csrf, 'content-type': 'application/json' }, '{}');
    assert.equal(blocked.status, 403);
    const allowed = await request('POST', '/api/stop', { origin, 'x-jarvis-csrf': csrf, 'content-type': 'application/json' }, '{}');
    assert.equal(allowed.status, 200);
    assert.equal((await request('GET', '/api/report')).json().date.length, 10);
  } finally { server.emit('close'); await lib.resume(); }
  assert.ok(dailyReport(await lib.listObjectives()).objectives.length);
});
