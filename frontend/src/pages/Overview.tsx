import { useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import NumberFlow, { type Format } from "@number-flow/react";
import { ArrowLeft, ArrowRight, ArrowUpRight, FileText, Play, Square, TriangleAlert } from "lucide-react";
import type { Mode, Preferences, Span } from "../preferences";
import { ago, duration, modeLabel, num, sessionLength, sessionNumber, size, useSummary, when, type Alert, type Status, type Summary } from "../lib/api";
import { Kick, SwapIcon, useListMotion } from "../lib/motion";
import { Card, CopyButton, Empty, ModeChip, Segmented, SeverityBadge } from "../components/ui";
import { TrafficChart, type Metric } from "../components/TrafficChart";

// The --smooth spring from tokens.css. Readings settle without overshooting their true value.
const settle = "linear(0, 0.068, 0.21, 0.365, 0.507, 0.627, 0.723, 0.798, 0.854, 0.895, 0.925, 0.947, 0.963, 0.974, 0.982, 0.988, 0.991, 0.994, 0.996, 0.997, 1)";
const flowTiming = {
  spinTiming: { duration: 620, easing: settle },
  transformTiming: { duration: 520, easing: settle },
  opacityTiming: { duration: 220, easing: "ease-out" },
};

function CaptureCommand() {
  const command = "bash scripts/capture.sh";
  return <div className="command"><code>{command}</code><CopyButton text={command} label="capture command" className="icon-btn icon-btn-sm" /></div>;
}

function SessionCard({ status, recording, busy, mode, setMode, act, summary, inspecting }: {
  status: Status; recording: boolean; busy: boolean; mode: Mode; setMode: (m: Mode) => void;
  act: (path: string, data?: object) => void; summary: Summary | null; inspecting: number | null;
}) {
  if (inspecting !== null) {
    const session = summary?.session;
    return <Card className="b-session" title={`Session #${inspecting}`} labelledBy="session-title"
      meta={session ? <ModeChip mode={session.mode} /> : null}>
      <dl className="mini-props">
        <div><dt>Started</dt><dd>{session ? when(session.started) : "—"}</dd></div>
        <div><dt>Duration</dt><dd className="num">{summary ? (session?.ended === null ? "In progress" : duration(sessionLength(summary))) : "—"}</dd></div>
      </dl>
      <div className="session-actions">
        <Link className="btn btn-outline" to="/monitor"><ArrowLeft size={15} aria-hidden="true" />Back to live</Link>
        {session?.ended != null && <Link className="btn btn-primary" to={`/history?report=${inspecting}`}><FileText size={15} aria-hidden="true" />Open report</Link>}
      </div>
    </Card>;
  }
  const active = status.id !== null;
  const selection = status.mode ?? mode;
  return <Card className="b-session" data-active={active} title={active ? (selection === "demo" ? "Demo session" : "Live session") : "New session"}
    labelledBy="session-title" meta={active ? <span className="num">#{status.id}</span> : null}>
    {!active ? <>
      <Segmented label="Capture source" value={mode} onChange={setMode} disabled={busy}
        items={[["demo", "Demo"], ["live", "Live capture"]]} />
      <p className="session-copy" key={mode}>{mode === "demo"
        ? "Simulated traffic with scans, SYN bursts and failed SSH logins. Works offline."
        : "Real IP packets from this computer’s network interface. Needs the capture script."}</p>
    </> : <>
      <div className="session-running">
        <div className="session-running-head">
          <div className="session-running-status" role="status">
            <strong>{recording ? (selection === "demo" ? "Generating traffic" : "Capturing packets") : status.error ? "Capture interrupted" : "Waiting for capture"}</strong>
          </div>
          <dl className="session-elapsed">
            <dt>Elapsed</dt>
            <dd className="num">{summary ? duration(sessionLength(summary)) : "—"}</dd>
          </dl>
        </div>
      </div>
      <dl className="session-running-details">
        <div><dt>Started</dt><dd className="num">{summary ? new Date(summary.session.started * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—"}</dd></div>
        <div><dt>Source</dt><dd>{selection === "demo" ? "Simulated" : "Interface"}</dd></div>
        <div><dt>Rules</dt><dd>{selection === "demo" ? "5 armed" : "4 + SSH"}</dd></div>
      </dl>
      {status.mode === "live" && !status.connected && <div className="session-help">
        <p>Run this in Terminal from the project folder:</p>
        <CaptureCommand />
      </div>}
      {status.error && <p className="inline-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{status.error}</p>}
      {status.sshLog === "unavailable" && <p className="inline-error" role="status"><TriangleAlert size={14} aria-hidden="true" />SSH detection needs read access to the authentication logs.</p>}
      {status.sshLog === "redacted" && <p className="inline-error" role="status"><TriangleAlert size={14} aria-hidden="true" />Some SSH failures hide their source address and can’t be counted.</p>}
    </>}
    <div className="session-actions">
      <button type="button" className={active ? "btn btn-stop" : "btn btn-primary btn-wide"} disabled={busy}
        onClick={() => active ? act("/stop") : act("/start", { mode })}>
        <SwapIcon id={active ? "stop" : "start"}>{active ? <Square size={13} fill="currentColor" /> : <Play size={14} fill="currentColor" />}</SwapIcon>
        {active ? "Stop monitoring" : "Start monitoring"}
      </button>
    </div>
  </Card>;
}

function Stat({ label, range, value, format, suffix, to, className, kick }: {
  label: string; range: string; kick?: boolean; value: number | null; format?: Format; suffix?: string; to?: string; className?: string;
}) {
  const body = <>
    <span className="stat-label"><span>{label}{range && <em>{range}</em>}</span>{to && <ArrowUpRight size={13} aria-hidden="true" />}</span>
    <span className="stat-value num">{value === null ? "—"
      : <Kick value={kick ? value : null}><NumberFlow value={value} format={format} suffix={suffix} {...flowTiming} /></Kick>}</span>
  </>;
  return <div className={`card stat ${className ?? ""}`}>{to ? <Link to={to} className="stat-link">{body}</Link> : body}</div>;
}

function bytesParts(n: number): [number, string] {
  if (n >= 1073741824) return [n / 1073741824, " GB"];
  if (n >= 1048576) return [n / 1048576, " MB"];
  if (n >= 1024) return [n / 1024, " KB"];
  return [n, " B"];
}

function AlertFeed({ summary, open, sessionId, span }: { span: Span; summary: Summary | null; open: (a: Alert) => void; sessionId: number | null }) {
  const alerts = summary?.alerts ?? [];
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list, { onlyAtTop: list });
  return <Card className="b-alerts" title="Alerts" labelledBy="feed-title" meta={summary ? <span className="num"><Kick value={summary.alert_count}>{num(summary.alert_count)}</Kick></span> : null}
    actions={sessionId !== null && alerts.length > 0 ? <Link className="text-link" to={`/alerts?session=${sessionId}`}>View all<ArrowRight size={13} aria-hidden="true" /></Link> : null}>
    {alerts.length ? <ul className="feed" ref={list} key={span}>
      {alerts.slice(0, 12).map(alert => <li key={alert.id} data-key={alert.id}>
        <button type="button" className="feed-row" onClick={() => open(alert)}>
          <SeverityBadge severity={alert.severity} />
          <span className="feed-main"><strong>{alert.title}</strong><span className="mono">{alert.source}</span></span>
          <span className="feed-side num">{alert.score != null && <b>{alert.score}</b>}<time dateTime={new Date(alert.ts * 1000).toISOString()}>{ago(alert.ts)}</time></span>
        </button>
      </li>)}
    </ul> : <Empty title={span === "minute" ? "No alerts in the last minute" : "No alerts in this session"}>
      {span === "minute" ? "Switch the chart to Session to see earlier detections." : "Detections land here the moment a rule fires."}</Empty>}
  </Card>;
}

function Packets({ summary, capturing }: { summary: Summary | null; capturing: boolean }) {
  const packets = summary?.recent ?? [];
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLTableSectionElement>(null);
  useListMotion(rows, { onlyAtTop: scroller });
  return <Card className="b-packets" title="Recent packets" labelledBy="packets-title"
    meta={capturing ? <span className="live-tag"><i aria-hidden="true" />Live</span> : null}>
    {packets.length ? <div className="packets" ref={scroller}>
      <table>
        <thead><tr><th scope="col">Time</th><th scope="col">Route</th><th scope="col">Proto</th><th scope="col" className="r">Size</th></tr></thead>
        <tbody ref={rows}>{packets.map(p => <tr key={p.id} data-key={p.id}>
          <td className="num muted">{new Date(p.ts * 1000).toLocaleTimeString([], { hour12: false })}</td>
          <td className="mono route"><span>{p.source}</span><span className="route-to"><ArrowRight size={11} aria-label="to" />{p.destination}{p.port != null && <em>:{p.port}</em>}</span></td>
          <td><span className="proto">{p.protocol}</span></td>
          <td className="num r">{size(p.bytes)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <Empty title={capturing ? "Listening for packets" : "Packets show while monitoring"}>
      {capturing ? "Each packet’s route and size appears here as it arrives." : "Beacon keeps individual packets in memory only during a session."}
    </Empty>}
  </Card>;
}

export function OverviewPage({ status, recording, act, busy, defaults, openAlert }: {
  status: Status; recording: boolean; act: (path: string, data?: object) => void; busy: boolean;
  defaults: Pick<Preferences, "capture" | "range">; openAlert: (a: Alert) => void;
}) {
  const [mode, setMode] = useState<Mode>(defaults.capture);
  const [span, setSpan] = useState<Span>(defaults.range);
  const [metric, setMetric] = useState<Metric>("packets");
  const [query] = useSearchParams();
  const inspecting = sessionNumber(query.get("session"));
  const sessionId = inspecting ?? status.id;
  const live = sessionId !== null && sessionId === status.id;
  const { summary, error, span: shownSpan } = useSummary(sessionId, span, live);
  const range = summary && shownSpan === "minute" ? "last min" : "";
  const total = summary ? (metric === "packets" ? summary.packets : summary.bytes) : null;
  const [totalValue, totalUnit] = metric === "bytes" && total !== null ? bytesParts(total) : [total, total === 1 ? " packet" : " packets"];
  const peak = summary?.timeline.reduce((best, row) => row[metric] > best ? row[metric] : best, 0) ?? 0;
  const perBucket = summary && summary.bucket > 1 ? `per ${summary.bucket} s` : "per second";
  const rate = summary && summary.elapsed > 0 ? summary.packets / summary.elapsed : null;
  const [dataValue, dataUnit] = bytesParts(summary?.bytes ?? 0);

  return <div key={inspecting ?? "overview"} className="bento">
    <h1 className="visually-hidden" tabIndex={-1}>Overview</h1>
    <Card className="b-chart" labelledBy="traffic-title" title="Traffic"
      meta={sessionId !== null ? `${metric === "packets" ? "Packets" : "Data"} ${perBucket}` : "No session"}
      actions={<>
        <Segmented size="sm" label="Chart metric" value={metric} onChange={setMetric} disabled={!summary}
          items={[["packets", "Packets"], ["bytes", "Data"]]} />
        <Segmented size="sm" label="Time range" value={span} onChange={setSpan} disabled={sessionId === null}
          items={[["all", "Session"], ["minute", "Last min"]]} />
      </>}>
      <div className="readout">
        <span className="readout-value num">{totalValue === null ? "—"
          : <NumberFlow value={totalValue} format={{ maximumFractionDigits: metric === "bytes" ? 1 : 0 }} {...flowTiming} />}</span>
        <span className="readout-unit">{totalValue === null ? "" : totalUnit.trim()}{shownSpan === "minute" && total !== null ? " in the last minute" : ""}</span>
        {summary && peak > 0 && <span className="readout-peak">Peak <strong className="num">{metric === "packets" ? num(peak) : size(peak)}</strong> {perBucket}</span>}
      </div>
      {error && <p className="inline-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{error}</p>}
      <TrafficChart summary={summary} metric={metric} live={live && recording} onOpenAlert={openAlert}
        empty={sessionId === null ? <><strong>Your traffic will draw here</strong><span>Start a demo or live session to watch packets arrive second by second.</span></>
          : summary ? <><strong>{status.mode === "live" && live ? "Waiting for packets" : "No traffic in this range"}</strong>
            <span>{status.mode === "live" && live ? "Start the capture script to stream this interface." : "Switch to the whole session to see earlier traffic."}</span></>
          : error ? <><strong>This session isn’t available</strong><span>It may have been deleted, or the local server may be offline.</span></>
          : <span role="status">Loading session traffic…</span>} />
    </Card>

    <SessionCard status={status} recording={recording} busy={busy} mode={mode} setMode={setMode} act={act} summary={summary} inspecting={inspecting} />

    <div className="b-stats">
      <Stat label="Packets" range={range} value={summary?.packets ?? null} />
      <Stat label="Data" range={range} value={summary ? Number(dataValue.toFixed(1)) : null} suffix={summary ? dataUnit : undefined} />
      <Stat label="Packets / s" range={range} value={rate === null ? null : Number(rate.toFixed(1))} format={{ maximumFractionDigits: 1 }} />
      <Stat label="Alerts" range={range} kick value={summary?.alert_count ?? null} to={sessionId !== null ? `/alerts?session=${sessionId}` : undefined}
        className={summary?.alert_count ? "stat-alert" : undefined} />
    </div>

    <AlertFeed key={`feed-${sessionId}`} span={sessionId === null ? "all" : shownSpan} summary={summary} open={openAlert} sessionId={sessionId} />
    <Packets key={`packets-${sessionId}`} summary={summary} capturing={live} />
    <p className="visually-hidden" role="status">{summary ? `${modeLabel(summary.session.mode)} session ${summary.session.id}` : ""}</p>
  </div>;
}
