import { useMemo, useState, type CSSProperties } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Activity, ArrowUpRight, CalendarClock, ChevronRight, Gauge, Hash, Network, Text, X } from "lucide-react";
import { ruleUnits, echoThreshold, sshThreshold, type Config } from "../preferences";
import { day, detectionRules, num, sessionNumber, useSummary, when, type Alert } from "../lib/api";
import { alertIcon } from "../lib/alertIcons";
import { Card, Empty, ModeChip, PageHead, Segmented, SeverityBadge, Tabs } from "../components/ui";

/* Alerts over time, binned to hours or days: the reference's database chart card. */
function AlertBars({ alerts }: { alerts: Alert[] }) {
  const bins = useMemo(() => {
    if (!alerts.length) return [];
    const first = Math.min(...alerts.map(a => a.ts)), last = Math.max(...alerts.map(a => a.ts));
    const hourly = last - first < 2 * 86400;
    const unit = hourly ? 3600 : 86400;
    const floor = (ts: number) => {
      const d = new Date(ts * 1000);
      if (hourly) d.setMinutes(0, 0, 0); else d.setHours(0, 0, 0, 0);
      return d.getTime() / 1000;
    };
    const n = Math.max(12, Math.min(48, Math.floor((floor(last) - floor(first)) / unit) + 1));
    const from = floor(last) - (n - 1) * unit;
    const list = Array.from({ length: n }, (_, i) => ({ ts: from + i * unit, high: 0, medium: 0, low: 0 }));
    for (const alert of alerts) {
      const index = list.findIndex(bin => alert.ts >= bin.ts && alert.ts < bin.ts + unit);
      if (index >= 0) list[index][alert.severity]++;
    }
    return list.map(bin => ({ ...bin, total: bin.high + bin.medium + bin.low, label: hourly
      ? new Date(bin.ts * 1000).toLocaleTimeString([], { hour: "numeric" }) : day(bin.ts) }));
  }, [alerts]);
  const max = Math.max(1, ...bins.map(b => b.total));
  const step = Math.max(1, Math.ceil(bins.length / 8));
  return <div className="abars" role="img" aria-label={`${alerts.length} alerts over time`}>
    <div className="abars-grid" aria-hidden="true"><i /><i /><i /></div>
    {bins.map((bin, i) => <div className="abars-col" key={bin.ts} title={`${bin.label}: ${bin.total} ${bin.total === 1 ? "alert" : "alerts"}`}>
      <div className="abars-stack" style={{ height: `${(bin.total / max) * 100}%` }}>
        {(["high", "medium", "low"] as const).map(s => bin[s] > 0 && <span key={s} data-severity={s} style={{ flexGrow: bin[s] }} />)}
      </div>
      <span className="abars-label" data-hidden={i % step !== 0}>{bin.label}</span>
    </div>)}
  </div>;
}

export function AlertTable({ alerts, open }: { alerts: Alert[]; open: (a: Alert) => void }) {
  return <div className="table-card" role="region" aria-label="Security alerts" tabIndex={0}>
    <table className="dbtable alerts-table">
      <colgroup>
        <col className="col-detection" /><col className="col-severity" /><col className="col-risk" />
        <col className="col-address" /><col className="col-detected" /><col className="col-session" />
      </colgroup>
      <thead><tr>
        <th scope="col"><span><Text size={14} aria-hidden="true" />Detection</span></th>
        <th scope="col"><span><Gauge size={14} aria-hidden="true" />Severity</span></th>
        <th scope="col"><span><Hash size={14} aria-hidden="true" />Risk</span></th>
        <th scope="col"><span><Network size={14} aria-hidden="true" />Source IP</span></th>
        <th scope="col"><span><CalendarClock size={14} aria-hidden="true" />Detected</span></th>
        <th scope="col"><span><Activity size={14} aria-hidden="true" />Session</span></th>
      </tr></thead>
      <tbody>{alerts.map(alert => <tr key={alert.id}>
        <th scope="row"><button type="button" className="row-open" onClick={() => open(alert)}>{alert.title}<ChevronRight size={14} aria-hidden="true" /></button></th>
        <td><SeverityBadge severity={alert.severity} /></td>
        <td className="num">{alert.score == null ? <span className="muted">—</span> : <span className="risk" style={{ "--risk": `${alert.score}%` } as CSSProperties}>{alert.score}</span>}</td>
        <td className="mono alert-address">{alert.source}</td>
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

export function AlertsPage({ alerts, config, activeId, open }: {
  alerts: Alert[]; config: Config | null; activeId: number | null; open: (alert: Alert) => void;
}) {
  const [filter, setFilter] = useState<"all" | "high" | "medium" | "low">("all");
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const session = sessionNumber(query.get("session"));
  const view = query.get("view") === "rules" ? "rules" : "events";
  const { summary, error } = useSummary(view === "rules" ? null : session, "all", session !== null && session === activeId);
  const events = session ? summary?.alerts ?? [] : alerts;
  const visible = events.filter(alert => filter === "all" || alert.severity === filter);
  const base = session ? `/alerts?session=${session}` : "/alerts";

  return <div className="page page-alerts">
    <PageHead title="Alerts" description="Every detection Beacon has raised, and the rules that raise them." />
    <div className="toolbar">
      <Tabs label="Alerts views" value={view} items={[["events", "Events"], ["rules", "Rules"]]}
        onChange={next => navigate(next === "rules" ? `${base}${session ? "&" : "?"}view=rules` : base)} />
      {view === "events" ? <div className="toolbar-end">
        {session && <Link className="filter-chip" to="/alerts" aria-label={`Clear session ${session} filter`}>Session #{session}<X size={13} aria-hidden="true" /></Link>}
        <Segmented label="Severity" value={filter} onChange={setFilter}
          items={[["all", "All"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]]} />
      </div> : <Link className="btn btn-outline btn-sm" to="/settings?tab=detection">Edit thresholds<ArrowUpRight size={14} aria-hidden="true" /></Link>}
    </div>
    <div key={`${session ?? "all"}-${view}`} className="alert-results view-panel">
      {view === "rules" ? <Rules config={config} /> : error ? <p className="inline-error" role="alert">{error}</p>
        : session && !summary ? <p className="muted" role="status">Loading session alerts…</p> : <>
          <Card className="chart-card" title="Detections" labelledBy="detections-title"
            meta={<><strong className="num big">{num(visible.length)}</strong> {filter === "all" ? "total" : `${filter} severity`}</>}>
            {visible.length ? <AlertBars alerts={visible} /> : <div className="abars abars-empty" aria-hidden="true"><div className="abars-grid"><i /><i /><i /></div></div>}
          </Card>
          {visible.length ? <AlertTable alerts={visible} open={open} />
            : <div className="card"><Empty title={events.length ? "No alerts at this severity" : "No alerts yet"}>
              {events.length ? "Choose another severity to see the rest." : "Start a session from Overview. When a rule fires, the alert lands here."}
            </Empty></div>}
        </>}
    </div>
  </div>;
}
