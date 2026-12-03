const csrf = document.querySelector('meta[name="jarvis-csrf"]').content;
const byId = id => document.getElementById(id);
const el = (tag, text, className) => { const node = document.createElement(tag); node.textContent = text; if (className) node.className = className; return node; };
let projectNames = {};
async function post(path, data = {}) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-JARVIS-CSRF': csrf }, body: JSON.stringify(data) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed');
  return result;
}
async function refresh() {
  const [state, report] = await Promise.all([fetch('/api/state').then(r => r.json()), fetch('/api/report').then(r => r.json())]);
  projectNames = state.projects;
  const select = byId('project'), previous = select.value;
  select.replaceChildren(...Object.entries(projectNames).map(([key, value]) => { const option = el('option', `${value.name}${value.local ? '' : ' · needs repo mapping'}`); option.value = key; return option; }));
  if (previous) select.value = previous;
  byId('pulse').textContent = state.stopped ? 'STOPPED' : state.busy ? 'WORKING' : state.work ? 'WORKER ON' : 'VIEW ONLY';
  byId('limits').textContent = state.work ? 'Queue pickup is on. Each objective still checks sign-in, source freshness and the test sandbox before a model turn.' : 'View-only mode. Run the readiness checks and one supervised objective before enabling automatic queue pickup.';
  const queue = byId('queue'); queue.replaceChildren();
  for (const o of state.objectives) {
    const card = el('article', '', 'card');
    const title = el('h3', `${projectNames[o.project]?.name || o.project}: ${o.description}`);
    card.append(title, el('div', `${o.status} · cycle ${o.cycle}/3 · ${new Date(o.updatedAt).toLocaleString()}`, 'meta'));
    if (o.report?.branch) card.append(el('p', `Branch: ${o.report.branch}`));
    if (o.report?.review) card.append(el('p', `Independent review: ${o.report.review.verdict} — ${o.report.review.findings.join('; ') || 'no findings'}`));
    if (o.report?.error) card.append(el('p', `Blocked: ${o.report.error}`));
    const events = el('div', '', 'events');
    for (const e of o.events.slice(-8).reverse()) events.append(el('div', `${new Date(e.at).toLocaleTimeString()} · ${e.type} · ${e.detail}`));
    card.append(events); queue.append(card);
  }
  if (!state.objectives.length) queue.append(el('p', 'No objectives yet. Add one above.'));
  byId('report').textContent = `${report.date}: ${report.objectives.length} objective(s) · ${report.objectives.filter(o => o.status === 'ready-for-owner-review').length} ready for review · ${report.objectives.filter(o => ['blocked', 'needs-work', 'stopped'].includes(o.status)).length} need attention`;
}
byId('objective').addEventListener('submit', async event => {
  event.preventDefault();
  try { const created = await post('/api/objective', { project: byId('project').value, description: byId('description').value.trim() }); byId('description').value = ''; byId('notice').textContent = `Queued ${created.id}`; await refresh(); }
  catch (error) { byId('notice').textContent = error.message; }
});
byId('feedback').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  const field = byId('feedback-text');
  const notice = byId('feedback-notice');
  const project = byId('project').value;
  const text = field.value.trim();
  if (button.disabled) return;
  if (!project || !text) {
    notice.textContent = 'Select a business and enter feedback before saving.';
    return;
  }
  const business = projectNames[project]?.name || project;
  button.disabled = true;
  field.readOnly = true;
  notice.textContent = `Saving feedback for ${business}…`;
  try {
    await post('/api/feedback', { project, text });
    field.value = '';
    notice.textContent = `Feedback saved for ${business}.`;
  } catch (error) {
    notice.textContent = `Could not save feedback for ${business}. ${error.message}`;
  } finally {
    field.readOnly = false;
    button.disabled = false;
  }
});
byId('stop').addEventListener('click', async () => { try { await post('/api/stop'); await refresh(); } catch (e) { byId('notice').textContent = e.message; } });
byId('resume').addEventListener('click', async () => { try { await post('/api/resume'); await refresh(); } catch (e) { byId('notice').textContent = e.message; } });
byId('refresh').addEventListener('click', refresh);
refresh().catch(e => byId('notice').textContent = e.message);
setInterval(() => refresh().catch(() => {}), 4000);
