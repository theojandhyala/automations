import { log } from '../lib/log';
import type { AgentStore } from './store';
import type { AgentEnv, AgentRun } from './types';

export type NotifyKind = 'approval_needed' | 'input_needed' | 'finished' | 'failed';

const TITLES: Record<NotifyKind, string> = {
  approval_needed: 'Jarvis needs your approval',
  input_needed: 'Jarvis needs your input',
  finished: 'Jarvis run finished',
  failed: 'Jarvis run stopped',
};

/**
 * Every notification is an event (the open dashboard turns it into a browser
 * notification). When AGENT_NOTIFY_WEBHOOK_URL is set it is also pushed there:
 * ntfy topics get a phone-friendly plain-text push, anything else a JSON POST
 * (Slack/Discord-style relays, Pushover proxies, a Shortcuts webhook). Delivery
 * failure is logged and never affects the run.
 */
export async function notifyOwner(env: AgentEnv, store: AgentStore, run: AgentRun, kind: NotifyKind, message: string): Promise<void> {
  const url = `${env.PUBLIC_BASE_URL?.replace(/\/$/, '') ?? ''}/agent/${run.id}`;
  const configured = Boolean(env.AGENT_NOTIFY_WEBHOOK_URL);
  let delivered = false;
  if (configured) {
    try {
      const target = new URL(env.AGENT_NOTIFY_WEBHOOK_URL!);
      const isNtfy = target.hostname === 'ntfy.sh' || target.hostname.startsWith('ntfy.');
      const res = await fetch(target.href, isNtfy
        ? {
            method: 'POST',
            headers: { Title: TITLES[kind], Click: url, Tags: kind === 'finished' ? 'white_check_mark' : kind === 'failed' ? 'warning' : 'bell', Priority: kind === 'finished' ? '3' : '4' },
            body: `${run.title}: ${message}`.slice(0, 1000),
          }
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: TITLES[kind], text: `${run.title}: ${message}`, url, run_id: run.id, status: run.status, kind }),
          });
      delivered = res.ok;
    } catch (err) {
      log.warn('agent notification failed', { run_id: run.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  await store.event(run.id, 'message', `${TITLES[kind]}: ${message}`.slice(0, 300), {
    notify: kind,
    message,
    url,
    push: configured ? (delivered ? 'delivered' : 'failed') : 'not_configured',
  });
}
