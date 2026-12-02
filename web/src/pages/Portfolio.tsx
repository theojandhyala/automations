import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, supabase } from "../lib/supabase";
import ArcReactorMark from "../components/ArcReactorMark";
import PortfolioReactor from "../components/PortfolioReactor";
import "./portfolio.css";

type Metric = { label: string; value: number | null; note: string };
type Business = {
  id: string;
  name: string;
  category: string;
  mark: string;
  color: string;
  detail: string;
  source: string;
  status: string;
  capturedAt: string | null;
  metrics: Metric[];
  activity?: { label: string; days: { day: string; count: number }[] } | null;
  issue: string | null;
  workspace?: string;
  website?: string;
};
type Payload = { capturedAt: string; apps: Business[] };
type Person = {
  id: string;
  name: string;
  detail?: string;
  email?: string;
  joined: string | number;
  lastSeen?: number | null;
  savedBests?: number;
  topScore?: number | null;
  rankRating?: number | null;
  rankedWins?: number | null;
  level?: number;
  grit?: number;
  experience?: string | null;
  onboarded?: boolean;
  profilePro?: boolean;
  stage?: string;
  updated?: number;
  enquiries?: number;
};
type People = {
  rows: Person[];
  total: number | null;
  offset: number;
  limit: number;
  issue?: string;
  capturedAt?: string;
};
const brandArtwork: Record<string, string> = {
  deadset: "/brand/deadset-lockup.png",
  cast: "/brand/portfolio/cast.webp",
  slope26: "/brand/portfolio/slope26.webp",
  unrivalled: "/brand/portfolio/unrivalled.webp",
  lifescore: "/brand/portfolio/lifescore.webp",
  reclaim: "/brand/portfolio/reclaim.webp",
  myseason: "/brand/portfolio/myseason.webp",
  genius: "/brand/portfolio/genius.webp",
  kifaru: "/brand/portfolio/kifaru.webp",
  spirulina: "/brand/portfolio/spirulina.webp",
};

function BusinessArt({ app }: { app: Business }) {
  const asset = brandArtwork[app.id];
  return (
    <div className="pf-brand-art" aria-hidden="true">
      {asset ? <img src={asset} alt="" /> : <span>{app.mark}</span>}
    </div>
  );
}

const fmt = (v: number | null) =>
  v == null ? "—" : new Intl.NumberFormat("en-GB").format(v);
const time = (v: string) =>
  new Date(v).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "Europe/London",
  });
const statusName = (v: string) =>
  v === "connected"
    ? "Connected"
    : v === "stale"
      ? "Snapshot delayed"
      : v === "error"
        ? "Needs attention"
        : "Not connected";
function joined(v: string | number) {
  const d = new Date(
    typeof v === "string" && !v.includes("T") ? v.replace(" ", "T") + "Z" : v,
  );
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
}
type Column = { label: string; value: (person: Person) => string };

function directoryColumns(app: string, tab: string): Column[] {
  if (app === "slope26")
    return [
      { label: "Rider title", value: (p) => p.detail || "—" },
      { label: "Saved bests", value: (p) => fmt(p.savedBests ?? null) },
      { label: "Top score", value: (p) => fmt(p.topScore ?? null) },
      { label: "Rating", value: (p) => fmt(p.rankRating ?? null) },
      { label: "Ranked wins", value: (p) => fmt(p.rankedWins ?? null) },
      {
        label: "Last heartbeat",
        value: (p) =>
          p.lastSeen
            ? `${joined(p.lastSeen)} · ${time(new Date(p.lastSeen).toISOString())}`
            : "—",
      },
    ];
  if (app === "unrivalled")
    return [
      { label: "Company", value: (p) => p.detail || "—" },
      { label: "Email", value: (p) => p.email || "—" },
      tab === "projects"
        ? { label: "Enquiry status", value: (p) => p.stage || "—" }
        : { label: "Enquiries", value: (p) => fmt(p.enquiries ?? null) },
      { label: "Updated", value: (p) => (p.updated ? joined(p.updated) : "—") },
    ];
  const columns: Column[] = [
    { label: "Display name", value: (p) => p.detail || "—" },
  ];
  if (app === "deadset")
    columns.push(
      { label: "Level", value: (p) => fmt(p.level ?? null) },
      { label: "Grit points", value: (p) => fmt(p.grit ?? null) },
    );
  if (app === "cast")
    columns.push(
      { label: "Experience", value: (p) => p.experience || "—" },
      {
        label: "Onboarded",
        value: (p) =>
          p.onboarded === undefined ? "—" : p.onboarded ? "Yes" : "No",
      },
      {
        label: "Profile plan",
        value: (p) =>
          p.profilePro === undefined ? "—" : p.profilePro ? "Pro" : "Free",
      },
    );
  return columns;
}

function ActivityChart({
  activity,
}: {
  activity: NonNullable<Business["activity"]>;
}) {
  const max = Math.max(1, ...activity.days.map(({ count }) => count));
  return (
    <section className="pf-panel pf-activity">
      <div className="pf-section-heading">
        <h2>{activity.label}</h2>
        <span>Daily counts · UTC</span>
      </div>
      <ol className="pf-chart">
        {activity.days.map(({ day, count }) => (
          <li
            key={day}
            aria-label={`${day}: ${count}`}
            title={`${day}: ${count}`}
          >
            <span>{fmt(count)}</span>
            <i
              style={
                { "--activity": `${(count / max) * 100}%` } as CSSProperties
              }
            />
            <small>{day.slice(-2)}</small>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function Portfolio() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<Payload | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [directory, setDirectory] = useState<{
      scope: string;
      data: People;
    } | null>(null),
    [peopleError, setPeopleError] = useState(""),
    [peopleLoading, setPeopleLoading] = useState(false);
  const [filter, setFilter] = useState(""),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [offset, setOffset] = useState(0);
  const [tab, setTab] = useState("overview");
  const selected = params.get("app") ?? "all";
  const directoryScope = `${selected}/${tab}/${offset}/${search}`;
  const people = directory?.scope === directoryScope ? directory.data : null;
  const flight = useRef(false),
    generation = useRef(0);
  const selectedApp = data?.apps.find((a) => a.id === selected);
  const columns = directoryColumns(selected, tab);
  async function refresh() {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    try {
      setData(await api<Payload>("/portfolio"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Portfolio could not refresh");
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30000);
    const resume = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(query);
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);
  useEffect(() => {
    setDirectory(null);
    setPeopleError("");
    setOffset(0);
    setQuery("");
    setTab("overview");
  }, [selected]);
  useEffect(() => {
    const version = ++generation.current;
    if (selected === "all" || (tab !== "people" && tab !== "projects")) return;
    let loading = false;
    setPeopleError("");
    async function load() {
      if (loading || document.visibilityState === "hidden") return;
      loading = true;
      setPeopleLoading(true);
      try {
        const result = await api<People>(
          `/portfolio/${encodeURIComponent(selected)}/people?view=${tab}&offset=${offset}&q=${encodeURIComponent(search)}`,
        );
        if (version === generation.current) {
          setDirectory({ scope: directoryScope, data: result });
          setPeopleError("");
        }
      } catch (e) {
        if (version === generation.current)
          setPeopleError(
            e instanceof Error ? e.message : "Account list unavailable",
          );
      } finally {
        loading = false;
        if (version === generation.current) setPeopleLoading(false);
      }
    }
    void load();
    const timer = setInterval(() => void load(), 30000);
    return () => {
      clearInterval(timer);
      ++generation.current;
    };
  }, [selected, tab, offset, search, directoryScope]);
  function choose(id: string) {
    if (id === selected) return;
    setParams(id === "all" ? {} : { app: id });
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  const apps = data?.apps ?? [],
    connected = apps.filter((a) => a.status === "connected").length;
  const list = apps.filter((a) =>
    `${a.name} ${a.category}`.toLowerCase().includes(filter.toLowerCase()),
  );
  const attention = apps.filter(
    (a) => a.status === "error" || a.status === "stale",
  );
  return (
    <div
      className="portfolio"
      data-business={selectedApp?.id}
      style={
        { "--app-accent": selectedApp?.color ?? "#7ceaff" } as CSSProperties
      }
    >
      <a href="#portfolio-main" className="pf-skip">
        Skip to dashboard
      </a>
      <aside className="pf-sidebar">
        <Link to="/" className="pf-brand">
          <ArcReactorMark size={48} />
          <b>
            J.A.R.V.I.S.<span>OWNER CONSOLE</span>
          </b>
        </Link>
        <button
          className={`pf-all ${selected === "all" ? "active" : ""}`}
          aria-pressed={selected === "all"}
          onClick={() => choose("all")}
        >
          <span aria-hidden="true">◈</span> Command deck{" "}
          <i>{apps.length || "—"}</i>
        </button>
        <div className="pf-list-label">BUSINESS NETWORK</div>
        <input
          className="pf-filter"
          aria-label="Find a business"
          placeholder="Find a business…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <nav className="pf-businesses" aria-label="Choose a business">
          {list.map((a) => (
            <button
              key={a.id}
              className={selected === a.id ? "active" : ""}
              aria-pressed={selected === a.id}
              onClick={() => choose(a.id)}
              style={{ "--mark-color": a.color } as CSSProperties}
            >
              <span className="pf-mark">{a.mark}</span>
              <span>
                <b>{a.name}</b>
                <small>{a.category}</small>
              </span>
              <i
                className={`pf-dot ${a.status}`}
                aria-label={statusName(a.status)}
              />
            </button>
          ))}
          {data && !list.length && (
            <p className="pf-muted">No matching businesses.</p>
          )}
          {!data && (
            <p className="pf-muted">
              {error
                ? "Business list unavailable."
                : "Loading your businesses…"}
            </p>
          )}
        </nav>
        <div className="pf-tools">
          <span>OPERATIONS</span>
          <Link to="/operations">
            Automation control <b>↗</b>
          </Link>
          <Link to="/queue">
            Creative review <b>↗</b>
          </Link>
          <Link to="/accounts">
            Connections <b>↗</b>
          </Link>
        </div>
        <button
          className="pf-owner"
          onClick={() => void supabase.auth.signOut()}
        >
          <span>TJ</span>
          <span>
            <b>Owner workspace</b>
            <small>Sign out ↗</small>
          </span>
        </button>
      </aside>
      <main id="portfolio-main" className="pf-main">
        <header className="pf-topbar">
          <Link to="/" className="pf-mobile-brand">
            <ArcReactorMark size={31} /> J.A.R.V.I.S.
          </Link>
          <span className="pf-breadcrumb">
            J.A.R.V.I.S. <i>/</i> {selectedApp?.name ?? "Command deck"}
          </span>
          <div>
            <span className="pf-private">Owner session</span>
            <button onClick={() => void refresh()} disabled={busy}>
              {busy ? "Refreshing…" : "↻ Refresh"}
            </button>
          </div>
        </header>
        <div className="pf-mobile-select">
          <label htmlFor="business-picker">Business</label>
          <select
            id="business-picker"
            value={selected}
            onChange={(e) => choose(e.target.value)}
          >
            <option value="all">All businesses</option>
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <section
          className={`pf-heading${selectedApp ? " pf-heading-detail" : ""}`}
        >
          <div className="pf-hero-content" key={selected}>
            <p className="pf-eyebrow">
              {selectedApp ? selectedApp.category : "J.A.R.V.I.S. / PORTFOLIO"}
            </p>
            <h1>
              {selectedApp ? (
                selectedApp.name
              ) : (
                <>
                  Command <em>deck</em>
                </>
              )}
            </h1>
            <p>
              {selectedApp?.detail ??
                "Monitor your businesses, people and live data."}
            </p>
            {!selectedApp && (
              <div className="pf-hero-actions">
                {data && (
                  <a href="#business-network" className="pf-primary">
                    Business network <span aria-hidden="true">↓</span>
                  </a>
                )}
                <Link to="/operations">
                  Automation control <span aria-hidden="true">↗</span>
                </Link>
              </div>
            )}
            <div className="pf-sync" role="status">
              <span
                className={`pf-dot ${error ? "error" : data ? "connected" : ""}`}
              />
              <div>
                <b>
                  {error
                    ? "Sync interrupted"
                    : busy
                      ? "Syncing data"
                      : data
                        ? "Auto-sync / 30s while visible"
                        : "Connecting sources"}
                </b>
                {data && <small>Last checked {time(data.capturedAt)} UK</small>}
              </div>
            </div>
          </div>
          {selectedApp ? (
            <BusinessArt app={selectedApp} />
          ) : (
            <PortfolioReactor statuses={apps.map((app) => app.status)} />
          )}
        </section>
        {error && (
          <div className="pf-alert" role="alert">
            <b>Portfolio could not refresh.</b> {error}{" "}
            {data && "Showing the last successful response."}
            <button onClick={() => void refresh()}>Retry</button>
          </div>
        )}
        {!data && !error && (
          <div className="pf-loading" role="status">
            Bringing your businesses together…
          </div>
        )}
        {data && selected === "all" && (
          <>
            <section className="pf-summary">
              <article>
                <span>BUSINESSES</span>
                <strong>{apps.length.toString().padStart(2, "0")}</strong>
                <p>Discovered across your Codex projects</p>
              </article>
              <article>
                <span>CONNECTED SOURCES</span>
                <strong>
                  {connected.toString().padStart(2, "0")}
                  <small> / {apps.length}</small>
                </strong>
                <p>Responding with current source data</p>
              </article>
              <article>
                <span>NEEDS ATTENTION</span>
                <strong>{attention.length.toString().padStart(2, "0")}</strong>
                <p>
                  {attention.length
                    ? "Source errors or delayed snapshots"
                    : "No errors in connected sources"}
                </p>
              </article>
            </section>
            <div
              className="pf-section-heading pf-network-heading"
              id="business-network"
              tabIndex={-1}
            >
              <h2>Business network</h2>
              <span className="pf-legend">
                <i className="pf-dot connected" /> Connected{" "}
                <i className="pf-dot stale" /> Delayed or error{" "}
                <i className="pf-dot" /> No feed
              </span>
            </div>
            <section className="pf-grid">
              {apps.map((a) => (
                <button
                  className="pf-business-card"
                  key={a.id}
                  onClick={() => choose(a.id)}
                  style={{ "--card-accent": a.color } as CSSProperties}
                >
                  <div className="pf-card-top">
                    <span className="pf-card-mark" aria-hidden="true">
                      {brandArtwork[a.id] &&
                      a.id !== "deadset" &&
                      a.id !== "reclaim" ? (
                        <img src={brandArtwork[a.id]} alt="" loading="lazy" />
                      ) : (
                        a.mark
                      )}
                    </span>
                    <span className={`pf-state ${a.status}`}>
                      <i />
                      {statusName(a.status)}
                    </span>
                  </div>
                  <h3>{a.name}</h3>
                  <p>{a.detail}</p>
                  <div className="pf-card-metrics">
                    {a.metrics.length ? (
                      a.metrics.slice(0, 2).map((m) => (
                        <div key={m.label}>
                          <strong>{fmt(m.value)}</strong>
                          <small>{m.label}</small>
                        </div>
                      ))
                    ) : (
                      <div className="pf-card-empty">
                        <b>
                          {a.status === "error"
                            ? "Source unavailable"
                            : "Awaiting connection"}
                        </b>
                        <small>{a.source}</small>
                      </div>
                    )}
                  </div>
                  <footer>
                    <span>
                      {a.capturedAt
                        ? `Source · ${time(a.capturedAt)}`
                        : "Source setup needed"}
                    </span>
                    <b>Open workspace ↗</b>
                  </footer>
                </button>
              ))}
            </section>
          </>
        )}
        {data && selectedApp && (
          <>
            <nav className="pf-tabs" aria-label="Business views">
              {[
                "overview",
                "people",
                ...(selected === "unrivalled" ? ["projects"] : []),
                ...(selectedApp.workspace ? ["workspace"] : []),
              ].map((t) => (
                <button
                  key={t}
                  className={tab === t ? "active" : ""}
                  aria-pressed={tab === t}
                  onClick={() => setTab(t)}
                >
                  {t === "people"
                    ? selected === "unrivalled"
                      ? "Clients"
                      : "People"
                    : t === "projects"
                      ? "Enquiries"
                      : t === "workspace"
                        ? "Full analytics"
                        : "Overview"}
                </button>
              ))}
              <span className={`pf-state ${selectedApp.status}`}>
                <i />
                {statusName(selectedApp.status)}
              </span>
            </nav>
            {tab === "overview" && (
              <>
                <section className="pf-detail-metrics">
                  {selectedApp.metrics.map((m) => (
                    <article key={m.label}>
                      <span>{m.label}</span>
                      <strong>{fmt(m.value)}</strong>
                      <p>{m.note}</p>
                    </article>
                  ))}
                </section>
                {selectedApp.activity && (
                  <ActivityChart activity={selectedApp.activity} />
                )}
                <div className="pf-detail-grid">
                  <section className="pf-panel pf-focus">
                    <p className="pf-eyebrow">
                      {selectedApp.status === "connected"
                        ? "BUSINESS WORKSPACE"
                        : "SOURCE CONNECTION"}
                    </p>
                    <h2>
                      {selectedApp.status === "connected"
                        ? "Explore this business"
                        : "Data connection status"}
                    </h2>
                    <p>
                      {selectedApp.issue ??
                        (selectedApp.metrics.length
                          ? "Open the directory or view the available reporting."
                          : `${selectedApp.source}. This project is in your portfolio, but production metrics and account records are not yet available to Jarvis.`)}
                    </p>
                    <button onClick={() => setTab("people")}>
                      Explore {selected === "unrivalled" ? "clients" : "people"}{" "}
                      <span>↗</span>
                    </button>
                    {selectedApp.website && (
                      <a
                        href={selectedApp.website}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open official website ↗
                      </a>
                    )}
                    {selectedApp.workspace && (
                      <button
                        className="pf-secondary"
                        onClick={() => setTab("workspace")}
                      >
                        Open full analytics ↗
                      </button>
                    )}
                  </section>
                  <section className="pf-panel">
                    <p className="pf-eyebrow">DATA CONNECTION</p>
                    <h3>Source details</h3>
                    <dl>
                      <dt>Source</dt>
                      <dd>{selectedApp.source}</dd>
                      <dt>Source timestamp</dt>
                      <dd>
                        {selectedApp.capturedAt
                          ? `${joined(selectedApp.capturedAt)} · ${time(selectedApp.capturedAt)}`
                          : "No source snapshot"}
                      </dd>
                      <dt>Refresh</dt>
                      <dd>30 seconds while this tab is visible</dd>
                      <dt>Account access</dt>
                      <dd>Private owner session</dd>
                    </dl>
                    <p className="pf-muted">
                      Missing data stays unknown. Registration, recorded
                      activity and website visitors are different measures.
                    </p>
                  </section>
                </div>
              </>
            )}
            {(tab === "people" || tab === "projects") && (
              <section className="pf-panel pf-people">
                <div className="pf-section-heading">
                  <div>
                    <p className="pf-eyebrow">
                      {selected === "unrivalled"
                        ? "CLIENT DIRECTORY"
                        : "ACCOUNT DIRECTORY"}
                    </p>
                    <h2>
                      {selected === "unrivalled"
                        ? tab === "projects"
                          ? "Enquiries & projects"
                          : "Your clients"
                        : "Your people"}
                    </h2>
                  </div>
                  <span>
                    {people?.total == null
                      ? "Source account records"
                      : `${fmt(people.total)} matching records`}
                  </span>
                </div>
                <input
                  className="pf-search"
                  aria-label="Search account directory"
                  placeholder={
                    selected === "unrivalled"
                      ? "Search name, company or email…"
                      : selected === "slope26"
                        ? "Search rider username…"
                        : "Search username or display name…"
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                {peopleLoading && (
                  <p role="status">Refreshing account records…</p>
                )}
                {peopleError && (
                  <div className="pf-alert" role="alert">
                    {peopleError}{" "}
                    {people && "Previously loaded records are shown below."}
                  </div>
                )}
                {people?.issue && <p className="pf-empty">{people.issue}</p>}
                {people && !people.issue && (
                  <>
                    <div
                      className="pf-table-wrap"
                      tabIndex={0}
                      role="region"
                      aria-label="Account records table"
                    >
                      <table>
                        <thead>
                          <tr>
                            <th>
                              {selected === "unrivalled"
                                ? "Contact"
                                : "Username"}
                            </th>
                            {columns.map((column) => (
                              <th key={column.label} scope="col">
                                {column.label}
                              </th>
                            ))}
                            <th>Joined</th>
                            <th>Record ID</th>
                          </tr>
                        </thead>
                        <tbody>
                          {people.rows.map((p) => (
                            <tr key={p.id}>
                              <td>
                                <span className="pf-avatar">
                                  {p.name?.slice(0, 1)?.toUpperCase() || "?"}
                                </span>
                                <b>{p.name || "Unnamed record"}</b>
                              </td>
                              {columns.map((column) => (
                                <td key={column.label}>{column.value(p)}</td>
                              ))}
                              <td>{joined(p.joined)}</td>
                              <td className="pf-record">
                                {p.id === p.email ? "—" : p.id}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {!people.rows.length && (
                      <p className="pf-empty">
                        {search
                          ? "No records match this search."
                          : "No account records returned by this source."}
                      </p>
                    )}
                    <div className="pf-pagination">
                      <span>
                        Page {Math.floor(offset / 50) + 1} ·{" "}
                        {people.capturedAt
                          ? `Checked ${time(people.capturedAt)}`
                          : "Waiting for source"}
                      </span>
                      <div>
                        <button
                          disabled={offset === 0 || peopleLoading}
                          onClick={() => setOffset((v) => Math.max(0, v - 50))}
                        >
                          ← Previous
                        </button>
                        <button
                          disabled={
                            peopleLoading ||
                            (people.total != null
                              ? offset + 50 >= people.total
                              : people.rows.length < 50)
                          }
                          onClick={() => setOffset((v) => v + 50)}
                        >
                          Next →
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>
            )}
            {tab === "workspace" && selectedApp.workspace && (
              <section className="pf-embedded">
                <div>
                  <span>
                    Full {selectedApp.name} reporting · embedded workspace
                  </span>
                  <Link to={selectedApp.workspace}>Open full screen ↗</Link>
                </div>
                <iframe
                  title={`${selectedApp.name} analytics`}
                  src={selectedApp.workspace}
                />
              </section>
            )}
          </>
        )}
        {data && selected !== "all" && !selectedApp && (
          <div className="pf-panel">
            <h2>Business not found</h2>
            <button onClick={() => choose("all")}>Return to portfolio</button>
          </div>
        )}
        <footer className="pf-footer">
          <b>
            JARVIS <span>/ OWNER INTELLIGENCE</span>
          </b>
          <span>
            <Link to="/operations">Automation control ↗</Link> ·{" "}
            <Link to="/queue">Review queue ↗</Link>
          </span>
        </footer>
      </main>
    </div>
  );
}
