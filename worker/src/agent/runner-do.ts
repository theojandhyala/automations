import { DurableObject } from 'cloudflare:workers';
import { errorFields, log } from '../lib/log';
import { stepRun } from './engine';
import type { AgentEnv } from './types';

/**
 * One Durable Object per run drives it forward with alarms: each alarm runs a
 * single bounded step and schedules the next. Alarms persist across deploys and
 * evictions and are retried by the platform if a step crashes, so a run keeps
 * going without any browser tab open. All run state lives in D1; the object
 * only remembers which run it owns.
 */
export class AgentRunner extends DurableObject<AgentEnv> {
  /** Wakes the run now (new run, owner message, approval, resume). */
  async poke(runId: string): Promise<void> {
    await this.ctx.storage.put('runId', runId);
    const current = await this.ctx.storage.getAlarm();
    const soon = Date.now() + 50;
    if (current === null || current > soon) await this.ctx.storage.setAlarm(soon);
  }

  async alarm(): Promise<void> {
    const runId = await this.ctx.storage.get<string>('runId');
    if (!runId) return;
    try {
      const outcome = await stepRun(this.env, runId);
      if (outcome.next === 'now') await this.ctx.storage.setAlarm(Date.now() + 100);
      else if (outcome.next === 'later') await this.ctx.storage.setAlarm(Date.now() + outcome.delayMs);
    } catch (err) {
      // stepRun records its own failures; this only guards infrastructure errors.
      log.error('agent alarm failed', { run_id: runId, ...errorFields(err) });
      await this.ctx.storage.setAlarm(Date.now() + 30_000);
    }
  }
}
