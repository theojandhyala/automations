import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { listObjectives, submit, stop, resume, stopped, projects, feedback, londonDay, commissioned, LIMITS } from './lib.mjs';
import { runObjective } from './runner.mjs';

export function dailyReport(items, date = londonDay()) {
  const today = items.filter(o => londonDay(new Date(o.createdAt)) === date || londonDay(new Date(o.updatedAt)) === date);
  return { date, maxCycles: LIMITS.cycles, objectives: today.map(o => ({ id: o.id, project: o.project, objective: o.description, status: o.status, cycle: o.cycle, branch: o.report?.branch || null, review: o.report?.review || null, tests: o.report?.tests || [], error: o.report?.error || null })) };
}
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(body)); };

export function createServer({ work = false, port = 8788 } = {}) {
  const csrf = randomBytes(32).toString('hex');
  const origin = `http://127.0.0.1:${port}`;
  let busy = false;
  async function tick() {
    if (!work || busy || await stopped() || !await commissioned()) return;
    const next = (await listObjectives()).reverse().find(o => o.status === 'queued');
    if (!next) return;
    busy = true;
    try { await runObjective(next.id); }
    catch (error) { process.stderr.write(`JARVIS ${next.id}: ${error.message}\n`); }
    finally { busy = false; }
  }
  const handler = async (req, res) => {
    try {
      if (req.headers.host !== `127.0.0.1:${port}`) return json(res, 403, { error: 'Local host only' });
      const url = new URL(req.url, origin);
      if (req.method === 'GET' && url.pathname === '/') {
        const html = (await readFile(new URL('./ui.html', import.meta.url), 'utf8')).replaceAll('__CSRF__', csrf);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'", 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' });
        return res.end(html);
      }
      if (req.method === 'GET' && ['/ui.js', '/ui.css'].includes(url.pathname)) {
        res.writeHead(200, { 'Content-Type': url.pathname.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(await readFile(new URL(`.${url.pathname}`, import.meta.url)));
      }
      if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, { stopped: await stopped(), work: work && await commissioned(), busy, projects: await projects(), objectives: await listObjectives() });
      if (req.method === 'GET' && url.pathname === '/api/report') return json(res, 200, dailyReport(await listObjectives()));
      if (req.method !== 'POST' || !['/api/objective', '/api/stop', '/api/resume', '/api/feedback'].includes(url.pathname)) return json(res, 404, { error: 'Not found' });
      if (req.headers.origin !== origin || req.headers['x-jarvis-csrf'] !== csrf || req.headers['content-type'] !== 'application/json') return json(res, 403, { error: 'Local session required' });
      let body = '';
      for await (const chunk of req) { body += chunk; if (body.length > 8000) return json(res, 413, { error: 'Input too large' }); }
      const input = JSON.parse(body || '{}');
      if (url.pathname === '/api/objective') return json(res, 201, await submit(input.project, input.description));
      if (url.pathname === '/api/stop') { await stop(); return json(res, 200, { stopped: true }); }
      if (url.pathname === '/api/resume') { await resume(); return json(res, 200, { stopped: false }); }
      if (url.pathname === '/api/feedback') { await feedback(input.project, input.text); return json(res, 200, { ok: true }); }
    } catch (error) { json(res, 400, { error: error.message }); }
  };
  const server = http.createServer(handler);
  const interval = setInterval(() => { tick().catch(error => process.stderr.write(`${error.message}\n`)); }, 3000);
  server.on('close', () => clearInterval(interval));
  return { server, tick, origin, handler };
}
