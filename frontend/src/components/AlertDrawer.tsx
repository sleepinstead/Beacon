import { useState, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { Dialog } from "@base-ui/react/dialog";
import { AnimatePresence, m, useDragControls, useMotionValue, useReducedMotion, useTransform } from "motion/react";
import { Activity, ArrowUpRight, Clock3, Gauge, Hash, Info, Network, ShieldCheck, ShieldOff, TriangleAlert, X } from "lucide-react";
import { canonicalAddress, detectionRules, num, threatDescriptions, when, type Alert, type Trusted } from "../lib/api";
import { alertIcon } from "../lib/alertIcons";
import { project, springs, SwapIcon } from "../lib/motion";
import { CopyButton, ModeChip, SeverityBadge } from "./ui";

const travel = 472;

export function AlertDrawer({ alert, close, trusted, setTrust, online }: {
  alert: Alert | null; close: () => void; trusted: Trusted[]; online: boolean;
  setTrust: (address: string, trust: boolean) => Promise<void>;
}) {
  const reduced = useReducedMotion();
  const x = useMotionValue(travel);
  // The scrim follows the panel, including while it is being dragged.
  const dim = useTransform(x, [0, travel], [1, 0]);
  const drag = useDragControls();

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement;
    if (reduced || event.button !== 0 || target.closest("button, a")) return;
    // With a mouse only the header drags, so the details stay selectable.
    if (event.pointerType === "mouse" && !target.closest(".drawer-head")) return;
    drag.start(event);
  }

  return <Dialog.Root open={alert !== null} onOpenChange={open => { if (!open) close(); }}>
    <AnimatePresence>
      {alert && <Dialog.Portal keepMounted key="drawer">
        <Dialog.Backdrop className="drawer-backdrop" render={reduced
          ? <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} />
          : <m.div style={{ opacity: dim }} />} />
        <Dialog.Popup className="drawer" aria-describedby={undefined} render={reduced
          ? <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} />
          : <m.div style={{ x }} initial={{ x: travel }} animate={{ x: 0 }} exit={{ x: travel, transition: springs.leave }} transition={springs.sheet}
              onPointerDown={startDrag} drag="x" dragListener={false} dragControls={drag}
              dragConstraints={{ left: 0, right: 0 }} dragElastic={{ left: 0.06, right: 1 }}
              onDragEnd={(_, info) => { if (x.get() + project(info.velocity.x) > travel / 2) close(); }} />}>
          <Details alert={alert} close={close} online={online} setTrust={setTrust}
            trusted={trusted.some(row => row.address === canonicalAddress(alert.source))} />
        </Dialog.Popup>
      </Dialog.Portal>}
    </AnimatePresence>
  </Dialog.Root>;
}

function Details({ alert, close, trusted, setTrust, online }: {
  alert: Alert; close: () => void; trusted: boolean; online: boolean; setTrust: (address: string, trust: boolean) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rule = detectionRules.find(([key]) => key === alert.rule);
  const Icon = alertIcon(alert.rule);
  const ratio = Math.min(1, alert.threshold / Math.max(alert.observed, alert.threshold, 1));

  async function toggleTrust() {
    setBusy(true); setError("");
    try { await setTrust(alert.source, !trusted); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }

  return <>
    <header className="drawer-head">
      <span className="drawer-icon" data-severity={alert.severity}><Icon size={17} strokeWidth={1.8} aria-hidden="true" /></span>
      <Dialog.Title className="drawer-title">{alert.title}</Dialog.Title>
      <Dialog.Close className="icon-btn" aria-label="Close alert"><X size={16} aria-hidden="true" /></Dialog.Close>
    </header>
    <div className="drawer-body">
      <p className="callout"><Info size={15} aria-hidden="true" />{threatDescriptions[alert.rule] ?? "This alert came from a rule this version of Beacon doesn’t recognize."}</p>

      <dl className="props">
        <div><dt><Gauge size={15} aria-hidden="true" />Severity</dt><dd><SeverityBadge severity={alert.severity} /></dd></div>
        <div><dt><Hash size={15} aria-hidden="true" />Risk score</dt>
          <dd>{alert.score == null ? <span className="muted">Not scored</span> : <span className="score"><strong className="num">{alert.score}</strong> / 100</span>}</dd></div>
        <div><dt><Network size={15} aria-hidden="true" />Source IP</dt>
          <dd className="drawer-source"><code>{alert.source}</code>
            <CopyButton key={alert.id} text={alert.source} label="source IP" className="btn btn-ghost btn-xs">Copy</CopyButton></dd></div>
        <div><dt><Clock3 size={15} aria-hidden="true" />Detected</dt><dd>{when(alert.ts)}</dd></div>
        <div><dt><Activity size={15} aria-hidden="true" />Session</dt><dd><span className="num">#{alert.session_id}</span><ModeChip mode={alert.mode} /></dd></div>
      </dl>

      <section className="evidence" aria-labelledby="evidence-title">
        <header><h3 id="evidence-title">{alert.metric}</h3><span className="muted">{num(alert.window)} s window</span></header>
        {rule && <p className="muted small">{rule[2]}</p>}
        <div className="evidence-meter" data-severity={alert.severity} aria-hidden="true">
          <i /><b style={{ left: `${ratio * 100}%` }} />
        </div>
        <dl className="evidence-counts">
          <div><dt>Observed</dt><dd className="num">{num(alert.observed)}</dd></div>
          <div><dt>Threshold</dt><dd className="num">{num(alert.threshold)}</dd></div>
          <div><dt>Over by</dt><dd className="num">{alert.threshold ? `${num(Math.round((alert.observed / alert.threshold - 1) * 100))}%` : "—"}</dd></div>
        </dl>
      </section>
    </div>
    <footer className="drawer-foot">
      <p className={error ? "inline-error" : "muted small"} role="status">{error ? <><TriangleAlert size={14} aria-hidden="true" />{error}</>
        : trusted ? "Trusted. New activity from this IP won’t raise alerts." : ""}</p>
      <button type="button" className="btn btn-outline" onClick={() => void toggleTrust()} disabled={busy || !online}
        title={trusted ? "Raise alerts for this IP again" : "Stop raising alerts for this IP"}>
        <SwapIcon id={trusted ? "off" : "on"}>{trusted ? <ShieldOff size={15} /> : <ShieldCheck size={15} />}</SwapIcon>
        {trusted ? "Stop trusting" : "Trust this IP"}
      </button>
      <Link className="btn btn-primary" to={`/monitor?session=${alert.session_id}`} onClick={close}>
        View session <ArrowUpRight size={15} aria-hidden="true" />
      </Link>
    </footer>
  </>;
}
