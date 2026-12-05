import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { runInNewContext } from 'node:vm';

const root = await mkdtemp(join(tmpdir(), 'jarvis-test-'));
test.after(() => rm(root, { recursive: true, force: true }));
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
  assert.deepEqual(lib.networkSetupEnv({ PATH: '/bin', HTTPS_PROXY: 'http://proxy.invalid:8080', ANTHROPIC_API_KEY: 'charge-me' }), { PATH: '/bin', HTTPS_PROXY: 'http://proxy.invalid:8080' });
  assert.throws(() => runner.parseReview('{"verdict":"pass"}'), /valid verdict/);
  assert.deepEqual(runner.dependencyRoots({ tests: [['npm', '--prefix', 'web', 'run', 'build'], ['npm', '--prefix', 'worker', 'run', 'typecheck'], ['node', '--test']] }), ['web', 'worker']);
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
    implement: async () => { await writeFile(join(path, 'large.txt'), 'a'.repeat(runner.REVIEW_DIFF_BYTES + 1)); return 'Large change'; },
    tests: async () => [{ command: 'fixture', passed: true }],
    review: async () => { reviewed = true; return { verdict: 'pass', findings: [] }; }
  }), /exceeded 150000 bytes/);
  assert.equal(reviewed, false);
  assert.equal((await lib.readObjective(item.id)).status, 'blocked');
});

test('a reviewable large change reaches the reviewer without truncation', async () => {
  const path = await repo('reviewable-diff');
  const item = await lib.submit('slope26', 'Review a complete large game change');
  const marker = 'END_OF_REVIEWED_CHANGE';
  let reviewed = '';
  const final = await runner.runObjective(item.id, {
    preflight: async () => {}, prepareDependencies: async () => {}, testSandbox: async () => ({}), makeWorktree: async () => path,
    implement: async () => { await writeFile(join(path, 'game-change.txt'), 'a'.repeat(105_000) + marker); return 'Game change'; },
    tests: async () => [{ command: 'fixture', passed: true }],
    review: async (_id, _path, material) => { reviewed = material; return { verdict: 'pass', findings: [] }; }
  });
  assert.equal(final.status, 'ready-for-owner-review');
  assert.ok(reviewed.includes(marker));
  assert.ok(reviewed.includes('a'.repeat(105_000)));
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
  let finalCycle = 0;
  const final = await runner.runObjective(item.id, {
    preflight: async () => {},
    prepareDependencies: async () => {},
    testSandbox: async () => ({}),
    makeWorktree: async () => path,
    implement: async () => { finalCycle++; await writeFile(join(path, 'feature.txt'), 'Working change\n'); return 'Feature created'; },
    tests: async () => [{ command: 'fixture test', passed: finalCycle === 2, output: String(finalCycle) }],
    review: async (_id, _path, material) => { reviewInput = material; return { verdict: finalCycle === 2 ? 'pass' : 'revise', findings: [] }; }
  });
  assert.equal(final.status, 'ready-for-owner-review');
  assert.match(reviewInput, /Working change/);
  assert.equal(final.report.review.verdict, 'pass');
  const report = dailyReport(await lib.listObjectives());
  const entry = report.objectives.find(objective => objective.id === final.id);
  assert.equal(report.maxCycles, lib.LIMITS.cycles);
  assert.equal(entry.status, 'ready-for-owner-review');
  assert.equal(entry.cycle, 2);
  assert.equal(entry.review.verdict, 'pass');
  assert.deepEqual(entry.tests, [{ command: 'fixture test', passed: true, output: '2' }]);
  assert.ok(final.report.approvalRequired.includes('new public post'));
  assert.equal((await readFile(join(path, 'README.md'), 'utf8')), 'Existing product\n');
  assert.match(await readFile(join(lib.STATE_DIR, 'reports', `${lib.londonDay()}.md`), 'utf8'), /Independent review: pass/);
});

test('failing review and tests consume a bounded number of cycles', async () => {
  const path = await repo('needs-work');
  const item = await lib.submit('slope26', 'Make a testable game improvement');
  const prompts = [];
  const older = `Older note ${'a'.repeat(3900)}`;
  const recent = `Keep turns gentle during refinement. ${'b'.repeat(3900)}`;
  await lib.feedback('slope26', older);
  await lib.feedback('slope26', 'Keep the course readable.');
  const final = await runner.runObjective(item.id, {
    preflight: async () => {},
    prepareDependencies: async () => {},
    testSandbox: async () => ({}),
    makeWorktree: async () => path,
    implement: async (_id, _path, prompt) => {
      prompts.push(prompt);
      if (prompts.length === 1) await lib.feedback('slope26', recent);
      await writeFile(join(path, 'change.txt'), String(prompts.length));
      return 'Attempt';
    },
    tests: async () => [{ command: 'test', passed: false, output: 'failed' }],
    review: async () => ({ verdict: 'revise', findings: ['Fix the failed test'] })
  });
  assert.equal(prompts.length, lib.LIMITS.cycles);
  assert.equal(final.status, 'needs-work');
  assert.equal(final.cycle, lib.LIMITS.cycles);
  assert.doesNotMatch(prompts[0], /Keep turns gentle/);
  assert.ok(prompts[0].includes(older));
  for (const prompt of prompts.slice(1)) {
    assert.ok(prompt.includes(recent));
    assert.ok(prompt.indexOf('Keep the course readable.') > prompt.indexOf(recent));
    assert.doesNotMatch(prompt, /Older note/);
  }
  assert.deepEqual((await lib.memory('slope26')).feedback.map(row => row.text), [older, 'Keep the course readable.', recent]);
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

test('local UI protects and persists business feedback and exposes the daily report', async () => {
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
    for (const id of ['feedback', 'feedback-text', 'feedback-notice']) assert.ok(html.includes(`id="${id}"`));
    assert.match((await request('GET', '/ui.js')).text, /post\('\/api\/feedback'/);
    const csrf = html.match(/name="jarvis-csrf" content="([a-f0-9]+)"/)[1];
    const headers = { origin, 'x-jarvis-csrf': csrf, 'content-type': 'application/json' };
    const note = { project: 'unrivalled', text: 'Use approved footage in the next cycle.' };
    const before = (await lib.memory(note.project)).feedback;
    const otherBusiness = (await lib.memory('deadset')).feedback;
    assert.equal(lib.STATE_DIR, join(root, 'state'));
    for (const [requestHeaders, input, expectedStatus] of [
      [{ ...headers, 'x-jarvis-csrf': 'invalid' }, note, 403],
      [{ ...headers, origin: 'https://evil.example' }, note, 403],
      [headers, { ...note, text: '' }, 400],
      [headers, { ...note, text: '   ' }, 400],
      [headers, { ...note, project: 'unknown' }, 400]
    ]) {
      const rejected = await request('POST', '/api/feedback', requestHeaders, JSON.stringify(input));
      assert.equal(rejected.status, expectedStatus);
      assert.deepEqual((await lib.memory(note.project)).feedback, before);
    }
    const saved = await request('POST', '/api/feedback', headers, JSON.stringify(note));
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json(), { ok: true });
    const after = (await lib.memory(note.project)).feedback;
    assert.equal(after.length, before.length + 1);
    assert.equal(after.at(-1).text, note.text);
    const stored = JSON.parse(await readFile(join(lib.STATE_DIR, 'memory', `${note.project}.json`), 'utf8'));
    assert.equal(stored.at(-1).text, note.text);
    assert.deepEqual((await lib.memory('deadset')).feedback, otherBusiness);
    const blocked = await request('POST', '/api/stop', { origin: 'https://evil.example', 'x-jarvis-csrf': csrf, 'content-type': 'application/json' }, '{}');
    assert.equal(blocked.status, 403);
    const allowed = await request('POST', '/api/stop', { origin, 'x-jarvis-csrf': csrf, 'content-type': 'application/json' }, '{}');
    assert.equal(allowed.status, 200);
    assert.equal((await request('GET', '/api/report')).json().date.length, 10);
  } finally { server.emit('close'); await lib.resume(); }
  assert.ok(dailyReport(await lib.listObjectives()).objectives.length);
});

test('feedback form confirms saves and preserves the draft on error', async () => {
  const button = { disabled: false };
  const handlers = new Map();
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', readOnly: false,
      addEventListener: (_event, handler) => handlers.set(id, handler),
      querySelector: () => button,
      replaceChildren() {},
      append() {}
    });
    return elements.get(id);
  };
  let resolveSave;
  let sent;
  const script = await readFile(new URL('../ui.js', import.meta.url), 'utf8');
  runInNewContext(script, {
    document: { getElementById: element, querySelector: () => ({ content: 'test-token' }), createElement: () => ({}) },
    setInterval() {},
    fetch: async (path, options) => {
      if (path === '/api/state') return { json: () => ({ projects: { deadset: { name: 'DeadSet' } }, objectives: [] }) };
      if (path === '/api/report') return { ok: true, json: () => ({ objectives: [] }) };
      sent = { path, options };
      return new Promise(resolve => { resolveSave = resolve; });
    }
  });
  await handlers.get('refresh')();
  element('project').value = 'deadset';
  const field = element('feedback-text');
  const notice = element('feedback-notice');
  const submit = () => handlers.get('feedback')({ preventDefault() {}, currentTarget: element('feedback') });

  field.value = '  Keep logging simple.  ';
  const saving = submit();
  assert.equal(button.disabled, true);
  assert.equal(field.readOnly, true);
  assert.match(notice.textContent, /Saving/);
  assert.equal(sent.path, '/api/feedback');
  assert.equal(sent.options.headers['X-JARVIS-CSRF'], 'test-token');
  assert.deepEqual(JSON.parse(sent.options.body), { project: 'deadset', text: 'Keep logging simple.' });
  resolveSave({ ok: true, json: () => ({ ok: true }) });
  await saving;
  assert.equal(field.value, '');
  assert.equal(notice.textContent, 'Feedback saved for DeadSet.');
  assert.equal(button.disabled, false);

  field.value = 'Keep this draft.';
  const failing = submit();
  resolveSave({ ok: false, json: () => ({ error: 'Local session required' }) });
  await failing;
  assert.equal(field.value, 'Keep this draft.');
  assert.match(notice.textContent, /Could not save feedback for DeadSet.*Local session required/);
  assert.equal(button.disabled, false);
  assert.equal(field.readOnly, false);
});
