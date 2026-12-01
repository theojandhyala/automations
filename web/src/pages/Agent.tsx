import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ACTIVE,
  DONE,
  STATUS_LABEL,
  WAITING,
  agentApi,
  elapsed,
  tone,
  usd,
  type AgentStatus,
  type Approval,
  type Project,
  type Run,
  type RunEvent,
  type RunSummary,
  type Snapshot,
} from '../lib/agent';

/* ------------------------------------------------------------------ shared */

function StatusPill({ status }: { status: RunSummary['status'] }) {
  return <span className={`jx-pill ${tone(status)}`}><i />{STATUS_LABEL[status]}</span>;
}

function useTick(active: boolean, ms = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [active, ms]);
  return now;
}

function notify(title: string, body: string, url: string) {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    const n = new Notification(title, { body, tag: url });
    n.onclick = () => { window.focus(); window.location.assign(url); };
  } catch { /* notifications are best effort */ }
}

function NotificationToggle() {
  const [perm, setPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  if (perm === 'unsupported' || perm === 'granted') return null;
  return (
    <button className="jx-ghost" onClick={async () => setPerm(await Notification.requestPermission())}>
      Enable alerts on this device
    </button>
  );
}

/* --------------------------------------------------------------- home page */

export function AgentHome() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [goal, setGoal] = useState('');
  const [project, setProject] = useState<string>('');
  const [limits, setLimits] = useState({ max_rounds: 5, max_cost_usd: 15, max_minutes: 240 });
  const [busy, setBusy] = useState(false);
  const anyActive = runs?.some((r) => ACTIVE.includes(r.status)) ?? false;
  const now = useTick(anyActive, 5000);

  const load = useCallback(async () => {
    try {
      const [s, p, r] = await Promise.all([agentApi.status(), agentApi.projects(), agentApi.runs()]);
      setStatus(s); setProjects(p.projects); setRuns(r.runs); setError(null);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }, []);
  useEffect(() => { void load(); const id = setInterval(load, 8000); return () => clearInterval(id); }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (goal.trim().length < 5) return;
    setBusy(true);
    try {
      const { run } = await agentApi.create({ goal: goal.trim(), project_slug: project || null, limits });
      navigate(`/agent/${run.id}`);
    } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }

  const missing = status ? [
    !status.claude && 'Claude (ANTHROPIC_API_KEY)',
    !status.github && 'GitHub (GITHUB_TOKEN)',
    !status.durable_runner && 'Durable runner binding',
  ].filter(Boolean) : [];

  return (
    <div className="jx">
      <form className="jx-card jx-composer" onSubmit={submit}>
        <header><b>New goal</b><small>Jarvis plans it, works it in the background, has it independently reviewed, and keeps improving until it passes or a limit is hit.</small></header>
        <textarea
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="e.g. Update Slope 26 to Build 51: add the night-skiing route notes, bump the README build list, and make sure CI passes."
          rows={5}
          required
        />
        <div className="jx-composer-row">
          <label>Project
            <select value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">Let Jarvis decide</option>
              {projects.map((p) => <option key={p.slug} value={p.slug}>{p.name}</option>)}
            </select>
          </label>
          <label>Rounds<input type="number" min={1} max={20} value={limits.max_rounds} onChange={(e) => setLimits({ ...limits, max_rounds: Number(e.target.value) })} /></label>
          <label>Budget $<input type="number" min={1} max={500} step={1} value={limits.max_cost_usd} onChange={(e) => setLimits({ ...limits, max_cost_usd: Number(e.target.value) })} /></label>
          <label>Minutes<input type="number" min={5} max={1440} value={limits.max_minutes} onChange={(e) => setLimits({ ...limits, max_minutes: Number(e.target.value) })} /></label>
          <button className="jx-primary" disabled={busy || goal.trim().length < 5}>{busy ? 'Starting…' : 'Start run'}</button>
        </div>
        {missing.length > 0 && <p className="jx-warn">Not configured yet: {missing.join(', ')}. Runs will stop with a clear blocker until these are set.</p>}
        {status && <p className="jx-muted">Worker {status.models.worker} · reviewer {status.models.reviewer} · push alerts {status.push_notifications ? 'on' : 'off (in-app only)'}</p>}
      </form>

      {error && <p className="jx-error">{error}</p>}

      <section className="jx-card">
        <header><b>Runs</b><NotificationToggle /></header>
        {runs === null ? <p className="jx-muted">Loading…</p> : runs.length === 0 ? <p className="jx-muted">No runs yet. Give Jarvis a goal above.</p> : (
          <ul className="jx-runs">
            {runs.map((r) => (
              <li key={r.id}>
                <Link to={`/agent/${r.id}`}>
                  <span className="jx-run-title"><b>{r.title}</b><small>{r.current_action ?? r.blocker ?? (r.project_slug ?? 'cross-project')}</small></span>
                  <span className="jx-run-meta">
                    <StatusPill status={r.status} />
                    <small>R{r.round} · {elapsed(r.started_at ?? r.created_at, DONE.includes(r.status) ? r.finished_at : null, now)} · {usd(r.usage.cost_usd)}</small>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- run view */

const EVENT_ICON: Record<string, string> = {
  status: '◆', plan: '☰', action: '▸', tool_call: '▸', tool_result: '·', note: '✎', message: '✉', review: '⚖',
  approval: '⚑', change: '⎇', commit: '●', deploy: '⇪', check: '✓', decision: '◇', usage: '$', error: '!', report: '★',
};
const AUDIT_TYPES = new Set(['commit', 'change', 'deploy', 'check', 'approval', 'review', 'decision', 'report', 'error', 'status', 'plan']);

export function AgentRunView() {
  const { runId = '' } = useParams();
  const [snap, setSnap] = useState<Omit<Snapshot, 'events'> | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'audit'>('all');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const cursor = useRef({ after: 0, since: null as string | null });
  const logRef = useRef<HTMLDivElement>(null);

  // Long-poll loop: resumes after refresh from seq 0, so the full history reloads.
  useEffect(() => {
    let stop = false;
    const controller = new AbortController();
    cursor.current = { after: 0, since: null };
    setEvents([]); setSnap(null);
    (async () => {
      let first = true;
      while (!stop) {
        try {
          const next = await agentApi.live(runId, cursor.current.after, cursor.current.since, first ? 0 : 20, controller.signal);
          first = false;
          if (stop) break;
          const { events: fresh, ...rest } = next;
          setSnap(rest);
          if (fresh.length) {
            setEvents((prev) => [...prev, ...fresh]);
            cursor.current.after = fresh[fresh.length - 1]!.seq;
            for (const e of fresh) {
              const kind = e.data && typeof e.data === 'object' ? (e.data as { notify?: string }).notify : undefined;
              if (kind && document.visibilityState !== 'visible') notify(e.title.split(':')[0] ?? 'Jarvis', rest.run.title, `/agent/${runId}`);
            }
          }
          cursor.current.since = rest.run.updated_at;
          setError(null);
        } catch (err) {
          if (stop) break;
          setError(err instanceof Error ? err.message : String(err));
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
    })();
    return () => { stop = true; controller.abort(); };
  }, [runId]);

  useEffect(() => {
    const el = logRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  const run = snap?.run;
  const live = run ? ACTIVE.includes(run.status) || WAITING.includes(run.status) : false;
  const now = useTick(live);
  const shown = useMemo(() => events.filter((e) => e.type !== 'usage' && (filter === 'all' || AUDIT_TYPES.has(e.type))), [events, filter]);

  async function act(verb: 'pause' | 'resume' | 'cancel' | 'retry') {
    if (verb === 'cancel' && !confirm('Cancel this run? Work already committed stays on its branch.')) return;
    try { await agentApi.control(runId, verb); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!draft.trim()) return;
    setSending(true);
    try { await agentApi.message(runId, draft.trim()); setDraft(''); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    finally { setSending(false); }
  }

  if (!run || !snap) {
    return <div className="jx"><p className="jx-muted">{error ?? 'Connecting to run…'}</p></div>;
  }

  const pending = snap.approvals.filter((a) => a.status === 'pending');
  const doneTasks = snap.tasks.filter((t) => t.status === 'done').length;
  const costPct = Math.min(100, (run.usage.cost_usd / run.limits.max_cost_usd) * 100);

  return (
    <div className="jx jx-run">
      <section className="jx-card jx-head">
        <div className="jx-head-top">
          <Link to="/agent" className="jx-back">‹ Runs</Link>
          <StatusPill status={run.status} />
        </div>
        <h2>{run.title}</h2>
        <p className="jx-current">{run.current_action ?? (DONE.includes(run.status) ? 'Finished' : '—')}</p>
        <dl className="jx-stats">
          <div><dt>Elapsed</dt><dd>{elapsed(run.started_at ?? run.created_at, run.finished_at, now)}</dd></div>
          <div><dt>Round</dt><dd>{run.round} / {run.limits.max_rounds}</dd></div>
          <div><dt>Tasks</dt><dd>{doneTasks} / {snap.tasks.length}</dd></div>
          <div><dt>Spend</dt><dd>{usd(run.usage.cost_usd)} <small>of {usd(run.limits.max_cost_usd)}</small><span className="jx-meter"><i style={{ width: `${costPct}%` }} /></span></dd></div>
        </dl>
        <div className="jx-controls">
          {ACTIVE.includes(run.status) && <button onClick={() => act('pause')}>Pause</button>}
          {WAITING.includes(run.status) && run.status !== 'awaiting_approval' && <button onClick={() => act('resume')}>Resume</button>}
          {(run.status === 'failed' || run.status === 'limit_reached' || run.status === 'cancelled') && <button onClick={() => act('retry')}>Retry / continue</button>}
          {!DONE.includes(run.status) && <button className="jx-danger" onClick={() => act('cancel')}>Cancel</button>}
          <NotificationToggle />
        </div>
        {error && <p className="jx-error">{error}</p>}
      </section>

      {run.blocker && !DONE.includes(run.status) && (
        <section className="jx-card jx-blocker">
          <b>{run.status === 'awaiting_input' ? 'Jarvis needs your input' : 'Blocker'}</b>
          <p>{run.blocker}</p>
          {run.status === 'awaiting_input' && <small>Reply in the thread below; the run resumes automatically.</small>}
        </section>
      )}

      {pending.length > 0 && (
        <section className="jx-card jx-approvals">
          <header><b>Approval required</b><small>Nothing below runs until you decide.</small></header>
          {pending.map((a) => <ApprovalCard key={a.id} runId={runId} approval={a} onError={setError} />)}
        </section>
      )}

      {run.report && <ReportCard run={run} />}

      <div className="jx-grid">
        <section className="jx-card">
          <header><b>Plan</b><small>{run.plan_summary ?? 'Planning…'}</small></header>
          <ol className="jx-tasks">
            {snap.tasks.map((t) => (
              <li key={t.id} className={t.status}>
                <i aria-hidden />
                <span><b>{t.title}</b>{t.origin !== 'plan' && <em>{t.origin === 'review' ? `review · round ${t.round}` : t.origin}</em>}{t.result && <small>{t.result}</small>}</span>
              </li>
            ))}
          </ol>
          {run.acceptance.length > 0 && <>
            <h4>Acceptance criteria</h4>
            <ul className="jx-criteria">
              {run.acceptance.map((c) => (
                <li key={c.id} className={c.status}><b>{c.id}</b><span>{c.text}{c.evidence && <small>{c.evidence}</small>}</span></li>
              ))}
            </ul>
          </>}
          {run.last_review && <p className="jx-review"><b>Round {run.last_review.round} review: {run.last_review.verdict}</b> — {run.last_review.summary}</p>}
        </section>

        <section className="jx-card jx-log-card">
          <header>
            <b>Live activity</b>
            <span className="jx-tabs">
              <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All</button>
              <button className={filter === 'audit' ? 'on' : ''} onClick={() => setFilter('audit')}>Audit trail</button>
            </span>
          </header>
          <div className="jx-log" ref={logRef}>
            {shown.map((e) => <EventRow key={e.seq} event={e} />)}
            {ACTIVE.includes(run.status) && <div className="jx-log-live"><i />{run.current_action ?? 'Working'}</div>}
          </div>
        </section>
      </div>

      <section className="jx-card jx-thread">
        <header><b>Thread</b><small>Messages reach Jarvis on its next step, even mid-run. Messaging a finished run reopens it.</small></header>
        <ul>
          {snap.messages.map((m) => (
            <li key={m.id} className={m.author}><small>{m.author === 'owner' ? 'You' : 'Jarvis'} · {new Date(m.created_at).toLocaleString()}{m.author === 'owner' && !m.consumed_at ? ' · not yet seen' : ''}</small><p>{m.body}</p></li>
          ))}
        </ul>
        <form onSubmit={send}>
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={2} placeholder={run.status === 'awaiting_input' ? 'Answer Jarvis…' : 'Add direction or a follow-up goal…'} />
          <button className="jx-primary" disabled={sending || !draft.trim()}>{sending ? 'Sending…' : 'Send'}</button>
        </form>
      </section>
    </div>
  );
}

function ApprovalCard({ runId, approval, onError }: { runId: string; approval: Approval; onError: (e: string) => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  async function decide(decision: 'approved' | 'rejected') {
    setBusy(true);
    try { await agentApi.decide(runId, approval.id, decision, note || undefined); }
    catch (err) { onError(err instanceof Error ? err.message : String(err)); }
    finally { setBusy(false); }
  }
  return (
    <article className="jx-approval">
      <span className="jx-tag">{approval.category.replace(/_/g, ' ')}</span>
      <b>{approval.summary}</b>
      <details><summary>Exact call ({approval.tool_name})</summary><pre>{JSON.stringify(approval.tool_input, null, 2)}</pre></details>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note to Jarvis" />
      <div>
        <button className="jx-primary" disabled={busy} onClick={() => decide('approved')}>Approve</button>
        <button className="jx-danger" disabled={busy} onClick={() => decide('rejected')}>Decline</button>
      </div>
    </article>
  );
}

function ReportCard({ run }: { run: Run }) {
  const r = run.report!;
  const section = (title: string, items: string[]) => items.length > 0 && (
    <div><h4>{title}</h4><ul>{items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
  );
  return (
    <section className={`jx-card jx-report ${tone(r.outcome)}`}>
      <header><b>Final report</b><small>{STATUS_LABEL[r.outcome]}{r.generated_by === 'ledger' ? ' · built from the audit ledger' : ''}</small></header>
      <p>{r.summary}</p>
      <div className="jx-report-grid">
        {section('What changed', r.changed)}
        {section('What shipped', r.shipped)}
        {section('Verification evidence', r.verification)}
        {section('Remaining issues', r.remaining_issues)}
        {section('Suggested next improvements', r.next_improvements)}
      </div>
    </section>
  );
}

function EventRow({ event }: { event: RunEvent }) {
  const [open, setOpen] = useState(false);
  const hasData = event.data && Object.keys(event.data).length > 0;
  return (
    <div className={`jx-event ${event.type}`}>
      <button onClick={() => hasData && setOpen(!open)} aria-expanded={open}>
        <i>{EVENT_ICON[event.type] ?? '·'}</i>
        <time>{new Date(event.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
        <span>{event.actor !== 'system' && <em>{event.actor}</em>}{event.title}</span>
      </button>
      {open && hasData && <pre>{JSON.stringify(event.data, null, 2)}</pre>}
    </div>
  );
}
