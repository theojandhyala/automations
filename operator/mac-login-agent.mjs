#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { commissioned, STATE_DIR } from './lib.mjs';

const label = 'com.theojandhyala.jarvis-operator';
const source = dirname(dirname(fileURLToPath(import.meta.url)));
const target = join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`);
const escapeXML = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const string = value => `<string>${escapeXML(value)}</string>`;
const path = [join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');

export function plist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key>${string(label)}
<key>ProgramArguments</key><array>${string('/opt/homebrew/bin/node')}${string(join(source, 'operator', 'cli.mjs'))}${string('serve')}${string('--work')}</array>
<key>WorkingDirectory</key>${string(source)}
<key>EnvironmentVariables</key><dict><key>PATH</key>${string(path)}<key>JARVIS_STATE_DIR</key>${string(STATE_DIR)}</dict>
<key>RunAtLoad</key><true/>
<key>StandardOutPath</key>${string(join(STATE_DIR, 'launch-out.log'))}
<key>StandardErrorPath</key>${string(join(STATE_DIR, 'launch-error.log'))}
</dict></plist>\n`;
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('Mac login agent is only supported on macOS');
  if (process.argv[2] === '--print') { process.stdout.write(plist()); return; }
  if (process.argv.length > 2) throw new Error('Use --print to preview, or no argument to install');
  if (!await commissioned()) throw new Error('Finish and commission a supervised objective before installing the queue worker');
  const existing = await readFile(target, 'utf8').catch(error => error.code === 'ENOENT' ? null : Promise.reject(error));
  if (existing && existing !== plist()) throw new Error(`A different login agent already exists at ${target}; inspect it before replacing anything`);
  const domain = `gui/${process.getuid()}`;
  if (spawnSync('/bin/launchctl', ['print', `${domain}/${label}`], { stdio: 'ignore' }).status === 0) {
    console.log('JARVIS is already loaded at login. No change made.');
    return;
  }
  try {
    const response = await fetch('http://127.0.0.1:8788/api/state', { signal: AbortSignal.timeout(1000) });
    if (response) throw new Error('Port 8788 is in use. Stop the manually started operator server before installing.');
  } catch (error) { if (error.name !== 'TimeoutError' && error.cause?.code !== 'ECONNREFUSED') throw error; }
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  if (!existing) await writeFile(target, plist(), { mode: 0o600, flag: 'wx' });
  const result = spawnSync('/bin/launchctl', ['bootstrap', domain, target], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Saved ${target}, but launchctl could not start it: ${(result.stderr || '').trim()}`);
  console.log('JARVIS will start at Mac login. Local screen: http://127.0.0.1:8788');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1; });
