import { useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Activity, ArrowLeft, Bell, CalendarClock, ChevronRight, CircleDot, Clock3, Database, Download, FileText, Layers, Printer, Timer, Trash2 } from "lucide-react";
import type { Mode } from "../preferences";
import { duration, num, sessionNumber, size, useSummary, when, type Alert, type Saved } from "../lib/api";
import { useDirection, useListMotion } from "../lib/motion";
import { Card, Confirm, Empty, ModeChip, PageHead, Tabs } from "../components/ui";
import { TrafficChart, type Metric } from "../components/TrafficChart";
import { Segmented } from "../components/ui";
import { AlertTable } from "./Alerts";

function Report({ id, open, remove }: { id: number; open: (a: Alert) => void; remove: () => void }) {
  const { summary, error } = useSummary(id, "all", false);
  const [metric, setMetric] = useState<Metric>("packets");
  if (error) return <p className="inline-error" role="alert">{error}</p>;
  if (!summary) return <p className="muted" role="status">Loading report…</p>;
  const { session } = summary;
  if (session.ended === null) return <div className="card"><Empty title="This session is still running">Stop monitoring to make its report available.</Empty></div>;
  const maxProto = Math.max(1, ...summary.protocols.map(p => p.packets));
  return <article className="report">
    <dl className="props props-lg">
      <div><dt><Layers size={16} aria-hidden="true" />Source</dt><dd><ModeChip mode={session.mode} /></dd></div>
      <div><dt><CircleDot size={16} aria-hidden="true" />Status</dt><dd><span className="chip chip-tag" data-tone="ok"><i aria-hidden="true" />Finished</span></dd></div>
      <div><dt><CalendarClock size={16} aria-hidden="true" />Recorded</dt><dd>{when(session.started)} – {when(session.ended)}</dd></div>
      <div><dt><Timer size={16} aria-hidden="true" />Duration</dt><dd className="num">{duration(session.ended - session.started)}</dd></div>
      <div><dt><Activity size={16} aria-hidden="true" />Traffic</dt><dd className="num">{num(summary.packets)} packets, {size(summary.bytes)}</dd></div>
      <div><dt><Bell size={16} aria-hidden="true" />Alerts</dt><dd className="num">{num(summary.alert_count)}</dd></div>
    </dl>
    <div className="report-actions print-hide">
      <a className="btn btn-outline btn-sm" href={`/api/sessions/${id}/export`}><Download size={14} aria-hidden="true" />Download CSV</a>
      <button type="button" className="btn btn-primary btn-sm" onClick={() => window.print()}><Printer size={14} aria-hidden="true" />Print or save PDF</button>
      <button type="button" className="btn btn-ghost btn-sm report-delete" onClick={remove}><Trash2 size={14} aria-hidden="true" />Delete session</button>
    </div>
    <Card className="report-chart" title="Traffic" labelledBy="report-traffic"
      actions={<Segmented size="sm" label="Chart metric" value={metric} onChange={setMetric} items={[["packets", "Packets"], ["bytes", "Data"]]} />}>
      <TrafficChart summary={summary} metric={metric} onOpenAlert={open} empty={<strong>No traffic was recorded</strong>} />
    </Card>
    <div className="report-split">
      <Card title="Protocols" labelledBy="report-protocols">
        {summary.protocols.length ? <ul className="bars">{summary.protocols.map(p => <li key={p.protocol}>
          <span className="bar" style={{ width: `max(${(p.packets / maxProto) * 100}%, 3px)` }} aria-hidden="true" />
          <span className="bar-label">{p.protocol}</span><span className="bar-value num">{num(p.packets)}</span>
        </li>)}</ul> : <Empty title="No protocols recorded" />}
      </Card>
      <Card title="Top sources" labelledBy="report-sources">
        {summary.sources.length ? <table className="mini-table">
          <thead><tr><th scope="col">Source IP</th><th scope="col" className="r">Packets</th><th scope="col" className="r">Data</th></tr></thead>
          <tbody>{summary.sources.map(s => <tr key={s.source}><th scope="row" className="mono">{s.source}</th>
            <td className="num r">{num(s.packets)}</td><td className="num r">{size(s.bytes)}</td></tr>)}</tbody>
        </table> : <Empty title="No sources recorded" />}
      </Card>
    </div>
    <h2 className="section-title">Alerts{summary.alert_count > summary.alerts.length && <span className="muted"> · latest {summary.alerts.length} of {num(summary.alert_count)}, the CSV has all</span>}</h2>
    {summary.alerts.length ? <AlertTable alerts={summary.alerts} open={open} /> : <div className="card"><Empty title="No alerts in this session" /></div>}
  </article>;
}

export function HistoryPage({ sessions, loaded, online, activeId, open, deleteSession }: {
  sessions: Saved[]; loaded: boolean; online: boolean | null; activeId: number | null; open: (a: Alert) => void;
  deleteSession: (id: number) => Promise<void>;
}) {
  const [filter, setFilter] = useState<"all" | Mode>("all");
  const [query] = useSearchParams();
  const navigate = useNavigate();
  const [target, setTarget] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const table = useRef<HTMLTableSectionElement>(null);
  useListMotion(table);
  const direction = useDirection(["all", "demo", "live"].indexOf(filter));
  const completed = sessions.filter(s => s.ended !== null);
  const reportId = sessionNumber(query.get("report")) ?? (query.get("report") === "latest" ? completed[0]?.id : null) ?? null;

  function ask(id: number) { setTarget(id); setDeleteError(""); setAsking(true); }
  async function remove() {
    if (target === null) return;
    setDeleting(true); setDeleteError("");
    try {
      await deleteSession(target);
      setAsking(false);
      if (reportId !== null) navigate("/history", { replace: true });
    } catch (error) { setDeleteError((error as Error).message); }
    finally { setDeleting(false); }
  }
  const confirm = <Confirm open={asking} onOpenChange={setAsking} title={`Delete session #${target}?`} danger busy={deleting}
    action={deleting ? "Deleting…" : "Delete session"} onConfirm={() => void remove()}>
    <p>This permanently deletes the session, its traffic and its alerts. You can’t undo it.</p>
    {deleteError && <p className="inline-error" role="alert">{deleteError}</p>}
  </Confirm>;

  if (reportId !== null) return <div key={reportId} className="page page-doc">
    <Link className="back" to="/history"><ArrowLeft size={15} aria-hidden="true" />All sessions</Link>
    <PageHead title={`Session #${reportId}`} />
    <Report key={reportId} id={reportId} open={open} remove={() => ask(reportId)} />
    {confirm}
  </div>;

  const rows = sessions.filter(s => filter === "all" || s.mode === filter);
  return <div className="page page-history">
    <PageHead title="History" description="Past monitoring sessions. Open one to read its report or export it." />
    <div className="toolbar">
      <Tabs label="Session source" value={filter} onChange={setFilter} items={[["all", "All sessions"], ["demo", "Simulated"], ["live", "Live"]]} />
      {loaded && <span className="muted num">{num(rows.length)} {rows.length === 1 ? "session" : "sessions"}</span>}
    </div>
    {!loaded ? <div className="card"><Empty title={online === false ? "Can’t reach the local server" : "Loading sessions…"}>
      {online === false ? "Your sessions will appear when it reconnects." : undefined}</Empty></div>
    : rows.length ? <div key={filter} className="table-card view-panel" data-direction={direction} role="region" aria-label="Monitoring sessions" tabIndex={0}>
      <table className="dbtable history-table">
        <colgroup>
          <col className="col-session" /><col className="col-source" /><col className="col-started" />
          <col className="col-duration" /><col className="col-packets" /><col className="col-alerts" /><col className="col-report" />
        </colgroup>
        <thead><tr>
          <th scope="col"><span><Database size={14} aria-hidden="true" />Session</span></th>
          <th scope="col"><span><Layers size={14} aria-hidden="true" />Source</span></th>
          <th scope="col"><span><CalendarClock size={14} aria-hidden="true" />Started</span></th>
          <th scope="col"><span><Clock3 size={14} aria-hidden="true" />Duration</span></th>
          <th scope="col" className="r"><span><Activity size={14} aria-hidden="true" />Packets</span></th>
          <th scope="col" className="r"><span><Bell size={14} aria-hidden="true" />Alerts</span></th>
          <th scope="col"><span><FileText size={14} aria-hidden="true" />Report</span></th>
        </tr></thead>
        <tbody ref={table}>{rows.map(s => <tr key={s.id} data-key={s.id} data-running={s.id === activeId}>
          <th scope="row"><Link className="row-open" to={`/monitor?session=${s.id}`}>Session #{s.id}<ChevronRight size={14} aria-hidden="true" /></Link></th>
          <td><ModeChip mode={s.mode} /></td>
          <td className="num muted">{when(s.started)}</td>
          <td className="num">{s.ended !== null ? duration(s.ended - s.started) : <span className="live-tag"><i aria-hidden="true" />Running</span>}</td>
          <td className="num r">{num(s.packets)}</td>
          <td className="num r">{s.alerts ? <Link className="cell-link" to={`/alerts?session=${s.id}`}>{num(s.alerts)}</Link> : <span className="muted">0</span>}</td>
          <td>{s.ended !== null ? <span className="cell-actions"><Link className="btn btn-ghost btn-xs" to={`/history?report=${s.id}`} aria-label={`Report for session ${s.id}`}>
            <FileText size={13} aria-hidden="true" />Open</Link>
            <button type="button" className="icon-btn icon-btn-sm row-delete" aria-label={`Delete session ${s.id}`} title="Delete session" onClick={() => ask(s.id)}>
              <Trash2 size={13} aria-hidden="true" /></button></span> : <span className="muted">—</span>}</td>
        </tr>)}</tbody>
      </table>
    </div> : <div key={filter} className="card view-panel" data-direction={direction}><Empty title={sessions.length ? "No sessions from this source" : "No sessions yet"}
      action={sessions.length ? undefined : <Link className="btn btn-primary btn-sm" to="/monitor">Go to Overview</Link>}>
      {sessions.length ? "Choose another source to see the rest." : "Start monitoring on Overview to record your first session."}
    </Empty></div>}
    {confirm}
  </div>;
}
