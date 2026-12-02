import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, supabase } from "../lib/supabase";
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
};
type People = {
  rows: Person[];
  total: number | null;
  offset: number;
  limit: number;
  issue?: string;
  capturedAt?: string;
};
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
export default function Portfolio({ preview = false }: { preview?: boolean }) {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<Payload | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [people, setPeople] = useState<People | null>(null),
    [peopleError, setPeopleError] = useState(""),
    [peopleLoading, setPeopleLoading] = useState(false);
  const [filter, setFilter] = useState(""),
    [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [offset, setOffset] = useState(0);
  const [tab, setTab] = useState("overview");
  const selected = params.get("app") ?? "all";
  const flight = useRef(false),
    generation = useRef(0);
  const selectedApp = data?.apps.find((a) => a.id === selected);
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
    setPeople(null);
    setPeopleError("");
    setOffset(0);
    setQuery("");
    setTab("overview");
  }, [selected]);
  useEffect(() => {
    const version = ++generation.current;
    if (selected === "all" || (tab !== "people" && tab !== "projects")) return;
    let loading = false;
    async function load() {
      if (loading || document.visibilityState === "hidden") return;
      loading = true;
      setPeopleLoading(true);
      try {
        const result = await api<People>(
          `/portfolio/${encodeURIComponent(selected)}/people?view=${tab}&offset=${offset}&q=${encodeURIComponent(search)}`,
        );
        if (version === generation.current) {
          setPeople(result);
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
  }, [selected, tab, offset, search]);
  function choose(id: string) {
    setParams(id === "all" ? {} : { app: id });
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
      style={
        { "--app-accent": selectedApp?.color ?? "#d5f394" } as CSSProperties
      }
    >
      <a href="#portfolio-main" className="pf-skip">
        Skip to dashboard
      </a>
      <aside className="pf-sidebar">
        <Link to="/" className="pf-brand">
          <span className="pf-logo">
            j<span>・</span>
          </span>
          <b>
            jarvis<span>OWNER WORKSPACE</span>
          </b>
        </Link>
        <button
          className={`pf-all ${selected === "all" ? "active" : ""}`}
          onClick={() => choose("all")}
        >
          <span>◈</span> Portfolio overview <i>{apps.length || "—"}</i>
        </button>
        <div className="pf-list-label">
          YOUR BUSINESSES <span>↙</span>
        </div>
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
          <span>
            WORKSPACE <i>/</i> {selectedApp?.name ?? "All businesses"}
          </span>
          <div>
            <span className="pf-private">◌ Private</span>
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
        <section className="pf-heading">
          <div>
            <p className="pf-eyebrow">
              {selectedApp
                ? `${selectedApp.category} / BUSINESS INTELLIGENCE`
                : "THE BIG PICTURE"}
            </p>
            <h1>
              {selectedApp ? (
                selectedApp.name
              ) : (
                <>
                  Everything you’re
                  <br />
                  building. <em>In view.</em>
                </>
              )}
            </h1>
            <p>
              {selectedApp?.detail ??
                "Your products, people and progress. One place to see what needs you."}
            </p>
          </div>
          <div className="pf-sync">
            <span
              className={`pf-dot ${error ? "error" : data ? "connected" : ""}`}
            />
            <div>
              <b>
                {error
                  ? "Refresh interrupted"
                  : busy
                    ? "Syncing sources"
                    : data
                      ? "Automatic refresh"
                      : "Connecting sources"}
              </b>
              <small>
                {data
                  ? `Last checked ${time(data.capturedAt)} · UK`
                  : "Waiting for source response"}
                <br />
                Every 30 seconds while visible
              </small>
            </div>
          </div>
        </section>
        {error && (
          <div className="pf-alert" role="alert">
            <b>Portfolio could not refresh.</b> {error}{" "}
            {data && "Showing the last successful response."}
            <button onClick={() => void refresh()}>Retry</button>
          </div>
        )}
        {preview && (
          <div className="pf-alert">
            Development preview · source errors and empty states use the real
            API response.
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
              <article className="pf-summary-note">
                <span>YOUR NEXT MOVE</span>
                <h3>
                  See the people
                  <br />
                  behind the numbers.
                </h3>
                <p>
                  Select a business to explore its account directory and
                  reporting.
                </p>
              </article>
            </section>
            <div className="pf-section-heading">
              <h2>
                Your portfolio <span>{apps.length}</span>
              </h2>
              <span>REAL SOURCES. CLEAR STATUS.</span>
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
                    <span className="pf-card-mark">{a.mark}</span>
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
                        <b>Awaiting connection</b>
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
                  onClick={() => setTab(t)}
                >
                  {t === "people"
                    ? selected === "unrivalled"
                      ? "Clients"
                      : "People"
                    : t === "projects" ? "Enquiries" : t === "workspace"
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
                <div className="pf-detail-grid">
                  <section className="pf-panel pf-focus">
                    <p className="pf-eyebrow">
                      {selectedApp.status === "connected"
                        ? "A CLOSER LOOK"
                        : "SOURCE CONNECTION"}
                    </p>
                    <h2>
                      {selectedApp.status === "connected"
                        ? "The business, behind the headline."
                        : "Bring this business into view."}
                    </h2>
                    <p>
                      {selectedApp.issue ??
                        (selectedApp.metrics.length
                          ? "Explore individual accounts and the original analytics workspace. Each metric keeps its own source definition."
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
                    <h3>Know what you’re looking at.</h3>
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
                      : "Search username…"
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
                    <div className="pf-table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>
                              {selected === "unrivalled"
                                ? "Client"
                                : "Username / name"}
                            </th>
                            <th>
                              {selected === "unrivalled"
                                ? "Company"
                                : "Profile detail"}
                            </th>
                            {selected === "unrivalled" && <th>Email</th>}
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
                              <td>{p.detail || "—"}</td>
                              {selected === "unrivalled" && (
                                <td>{p.email || "—"}</td>
                              )}
                              <td>{joined(p.joined)}</td>
                              <td className="pf-record">{p.id}</td>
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
