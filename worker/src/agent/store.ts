import type Anthropic from '@anthropic-ai/sdk';
import {
  DEFAULT_LIMITS,
  EMPTY_USAGE,
  type AcceptanceCriterion,
  type AgentApproval,
  type AgentEvent,
  type AgentMessage,
  type AgentRun,
  type AgentTask,
  type ApprovalCategory,
  type EventType,
  type RunLimits,
  type RunStatus,
  type TaskStatus,
} from './types';

type Row = Record<string, unknown>;
const JSON_COLUMNS: Record<string, string[]> = {
  agent_runs: ['limits', 'usage', 'acceptance', 'last_review', 'report'],
  agent_events: ['data'],
  agent_approvals: ['tool_input'],
  agent_transcripts: ['messages', 'pending'],
};

function decode<T>(table: string, row: Row | null): T | null {
  if (!row) return null;
  const out: Row = { ...row };
  for (const col of JSON_COLUMNS[table] ?? []) {
    if (typeof out[col] === 'string') out[col] = JSON.parse(out[col] as string);
  }
  return out as T;
}

/** Keeps D1 rows bounded: a single oversized tool result must not break a run. */
export function clip(text: string, max = 12_000): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…[truncated ${text.length - max} characters]`;
}

export type BetaMessages = Anthropic.Beta.BetaMessageParam[];

export interface PendingToolResults {
  /** Results gathered so far, keyed by tool_use_id. */
  results: Record<string, Anthropic.Beta.BetaToolResultBlockParam>;
  /** Tool use ids, in the order the model emitted them. */
  order: string[];
  /** Tool use ids waiting on an owner approval decision. */
  waiting: string[];
}

export interface Transcript {
  run_id: string;
  kind: 'worker' | 'reviewer';
  round: number;
  messages: BetaMessages;
  pending: PendingToolResults | null;
  turns: number;
  closed: number;
  updated_at: string;
}

/**
 * Direct D1 repository for the agent tables. It deliberately does not reuse
 * the PostgREST-compatible OperationsDb layer: these tables are new, owned by
 * the agent, and need ordered appends and conditional status updates.
 */
export class AgentStore {
  constructor(readonly db: D1Database, readonly now: () => Date = () => new Date()) {}

  private ts(): string {
    return this.now().toISOString();
  }

  // ---------------------------------------------------------------- runs
  async createRun(input: {
    goal: string;
    title?: string;
    project_slug?: string | null;
    limits?: Partial<RunLimits>;
  }): Promise<AgentRun> {
    const id = crypto.randomUUID();
    const now = this.ts();
    const limits = { ...DEFAULT_LIMITS, ...(input.limits ?? {}) };
    const title = (input.title ?? input.goal.split('\n')[0] ?? 'Untitled run').slice(0, 120);
    await this.db
      .prepare(
        `INSERT INTO agent_runs (id,title,goal,project_slug,status,limits,usage,acceptance,next_step_at,created_at,updated_at)
         VALUES (?,?,?,?,'queued',?,?, '[]', ?, ?, ?)`,
      )
      .bind(id, title, input.goal, input.project_slug ?? null, JSON.stringify(limits), JSON.stringify(EMPTY_USAGE), now, now, now)
      .run();
    await this.addMessage(id, 'owner', input.goal, { consumed: true });
    await this.event(id, 'status', 'Run queued', { status: 'queued', goal: input.goal }, 'owner');
    return (await this.getRun(id))!;
  }

  async getRun(id: string): Promise<AgentRun | null> {
    const row = await this.db.prepare('SELECT * FROM agent_runs WHERE id = ?').bind(id).first<Row>();
    return decode<AgentRun>('agent_runs', row);
  }

  async listRuns(limit = 50): Promise<AgentRun[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM agent_runs ORDER BY created_at DESC LIMIT ?')
      .bind(limit)
      .all<Row>();
    return results.map((r) => decode<AgentRun>('agent_runs', r)!);
  }

  async runsNeedingAttention(staleBefore: string): Promise<AgentRun[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM agent_runs r
          WHERE ((r.status IN ('queued','planning','working','reviewing','reporting')
                  AND (r.heartbeat_at IS NULL OR r.heartbeat_at < ?))
              OR (r.status = 'awaiting_approval'
                  AND NOT EXISTS (SELECT 1 FROM agent_approvals a WHERE a.run_id = r.id AND a.status = 'pending')))
            AND (r.next_step_at IS NULL OR r.next_step_at <= ?)
          LIMIT 25`,
      )
      .bind(staleBefore, this.ts())
      .all<Row>();
    return results.map((r) => decode<AgentRun>('agent_runs', r)!);
  }

  /**
   * Patches a run. When `expect` is given the update only applies while the
   * run is still in one of those statuses, which is how a step that raced a
   * cancel or pause loses gracefully instead of overwriting the owner.
   */
  async updateRun(
    id: string,
    patch: Partial<Omit<AgentRun, 'id' | 'created_at'>>,
    expect?: RunStatus[],
  ): Promise<boolean> {
    const entries = Object.entries({ ...patch, updated_at: this.ts() }).filter(([, v]) => v !== undefined);
    const sets = entries.map(([k]) => `"${k}" = ?`).join(', ');
    const values = entries.map(([k, v]) =>
      (JSON_COLUMNS.agent_runs ?? []).includes(k) && v !== null ? JSON.stringify(v) : (v as string | number | null),
    );
    let sql = `UPDATE agent_runs SET ${sets} WHERE id = ?`;
    const binds: Array<string | number | null> = [...values, id];
    if (expect?.length) {
      sql += ` AND status IN (${expect.map(() => '?').join(',')})`;
      binds.push(...expect);
    }
    const result = await this.db.prepare(sql).bind(...binds).run();
    return (result.meta.changes ?? 0) > 0;
  }

  async setStatus(id: string, status: RunStatus, extra: Partial<AgentRun> = {}, expect?: RunStatus[]): Promise<boolean> {
    const terminal = ['succeeded', 'failed', 'cancelled', 'limit_reached'].includes(status);
    const ok = await this.updateRun(
      id,
      { ...extra, status, ...(terminal ? { finished_at: this.ts(), next_step_at: null } : {}) },
      expect,
    );
    if (ok) await this.event(id, 'status', `Status → ${status.replace(/_/g, ' ')}`, { status, ...pickReason(extra) });
    return ok;
  }

  // ------------------------------------------------------------ messages
  /**
   * Owner messages stay unconsumed until a model turn has actually seen them.
   * The opening goal is consumed at birth because the planner reads it directly.
   */
  async addMessage(
    runId: string,
    author: AgentMessage['author'],
    body: string,
    opts: { consumed?: boolean } = {},
  ): Promise<AgentMessage> {
    const id = crypto.randomUUID();
    const at = this.ts();
    const consumed = author !== 'owner' || opts.consumed ? at : null;
    await this.db
      .prepare('INSERT INTO agent_messages (id,run_id,author,body,created_at,consumed_at) VALUES (?,?,?,?,?,?)')
      .bind(id, runId, author, body, at, consumed)
      .run();
    if (author === 'owner' && !opts.consumed) await this.event(runId, 'message', 'Owner message', { body }, 'owner');
    if (author === 'jarvis') await this.event(runId, 'message', 'Jarvis message', { body }, 'jarvis');
    return { id, run_id: runId, author, body, created_at: at, consumed_at: consumed };
  }

  async listMessages(runId: string): Promise<AgentMessage[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM agent_messages WHERE run_id = ? ORDER BY created_at, rowid')
      .bind(runId)
      .all<AgentMessage>();
    return results;
  }

  async takeUnconsumedOwnerMessages(runId: string): Promise<AgentMessage[]> {
    const { results } = await this.db
      .prepare(
        "SELECT * FROM agent_messages WHERE run_id = ? AND author = 'owner' AND consumed_at IS NULL ORDER BY created_at, rowid",
      )
      .bind(runId)
      .all<AgentMessage>();
    if (results.length) {
      const now = this.ts();
      await this.db.batch(
        results.map((m) => this.db.prepare('UPDATE agent_messages SET consumed_at = ? WHERE id = ?').bind(now, m.id)),
      );
    }
    return results;
  }

  async hasUnconsumedOwnerMessages(runId: string): Promise<boolean> {
    const row = await this.db
      .prepare("SELECT 1 AS x FROM agent_messages WHERE run_id = ? AND author = 'owner' AND consumed_at IS NULL LIMIT 1")
      .bind(runId)
      .first();
    return Boolean(row);
  }

  // --------------------------------------------------------------- tasks
  async listTasks(runId: string): Promise<AgentTask[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM agent_tasks WHERE run_id = ? ORDER BY position')
      .bind(runId)
      .all<AgentTask>();
    return results;
  }

  async addTasks(
    runId: string,
    tasks: Array<{ title: string; detail?: string | null }>,
    origin: AgentTask['origin'],
    round: number,
  ): Promise<AgentTask[]> {
    if (!tasks.length) return [];
    const row = await this.db
      .prepare('SELECT COALESCE(MAX(position), 0) AS p FROM agent_tasks WHERE run_id = ?')
      .bind(runId)
      .first<{ p: number }>();
    let position = row?.p ?? 0;
    const now = this.ts();
    const created: AgentTask[] = tasks.map((t) => ({
      id: crypto.randomUUID(),
      run_id: runId,
      position: ++position,
      title: t.title.slice(0, 200),
      detail: t.detail?.slice(0, 2000) ?? null,
      status: 'pending',
      origin,
      round,
      result: null,
      created_at: now,
      updated_at: now,
    }));
    await this.db.batch(
      created.map((t) =>
        this.db
          .prepare(
            'INSERT INTO agent_tasks (id,run_id,position,title,detail,status,origin,round,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
          )
          .bind(t.id, runId, t.position, t.title, t.detail, t.status, origin, round, now, now),
      ),
    );
    return created;
  }

  async updateTask(runId: string, taskId: string, status: TaskStatus, result?: string | null): Promise<AgentTask | null> {
    await this.db
      .prepare('UPDATE agent_tasks SET status = ?, result = COALESCE(?, result), updated_at = ? WHERE id = ? AND run_id = ?')
      .bind(status, result ?? null, this.ts(), taskId, runId)
      .run();
    return this.db.prepare('SELECT * FROM agent_tasks WHERE id = ? AND run_id = ?').bind(taskId, runId).first<AgentTask>();
  }

  // -------------------------------------------------------------- events
  async event(
    runId: string,
    type: EventType,
    title: string,
    data: unknown = null,
    actor = 'system',
  ): Promise<void> {
    await this.db
      .prepare('INSERT INTO agent_events (run_id,at,type,actor,title,data) VALUES (?,?,?,?,?,?)')
      .bind(runId, this.ts(), type, actor, title.slice(0, 500), data === null ? null : clip(JSON.stringify(data), 20_000))
      .run()
      .catch(async (err) => {
        // A clipped JSON string is no longer valid JSON; store it as a string value instead.
        if (data !== null && String(err).includes('CHECK')) {
          await this.db
            .prepare('INSERT INTO agent_events (run_id,at,type,actor,title,data) VALUES (?,?,?,?,?,?)')
            .bind(runId, this.ts(), type, actor, title.slice(0, 500), JSON.stringify({ clipped: clip(JSON.stringify(data), 18_000) }))
            .run();
          return;
        }
        throw err;
      });
  }

  async listEvents(runId: string, afterSeq = 0, limit = 200): Promise<AgentEvent[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM agent_events WHERE run_id = ? AND seq > ? ORDER BY seq LIMIT ?')
      .bind(runId, afterSeq, limit)
      .all<Row>();
    return results.map((r) => decode<AgentEvent>('agent_events', r)!);
  }

  async ledger(runId: string, types: EventType[]): Promise<AgentEvent[]> {
    const { results } = await this.db
      .prepare(
        `SELECT * FROM agent_events WHERE run_id = ? AND type IN (${types.map(() => '?').join(',')}) ORDER BY seq`,
      )
      .bind(runId, ...types)
      .all<Row>();
    return results.map((r) => decode<AgentEvent>('agent_events', r)!);
  }

  // ----------------------------------------------------------- approvals
  async createApproval(input: {
    run_id: string;
    category: ApprovalCategory;
    tool_name: string;
    tool_use_id: string;
    tool_input: Record<string, unknown>;
    summary: string;
  }): Promise<AgentApproval> {
    const id = crypto.randomUUID();
    const now = this.ts();
    await this.db
      .prepare(
        'INSERT INTO agent_approvals (id,run_id,status,category,tool_name,tool_use_id,tool_input,summary,requested_at) VALUES (?,?,?,?,?,?,?,?,?)',
      )
      .bind(id, input.run_id, 'pending', input.category, input.tool_name, input.tool_use_id, JSON.stringify(input.tool_input), input.summary, now)
      .run();
    await this.event(input.run_id, 'approval', `Approval requested: ${input.summary}`, {
      approval_id: id,
      category: input.category,
      tool: input.tool_name,
      input: input.tool_input,
    });
    return (await this.getApproval(id))!;
  }

  async getApproval(id: string): Promise<AgentApproval | null> {
    const row = await this.db.prepare('SELECT * FROM agent_approvals WHERE id = ?').bind(id).first<Row>();
    return decode<AgentApproval>('agent_approvals', row);
  }

  async listApprovals(runId: string): Promise<AgentApproval[]> {
    const { results } = await this.db
      .prepare('SELECT * FROM agent_approvals WHERE run_id = ? ORDER BY requested_at')
      .bind(runId)
      .all<Row>();
    return results.map((r) => decode<AgentApproval>('agent_approvals', r)!);
  }

  async decideApproval(id: string, status: 'approved' | 'rejected' | 'cancelled', note?: string): Promise<boolean> {
    const result = await this.db
      .prepare("UPDATE agent_approvals SET status = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status = 'pending'")
      .bind(status, this.ts(), note ?? null, id)
      .run();
    return (result.meta.changes ?? 0) > 0;
  }

  async approvalsForToolUses(runId: string, toolUseIds: string[]): Promise<AgentApproval[]> {
    if (!toolUseIds.length) return [];
    const { results } = await this.db
      .prepare(
        `SELECT * FROM agent_approvals WHERE run_id = ? AND tool_use_id IN (${toolUseIds.map(() => '?').join(',')})`,
      )
      .bind(runId, ...toolUseIds)
      .all<Row>();
    return results.map((r) => decode<AgentApproval>('agent_approvals', r)!);
  }

  // --------------------------------------------------------- transcripts
  async getTranscript(runId: string, kind: Transcript['kind'], round: number): Promise<Transcript | null> {
    const row = await this.db
      .prepare('SELECT * FROM agent_transcripts WHERE run_id = ? AND kind = ? AND round = ?')
      .bind(runId, kind, round)
      .first<Row>();
    return decode<Transcript>('agent_transcripts', row);
  }

  async saveTranscript(t: Pick<Transcript, 'run_id' | 'kind' | 'round' | 'messages' | 'pending' | 'turns' | 'closed'>): Promise<void> {
    const body = JSON.stringify(t.messages);
    if (body.length > 1_800_000) throw new Error('Transcript exceeded the storage bound; the pass must be closed.');
    await this.db
      .prepare(
        `INSERT INTO agent_transcripts (run_id,kind,round,messages,pending,turns,closed,updated_at) VALUES (?,?,?,?,?,?,?,?)
         ON CONFLICT (run_id,kind,round) DO UPDATE SET messages = excluded.messages, pending = excluded.pending,
           turns = excluded.turns, closed = excluded.closed, updated_at = excluded.updated_at`,
      )
      .bind(t.run_id, t.kind, t.round, body, t.pending ? JSON.stringify(t.pending) : null, t.turns, t.closed, this.ts())
      .run();
  }

  async setAcceptance(runId: string, acceptance: AcceptanceCriterion[]): Promise<void> {
    await this.updateRun(runId, { acceptance });
  }
}

function pickReason(extra: Partial<AgentRun>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (extra.blocker) out.blocker = extra.blocker;
  if (extra.error) out.error = extra.error;
  return out;
}
