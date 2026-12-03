import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { dailyReport } from '../server.mjs';
import { LIMITS } from '../lib.mjs';

test('daily report preserves the summary and renders outcomes for each objective', async () => {
  const elements = new Map();
  const handlers = new Map();
  const node = tag => ({
    tag,
    children: [],
    append(...children) { this.children.push(...children); },
    replaceChildren(...children) { this.children = children; }
  });
  const getElementById = id => {
    if (!elements.has(id)) {
      elements.set(id, {
        ...node('div'),
        addEventListener: (event, handler) => handlers.set(`${id}:${event}`, handler)
      });
    }
    return elements.get(id);
  };

  const date = '2026-12-03';
  const objectives = [
    { description: 'Show report details', status: 'ready-for-owner-review', cycle: 2, report: { tests: [{ passed: true }], review: { verdict: 'pass', findings: [] } } },
    { description: 'Check older objectives', status: 'needs-work', cycle: LIMITS.cycles, report: { tests: [{ passed: true }, { passed: false }], review: { verdict: 'revise', findings: [] } } },
    { description: 'Inspect queued <draft>', status: 'queued', cycle: 0 },
    { description: 'Recover partial record' }
  ].map(objective => ({ ...objective, project: 'jarvis', createdAt: date, updatedAt: date, events: [] }));
  let reportData = dailyReport(objectives, date);
  let reportFailed = false;
  const script = await readFile(new URL('../ui.js', import.meta.url), 'utf8');
  runInNewContext(script, {
    document: { getElementById, querySelector: () => ({ content: 'test-token' }), createElement: node },
    setInterval() {},
    fetch: async path => {
      if (path === '/api/state') return { json: () => ({ projects: { jarvis: { name: 'JARVIS' } }, objectives: objectives.slice(0, 3) }) };
      assert.equal(path, '/api/report');
      return { ok: !reportFailed, json: () => reportData };
    }
  });

  const refresh = handlers.get('refresh:click');
  await refresh();
  const report = getElementById('report');
  const [summary, list] = report.children;
  assert.equal(summary.textContent, `${date}: 4 objective(s) · 1 ready for review · 1 need attention`);
  assert.equal(list.tag, 'ul');
  assert.equal(list.className, 'report-objectives');
  assert.ok(list.children.every(item => item.tag === 'li' && item.className === 'card'));
  assert.deepEqual(list.children.map(item => item.children.map(child => child.textContent)), [
    ['JARVIS: Show report details', `Status: ready-for-owner-review · Cycle: 2/${LIMITS.cycles}`, 'Tests: 1 of 1 passed · 0 failed', 'Independent review: pass'],
    ['JARVIS: Check older objectives', `Status: needs-work · Cycle: ${LIMITS.cycles}/${LIMITS.cycles}`, 'Tests: 1 of 2 passed · 1 failed', 'Independent review: revise'],
    ['JARVIS: Inspect queued <draft>', `Status: queued · Cycle: 0/${LIMITS.cycles}`, 'Tests: No results recorded', 'Independent review: No verdict recorded'],
    ['JARVIS: Recover partial record', `Status: unknown · Cycle: 0/${LIMITS.cycles}`, 'Tests: No results recorded', 'Independent review: No verdict recorded']
  ]);

  const queue = getElementById('queue');
  assert.equal(queue.children[0].children[0].textContent, 'JARVIS: Show report details');

  reportData = { date, objectives: [reportData.objectives[0]] };
  await refresh();
  assert.equal(report.children[1].children[0].children[1].textContent, 'Status: ready-for-owner-review · Cycle: 2');

  reportData = dailyReport([], date);
  await refresh();
  assert.equal(report.children.length, 1);
  assert.equal(report.children[0].textContent, `${date}: 0 objective(s) · 0 ready for review · 0 need attention`);
  reportData = {};
  await refresh();
  assert.equal(report.children[0].textContent, 'Daily report unavailable.');

  reportFailed = true;
  const previousCard = queue.children[0];
  await refresh();
  assert.equal(report.children[0].textContent, 'Daily report unavailable.');
  assert.notEqual(queue.children[0], previousCard);
  assert.equal(queue.children[0].children[0].textContent, 'JARVIS: Show report details');
});
