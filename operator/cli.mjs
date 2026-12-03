#!/usr/bin/env node
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createServer, dailyReport } from './server.mjs';
import { STATE_DIR, projects, readJSON, saveJSON, submit, stop, resume, stopped, feedback, listObjectives, readObjective, assertRepo, command, safeEnv, LIMITS } from './lib.mjs';
import { runObjective } from './runner.mjs';

const [action, ...args] = process.argv.slice(2);
async function main() {
  if (action === 'doctor') {
    const registry = await projects();
    const results = {};
    for (const [slug, p] of Object.entries(registry)) {
      try { if (!p.local) throw new Error('Local repo not mapped'); await assertRepo(p.local); results[slug] = `ready: ${p.local}`; }
      catch (error) { results[slug] = `blocked: ${error.message}`; }
    }
    for (const [name, bin, argv] of [['Codex', 'codex', ['login', 'status']], ['Claude Code', 'claude', ['auth', 'status']]]) {
      try { await command(bin, argv, { timeout: 15_000, env: safeEnv() }); results[name] = 'CLI signed in'; }
      catch (error) { results[name] = `not verified: ${error.message}`; }
    }
    console.log(JSON.stringify({ stopped: await stopped(), limits: LIMITS, stateDir: STATE_DIR, results }, null, 2));
  } else if (action === 'objective') {
    console.log(JSON.stringify(await submit(args[0], args.slice(1).join(' ')), null, 2));
  } else if (action === 'run') {
    console.log(JSON.stringify(await runObjective(args[0]), null, 2));
  } else if (action === 'status') {
    console.log(JSON.stringify(args[0] ? await readObjective(args[0]) : { stopped: await stopped(), objectives: await listObjectives() }, null, 2));
  } else if (action === 'stop') {
    await stop(); console.log('JARVIS emergency stop set. Active model process will be terminated.');
  } else if (action === 'resume') {
    await resume(); console.log('JARVIS may run queued work again.');
  } else if (action === 'feedback') {
    await feedback(args[0], args.slice(1).join(' ')); console.log('Feedback saved.');
  } else if (action === 'vision') {
    if (!(await projects())[args[0]] || !args[1]) throw new Error('Usage: vision <project> <text>');
    await mkdir(join(STATE_DIR, 'memory'), { recursive: true, mode: 0o700 });
    await writeFile(join(STATE_DIR, 'memory', `${args[0]}.md`), args.slice(1).join(' ') + '\n', { mode: 0o600 });
    console.log('Vision saved.');
  } else if (action === 'configure') {
    const registry = await projects();
    if (!registry[args[0]]) throw new Error('Unknown project');
    const path = await assertRepo(args[1]);
    const overrides = await readJSON(join(STATE_DIR, 'projects.json'), {});
    overrides[args[0]] = { ...overrides[args[0]], local: path };
    await saveJSON(join(STATE_DIR, 'projects.json'), overrides);
    console.log(`${args[0]} mapped to ${path}`);
  } else if (action === 'configure-test') {
    if (!(await projects())[args[0]]) throw new Error('Unknown project');
    const commands = { 'npm:build': ['npm', 'run', 'build'], 'npm:test': ['npm', 'test'], 'node:test': ['node', '--test'] };
    if (!commands[args[1]]) throw new Error('Use npm:build, npm:test or node:test');
    const overrides = await readJSON(join(STATE_DIR, 'projects.json'), {});
    overrides[args[0]] = { ...overrides[args[0]], tests: [commands[args[1]]] };
    await saveJSON(join(STATE_DIR, 'projects.json'), overrides);
    console.log(`${args[0]} test set to ${args[1]}`);
  } else if (action === 'report') {
    console.log(JSON.stringify(dailyReport(await listObjectives(), args[0]), null, 2));
  } else if (action === 'serve') {
    const work = args.includes('--work');
    const { server, origin } = createServer({ work });
    server.listen(8788, '127.0.0.1', () => console.log(`JARVIS operator: ${origin} (${work ? 'queue worker enabled' : 'view only'})`));
  } else {
    console.log('JARVIS operator: doctor | objective <project> <text> | serve --work | run <id> | status [id] | report [YYYY-MM-DD] | feedback <project> <text> | vision <project> <text> | configure <project> <repo-path> | configure-test <project> npm:build|npm:test|node:test | stop | resume');
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
