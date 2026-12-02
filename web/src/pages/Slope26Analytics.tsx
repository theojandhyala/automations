import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/supabase';
import './slope26-analytics.css';

type DayCount = { day: string; n: number };
type CourseRow = { courseId: string; savedBests: number; riders: number; topBest: number; averageBest: number; threeStarBests: number };
type RatingRow = { courseId: string; votes: number; average: number };
type Analytics = {
  source?: string;
  asOf: number;
  accounts: { registered: number; today: number; week: number; month: number };
  registrations: DayCount[];
  live: { online: number | null; riding: number | null };
  activeParties: number;
  scores: { records: number; riders: number; courses: number; topScore: number; averageBest: number; updatedToday: number; updatedWeek: number };
  scoreHistory: DayCount[];
  courses: CourseRow[];
  ratings: RatingRow[];
  community: { friendLinks: number; pendingRequests: number; openChallenges: number; rankedMatches: number; rankedRiders: number; rankedWins: number; rankedLosses: number; rankedDraws: number };
};

const number = new Intl.NumberFormat('en-GB');
const dateLabel = (day: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const shortId = (id: string) => id.replace(/^(career|run|fieldlines|daily):?/i, '').slice(0, 16) || '—';

function Metric({ label, value, note, tone = 'blue' }: { label: string; value: number | null; note: string; tone?: string }) {
  return <article className={`s26-metric ${tone}`}><span>{label}</span><strong>{value == null ? '—' : number.format(value)}</strong><small>{note}</small></article>;
}

function WeekBars({ title, description, values }: { title: string; description: string; values: DayCount[] }) {
  const days = useMemo(() => {
    const byDay = new Map(values.map(row => [row.day, Number(row.n) || 0]));
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(); date.setUTCHours(12, 0, 0, 0); date.setUTCDate(date.getUTCDate() - (6 - index));
      const day = date.toISOString().slice(0, 10);
      return { day, value: byDay.get(day) ?? 0 };
    });
  }, [values]);
  const peak = Math.max(1, ...days.map(row => row.value));
  return <section className="s26-panel s26-chart-panel">
    <div className="s26-panel-head"><div><span className="s26-kicker">LAST SEVEN DAYS</span><h3>{title}</h3><p>{description}</p></div><span className="s26-chart-total">{number.format(days.reduce((sum, row) => sum + row.value, 0))}</span></div>
    <div className="s26-bars" role="img" aria-label={`${title}: ${days.map(row => `${dateLabel(row.day)} ${number.format(row.value)}`).join(', ')}`}>
      {days.map(row => <div className="s26-bar-day" key={row.day}><b>{number.format(row.value)}</b><span className="s26-bar-track"><i style={{ height: `${Math.max(3, row.value / peak * 100)}%` }} /></span><small>{dateLabel(row.day)}</small></div>)}
    </div>
  </section>;
}

export default function Slope26Analytics() {
  const [data, setData] = useState<Analytics | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    try { setError(''); setData(await api<Analytics>('/slope26/analytics')); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Game stats could not be reached.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 30_000);
    const onVisibility = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [refresh]);

  return <div className="s26-analytics">
    <header className="s26-hero">
      <div className="s26-hero-art" aria-hidden="true"><i /><i /><i /></div>
      <div className="s26-hero-copy"><span className="s26-kicker">J.A.R.V.I.S. / GAME INTELLIGENCE</span><h1>Slope 26</h1><p>The mountain at a glance. Accounts, recorded activity, saved scores, routes and rider ratings.</p></div>
      <div className="s26-live-block"><span><i /> PRIVATE LIVE FEED</span><b>{data ? `UPDATED ${new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(data.asOf)}` : loading ? 'CONNECTING' : 'WAITING FOR FEED'}</b><button type="button" onClick={() => { setLoading(true); void refresh(); }} disabled={loading}>{loading ? 'SYNCING' : 'REFRESH'}</button></div>
    </header>

    {data?.source && <p className="s26-note">{data.source}</p>}
    {error && <div className="s26-error" role="alert"><b>Feed unavailable</b><span>{error}</span><button type="button" onClick={() => { setLoading(true); void refresh(); }}>Try again</button></div>}
    {!data && loading && <div className="s26-loading" role="status"><span /> Loading mountain analytics…</div>}
    {data && <>
      <div className="s26-section-title"><div><span className="s26-kicker">LIVE SIGNAL</span><h2>Riders and growth</h2></div><span className="s26-feed-state"><i /> REFRESHES EVERY 30 SECONDS</span></div>
      <section className="s26-metrics" aria-label="Live game metrics">
        <Metric label="Online now" value={data.live.online} note={`${number.format(data.live.riding ?? 0)} riding on a course`} tone="ice" />
        <Metric label="Active parties" value={data.activeParties} note="Parties with a rider recently present" tone="violet" />
        <Metric label="Registered riders" value={data.accounts.registered} note={`+${number.format(data.accounts.today)} in the last 24 hours`} />
        <Metric label="New this week" value={data.accounts.week} note={`+${number.format(data.accounts.month)} in the last 30 days`} tone="green" />
      </section>

      <div className="s26-chart-grid">
        <WeekBars title="New accounts" description="Daily registrations across the game." values={data.registrations} />
        <WeekBars title="Personal best updates" description="Saved best-score records updated; this is not a count of every ride attempt." values={data.scoreHistory} />
      </div>

      <div className="s26-section-title"><div><span className="s26-kicker">RIDE DATA</span><h2>Scores and routes</h2></div><span className="s26-section-note">Saved personal bests only</span></div>
      <section className="s26-score-strip" aria-label="Score statistics">
        <Metric label="Saved bests" value={data.scores.records} note={`${number.format(data.scores.riders)} riders with records`} />
        <Metric label="Routes recorded" value={data.scores.courses} note={`${number.format(data.scores.updatedWeek)} bests improved this week`} tone="ice" />
        <Metric label="Highest score" value={data.scores.topScore} note="Best saved score across all runs" tone="amber" />
        <Metric label="Average best" value={data.scores.averageBest} note={`${number.format(data.scores.updatedToday)} bests improved today`} tone="green" />
      </section>

      <div className="s26-data-grid">
        <section className="s26-panel">
          <div className="s26-panel-head"><div><span className="s26-kicker">ROUTE PULSE</span><h3>Most recorded routes</h3><p>Ranked by riders with a saved best.</p></div></div>
          <div className="s26-table-wrap"><table><thead><tr><th>Course</th><th>Records</th><th>Top score</th><th>3 stars</th></tr></thead><tbody>
            {data.courses.map(course => <tr key={course.courseId}><td><b>{shortId(course.courseId)}</b></td><td>{number.format(course.savedBests)}</td><td>{number.format(course.topBest)}</td><td>{number.format(course.threeStarBests)}</td></tr>)}
            {!data.courses.length && <tr><td colSpan={4} className="s26-empty">No saved run scores yet.</td></tr>}
          </tbody></table></div>
        </section>
        <section className="s26-panel">
          <div className="s26-panel-head"><div><span className="s26-kicker">RIDER VOICE</span><h3>Course ratings</h3><p>Community averages from submitted ratings.</p></div></div>
          <div className="s26-rating-list">
            {data.ratings.map(row => <div className="s26-rating-row" key={row.courseId}><b>{shortId(row.courseId)}</b><span className="s26-rating-stars" aria-label={`${row.average} out of 5`}>{'★'.repeat(Math.round(Number(row.average)))}<i>{'★'.repeat(5 - Math.round(Number(row.average)))}</i></span><strong>{Number(row.average).toFixed(2)}</strong><small>{number.format(row.votes)} votes</small></div>)}
            {!data.ratings.length && <p className="s26-empty">Ratings will appear here when riders review a course.</p>}
          </div>
        </section>
      </div>

      <div className="s26-section-title"><div><span className="s26-kicker">COMMUNITY</span><h2>People riding together</h2></div></div>
      <section className="s26-community-grid" aria-label="Community statistics">
        <Metric label="Friend links" value={data.community.friendLinks} note={`${number.format(data.community.pendingRequests)} requests waiting`} tone="ice" />
        <Metric label="Open challenges" value={data.community.openChallenges} note="Challenges not yet completed" tone="violet" />
        <Metric label="Ranked matches" value={data.community.rankedMatches} note={`${number.format(data.community.rankedRiders)} riders have competed`} />
        <Metric label="Ranked results" value={data.community.rankedWins} note={`${number.format(data.community.rankedLosses)} losses · ${number.format(data.community.rankedDraws)} draws`} tone="green" />
      </section>
      <p className="s26-privacy-note">Owner-only view. Browse player names in the portfolio People view.</p>
    </>}
  </div>;
}
