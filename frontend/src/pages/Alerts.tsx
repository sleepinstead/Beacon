import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import NumberFlow from "@number-flow/react";
import { Activity, ArrowDown, ArrowUpRight, CalendarClock, ChevronRight, Gauge, Hash, Network, Search, ShieldCheck, Text, TriangleAlert, X } from "lucide-react";
import { ruleUnits, echoThreshold, sshThreshold, type Config } from "../preferences";
import { canonicalAddress, day, detectionRules, num, sessionNumber, useAlertSearch, when, type Alert, type AlertPage, type AlertSort, type Trusted } from "../lib/api";
import { alertIcon } from "../lib/alertIcons";
import { useDirection, useListMotion } from "../lib/motion";
import { Card, Empty, ModeChip, PageHead, Segmented, SeverityBadge, Tabs } from "../components/ui";

const pageSize = 100;
const mostRows = 5000;

/* Alerts over time, grouped by hour, day or a run of days so every match fits in the chart. */
function AlertBars({ timeline, total }: { timeline: AlertPage["timeline"]; total: number }) {
  const bins = useMemo(() => {
    if (!timeline.length) return [];
    const first = timeline[0].ts, last = timeline[timeline.length - 1].ts;
    const hourly = last - first < 47 * 3600;
    const start = (ts: number) => {
      const d = new Date(ts * 1000);
      if (hourly) d.setMinutes(0, 0, 0); else d.setHours(0, 0, 0, 0);
      return d;
    };
    // Step through calendar days so clock changes don't shift a bin.
    const units = hourly ? Math.round((start(last).getTime() - start(first).getTime()) / 3600000) + 1
      : Math.round((start(last).getTime() - start(first).getTime()) / 86400000) + 1;
    const width = Math.max(1, Math.ceil(units / 48));
    const n = Math.max(12, Math.ceil(units / width));
    const edge = (i: number) => {
      const d = start(last);
      const back = (n - i) * width - 1;
      if (hourly) d.setTime(d.getTime() - back * 3600000); else d.setDate(d.getDate() - back);
      return d.getTime() / 1000;
    };
    const list = Array.from({ length: n }, (_, i) => ({ ts: edge(i), end: edge(i + 1), high: 0, medium: 0, low: 0 }));
    for (const row of timeline) {
      const bin = list.find(item => row.ts >= item.ts && row.ts < item.end);
      if (bin) bin[row.severity] += row.count;
    }
    return list.map(bin => ({ ...bin, total: bin.high + bin.medium + bin.low, label: hourly
      ? new Date(bin.ts * 1000).toLocaleTimeString([], { hour: "numeric" }) : day(bin.ts) }));
  }, [timeline]);
  const max = Math.max(1, ...bins.map(b => b.total));
  const step = Math.max(1, Math.ceil(bins.length / 8));
  return <div className="abars" role="img" aria-label={`${num(total)} alerts over time`}>
    <div className="abars-grid" aria-hidden="true"><i /><i /><i /></div>
    {bins.map((bin, i) => <div className="abars-col" key={bin.ts} title={`${bin.label}: ${bin.total} ${bin.total === 1 ? "alert" : "alerts"}`}>
      <div className="abars-stack" data-empty={!bin.total} style={{ height: `${(bin.total / max) * 100}%`, "--bar": i } as CSSProperties}>
        {(["high", "medium", "low"] as const).map(s => bin[s] > 0 && <span key={s} data-severity={s} style={{ flexGrow: bin[s] }} />)}
      </div>
      <span className="abars-label" data-hidden={i % step !== 0}>{bin.label}</span>
    </div>)}
  </div>;
}

export type Sorting = { sort: AlertSort; ascending: boolean; change: (sort: AlertSort) => void };

function Heading({ id, sorting, icon, children }: { id: AlertSort; sorting?: Sorting; icon: ReactNode; children: ReactNode }) {
  if (!sorting) return <th scope="col"><span>{icon}{children}</span></th>;
  const active = sorting.sort === id;
  return <th scope="col" aria-sort={active ? (sorting.ascending ? "ascending" : "descending") : undefined}>
    <button type="button" className="sort" data-active={active} data-ascending={active && sorting.ascending} onClick={() => sorting.change(id)}>
      {icon}{children}<ArrowDown className="sort-arrow" size={13} aria-hidden="true" />
    </button>
  </th>;
}

export function AlertTable({ alerts, open, sorting, trusted = [] }: {
  alerts: Alert[]; open: (a: Alert) => void; sorting?: Sorting; trusted?: Trusted[];
}) {
  const rows = useRef<HTMLTableSectionElement>(null);
  useListMotion(rows);
  const known = useMemo(() => new Set(trusted.map(row => row.address)), [trusted]);
  return <div className="table-card" role="region" aria-label="Security alerts" tabIndex={0}>
    <table className="dbtable alerts-table">
      <colgroup>
        <col className="col-detection" /><col className="col-severity" /><col className="col-risk" />
        <col className="col-address" /><col className="col-detected" /><col className="col-session" />
      </colgroup>
      <thead><tr>
        <Heading id="detection" sorting={sorting} icon={<Text size={14} aria-hidden="true" />}>Detection</Heading>
        <Heading id="severity" sorting={sorting} icon={<Gauge size={14} aria-hidden="true" />}>Severity</Heading>
        <Heading id="risk" sorting={sorting} icon={<Hash size={14} aria-hidden="true" />}>Risk</Heading>
        <Heading id="source" sorting={sorting} icon={<Network size={14} aria-hidden="true" />}>Source IP</Heading>
        <Heading id="time" sorting={sorting} icon={<CalendarClock size={14} aria-hidden="true" />}>Detected</Heading>
        <th scope="col"><span><Activity size={14} aria-hidden="true" />Session</span></th>
      </tr></thead>
      <tbody ref={rows}>{alerts.map(alert => <tr key={alert.id} data-key={alert.id}>
        <th scope="row"><button type="button" className="row-open" onClick={() => open(alert)}>{alert.title}<ChevronRight size={14} aria-hidden="true" /></button></th>
        <td><SeverityBadge severity={alert.severity} /></td>
        <td className="num">{alert.score == null ? <span className="muted">—</span> : <span className="risk" style={{ "--risk": `${alert.score}%` } as CSSProperties}>{alert.score}</span>}</td>
        <td className="mono alert-address">{alert.source}{known.has(canonicalAddress(alert.source)) &&
          <span className="trusted-mark" title="Trusted address"><ShieldCheck size={13} aria-label="Trusted" /></span>}</td>
        <td className="num muted">{when(alert.ts)}</td>
        <td><span className="cell-row"><Link className="cell-link num" to={`/monitor?session=${alert.session_id}`}>#{alert.session_id}</Link><ModeChip mode={alert.mode} /></span></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function Rules({ config }: { config: Config | null }) {
  return <ul className="rules">
    {detectionRules.map(([key, name, description, severity]) => {
      const Icon = alertIcon(key);
      const threshold = key === "ssh" ? sshThreshold : key === "echo" ? echoThreshold : config?.[key];
      const unit = key === "ssh" ? "failed logins" : key === "echo" ? "echo requests" : ruleUnits[key];
      return <li key={key} className="card rule">
        <span className="rule-icon"><Icon size={17} strokeWidth={1.8} aria-hidden="true" /></span>
        <div className="rule-copy"><h3>{name}</h3><p>{description}</p></div>
        <div className="rule-meta">
          <span className="rule-threshold">{threshold !== undefined ? <><strong className="num">{num(threshold)}</strong> {unit}</> : "Unavailable"}</span>
          <SeverityBadge severity={severity} />
        </div>
      </li>;
    })}
  </ul>;
}

export function AlertsPage({ version, config, open, trusted }: {
  version: string; config: Config | null; open: (alert: Alert) => void; trusted: Trusted[];
}) {
  const [filter, setFilter] = useState<"all" | "high" | "medium" | "low">("all");
  const [text, setText] = useState("");
  const [sort, setSort] = useState<{ by: AlertSort; ascending: boolean }>({ by: "time", ascending: false });
  const [limit, setLimit] = useState(pageSize);
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const session = sessionNumber(query.get("session"));
  const view = query.get("view") === "rules" ? "rules" : "events";
  const direction = useDirection(view === "rules" ? 1 : 0);
  const { page, error } = useAlertSearch({ session, severity: filter, text, sort: sort.by, ascending: sort.ascending, limit }, version, view === "events");
  const base = session ? `/alerts?session=${session}` : "/alerts";
  const filtered = filter !== "all" || text.trim() !== "";
  const change = (by: AlertSort) => setSort(current => current.by === by
    ? { by, ascending: !current.ascending } : { by, ascending: by === "detection" || by === "source" });

  return <div className="page page-alerts">
    <PageHead title="Alerts" description="Every detection Beacon has raised, and the rules that raise them." />
    <div className="toolbar">
      <Tabs label="Alerts views" value={view} items={[["events", "Events"], ["rules", "Rules"]]}
        onChange={next => navigate(next === "rules" ? `${base}${session ? "&" : "?"}view=rules` : base)} />
      {view === "events" ? <div className="toolbar-end">
        {session && <Link className="filter-chip" to="/alerts" aria-label={`Clear session ${session} filter`}>Session #{session}<X size={13} aria-hidden="true" /></Link>}
        <div className="search" role="search">
          <Search size={14} aria-hidden="true" />
          <input type="text" value={text} maxLength={100} placeholder="Search IP or detection" aria-label="Search alerts by IP or detection"
            autoComplete="off" spellCheck={false} onChange={event => { setText(event.target.value); setLimit(pageSize); }}
            onKeyDown={event => { if (event.key === "Escape" && text) { event.preventDefault(); setText(""); } }} />
          {text && <button type="button" className="search-clear" aria-label="Clear search" onClick={event => {
            event.currentTarget.parentElement?.querySelector("input")?.focus(); setText("");
          }}><X size={13} aria-hidden="true" /></button>}
        </div>
        <Segmented label="Severity" value={filter} onChange={next => { setFilter(next); setLimit(pageSize); }}
          items={[["all", "All"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]]} />
      </div> : <Link className="btn btn-outline btn-sm" to="/settings?tab=detection">Edit thresholds<ArrowUpRight size={14} aria-hidden="true" /></Link>}
    </div>
    <div key={`${session ?? "all"}-${view}`} className="alert-results" data-direction={direction}>
      {view === "rules" ? <Rules config={config} /> : <>
        {error && <p className="inline-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{error}</p>}
        {!page ? !error && <p className="muted" role="status">Loading alerts…</p> : <>
          <Card className="chart-card" title="Detections" labelledBy="detections-title"
            meta={<><strong className="num big"><NumberFlow value={page.total} /></strong> {text.trim() ? "matching" : filter === "all" ? "total" : `${filter} severity`}</>}>
            {page.total ? <AlertBars timeline={page.timeline} total={page.total} /> : <div className="abars abars-empty" aria-hidden="true"><div className="abars-grid"><i /><i /><i /></div></div>}
          </Card>
          {page.alerts.length ? <div className="alert-list">
            <AlertTable alerts={page.alerts} open={open} trusted={trusted} sorting={{ sort: sort.by, ascending: sort.ascending, change }} />
            {page.total > page.alerts.length && <div className="load-more">
              <span className="muted num" role="status">Showing {num(page.alerts.length)} of {num(page.total)}</span>
              {limit < mostRows ? <button type="button" className="btn btn-outline btn-sm" onClick={() => setLimit(current => Math.min(mostRows, current + pageSize))}>
                {sort.by === "time" && !sort.ascending ? "Load older" : "Load more"}</button>
                : <span className="muted">Search or filter to narrow the list.</span>}
            </div>}
          </div> : <div className="card"><Empty title={filtered ? "No matching alerts" : session ? "No alerts in this session" : "No alerts yet"}
            action={filtered ? <button type="button" className="btn btn-outline btn-sm" onClick={() => { setText(""); setFilter("all"); }}>Clear filters</button> : undefined}>
            {filtered ? "Try another IP, detection or severity." : "When a rule fires, the alert lands here."}
          </Empty></div>}
        </>}
      </>}
    </div>
  </div>;
}
