import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Dialog } from "@base-ui/react/dialog";
import { Activity, ArrowUpRight, Check, Clock3, Copy, Gauge, Hash, Info, Network, Radio, ScanLine, ShieldAlert, X } from "lucide-react";
import { detectionRules, num, threatDescriptions, when, type Alert } from "../lib/api";
import { ModeChip, SeverityBadge } from "./ui";

const ruleIcons = { ports: ScanLine, syn: Network, spike: Activity, echo: Radio, ssh: ShieldAlert };

export function AlertDrawer({ alert, close }: { alert: Alert | null; close: () => void }) {
  const [shown, setShown] = useState<Alert | null>(alert);
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  useEffect(() => { if (alert) { setShown(alert); setCopied(null); } }, [alert]);
  const current = alert ?? shown;
  const rule = current ? detectionRules.find(([key]) => key === current.rule) : undefined;
  const Icon = current ? ruleIcons[current.rule] : Activity;
  const ratio = current ? Math.min(1, current.threshold / Math.max(current.observed, current.threshold)) : 0;

  async function copySource() {
    if (!current) return;
    try { await navigator.clipboard.writeText(current.source); setCopied("copied"); }
    catch { setCopied("failed"); }
  }

  return <Dialog.Root open={alert !== null} onOpenChange={open => { if (!open) close(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="drawer-backdrop" />
      <Dialog.Popup className="drawer" aria-describedby={undefined}>
        {current && <>
          <header className="drawer-head">
            <span className="drawer-icon" data-severity={current.severity}><Icon size={17} strokeWidth={1.8} aria-hidden="true" /></span>
            <Dialog.Title className="drawer-title">{current.title}</Dialog.Title>
            <Dialog.Close className="icon-btn" aria-label="Close alert"><X size={16} aria-hidden="true" /></Dialog.Close>
          </header>
          <div className="drawer-body">
            <p className="callout"><Info size={15} aria-hidden="true" />{threatDescriptions[current.rule]}</p>

            <dl className="props">
              <div><dt><Gauge size={15} aria-hidden="true" />Severity</dt><dd><SeverityBadge severity={current.severity} /></dd></div>
              <div><dt><Hash size={15} aria-hidden="true" />Risk score</dt>
                <dd>{current.score == null ? <span className="muted">Not scored</span> : <span className="score"><strong className="num">{current.score}</strong> / 100</span>}</dd></div>
              <div><dt><Network size={15} aria-hidden="true" />Source IP</dt>
                <dd className="drawer-source"><code>{current.source}</code>
                  <button type="button" className="btn btn-ghost btn-xs" onClick={() => void copySource()}>
                    {copied === "copied" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
                    {copied === "copied" ? "Copied" : "Copy"}
                  </button></dd></div>
              <div><dt><Clock3 size={15} aria-hidden="true" />Detected</dt><dd>{when(current.ts)}</dd></div>
              <div><dt><Activity size={15} aria-hidden="true" />Session</dt><dd><span className="num">#{current.session_id}</span><ModeChip mode={current.mode} /></dd></div>
            </dl>
            <p role="status" className={copied === "failed" ? "muted small" : "visually-hidden"}>
              {copied === "copied" ? "Source IP copied." : copied === "failed" ? "Couldn’t copy. Select the address to copy it." : ""}
            </p>

            <section className="evidence" aria-labelledby="evidence-title">
              <header><h3 id="evidence-title">{current.metric}</h3><span className="muted">{num(current.window)} s window</span></header>
              {rule && <p className="muted small">{rule[2]}</p>}
              <div className="evidence-meter" data-severity={current.severity} aria-hidden="true">
                <i style={{ width: "100%" }} />
                <b style={{ left: `${ratio * 100}%` }} />
              </div>
              <dl className="evidence-counts">
                <div><dt>Observed</dt><dd className="num">{num(current.observed)}</dd></div>
                <div><dt>Threshold</dt><dd className="num">{num(current.threshold)}</dd></div>
                <div><dt>Over by</dt><dd className="num">{current.threshold ? `${num(Math.round((current.observed / current.threshold - 1) * 100))}%` : "—"}</dd></div>
              </dl>
            </section>
          </div>
          <footer className="drawer-foot">
            <Link className="btn btn-primary" to={`/monitor?session=${current.session_id}`} onClick={close}>
              View session traffic <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </footer>
        </>}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}
