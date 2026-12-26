import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { animate, useReducedMotion } from "motion/react";
import type { Alert, Summary } from "../lib/api";
import { clock, num, size } from "../lib/api";
import { springs } from "../lib/motion";

export type Metric = "packets" | "bytes";
const pad = { top: 18, right: 16, bottom: 30, left: 52 };

/* Fritsch–Carlson monotone cubic: smooth, never overshoots below zero. */
function smooth(points: [number, number][]) {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M${points[0][0]},${points[0][1]}`;
  const dx: number[] = [], slope: number[] = [], tangent: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = points[i + 1][0] - points[i][0];
    slope[i] = (points[i + 1][1] - points[i][1]) / (dx[i] || 1);
  }
  tangent[0] = slope[0];
  tangent[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) tangent[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) { tangent[i] = 0; tangent[i + 1] = 0; continue; }
    const a = tangent[i] / slope[i], b = tangent[i + 1] / slope[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); tangent[i] = t * a * slope[i]; tangent[i + 1] = t * b * slope[i]; }
  }
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i], [x1, y1] = points[i + 1], h = dx[i] / 3;
    d += `C${x0 + h},${y0 + tangent[i] * h} ${x1 - h},${y1 - tangent[i + 1] * h} ${x1},${y1}`;
  }
  return d;
}

function niceScale(max: number) {
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, max / 4)));
  const step = ([1, 2, 2.5, 5, 10].find(n => n * magnitude >= max / 4) ?? 10) * magnitude;
  const ceiling = Math.max(step, Math.ceil(max / step) * step);
  return { step, ceiling, ticks: Array.from({ length: Math.round(ceiling / step) + 1 }, (_, i) => i * step) };
}

type Shape = { ts: number[]; points: [number, number][] };
const rank = { low: 0, medium: 1, high: 2 };

/* Where a moment sits on a drawn line, so the next line can grow out of it. */
function locate({ ts, points }: Shape, at: number): [number, number] {
  if (at <= ts[0]) return points[0];
  const i = ts.findIndex(value => value >= at);
  if (i === -1) return points[points.length - 1];
  const t = (at - ts[i - 1]) / (ts[i] - ts[i - 1] || 1);
  return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
}

export function TrafficChart({ summary, metric, live = false, empty, onOpenAlert }: {
  summary: Summary | null; metric: Metric; live?: boolean; onOpenAlert?: (alert: Alert) => void; empty?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [dims, setDims] = useState({ w: 0, h: 0 });
  // A share of the width rather than an index, so the reading stays under the pointer as new data arrives.
  const [hover, setHover] = useState<number | null>(null);
  const reduced = useReducedMotion();
  const line = useRef<SVGPathElement>(null);
  const area = useRef<SVGPathElement>(null);
  const tip = useRef<SVGGElement>(null);
  const drawn = useRef<(Shape & { w: number; h: number }) | null>(null);
  const motion = useRef<{ stop: () => void } | null>(null);
  const [focusIndex, setFocusIndex] = useState<number | null>(null);

  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const update = () => setDims({ w: node.clientWidth, h: node.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const model = useMemo(() => {
    if (!summary?.timeline.length) return null;
    const bucket = summary.bucket || 1;
    const totals = new Map(summary.timeline.map(row => [row.ts, row[metric]]));
    const slots = Math.max(2, Math.floor((summary.end - summary.start) / bucket) + 1);
    const values = Array.from({ length: slots }, (_, i) => {
      const ts = summary.start + i * bucket;
      return { ts, value: totals.get(ts) ?? 0 };
    });
    const peak = values.reduce((best, point) => point.value > best.value ? point : best, values[0]);
    const scale = niceScale(Math.max(1, peak.value));
    const markers = new Map<number, Alert[]>();
    for (const alert of summary.alerts) {
      const index = Math.round((alert.ts - summary.start) / bucket);
      if (index < 0 || index >= slots) continue;
      markers.set(index, [...(markers.get(index) ?? []), alert]);
    }
    return { values, peak, scale, markers, bucket };
  }, [summary, metric]);

  const format = metric === "packets" ? num : size;
  const tick = metric === "packets" ? (n: number) => n >= 1000 ? `${num(n / 1000)}k` : num(n) : (n: number) => n ? size(n) : "0";
  const unit = (n: number) => metric === "packets" ? `${num(n)} ${n === 1 ? "packet" : "packets"}` : size(n);

  const innerW = Math.max(0, dims.w - pad.left - pad.right);
  const innerH = Math.max(0, dims.h - pad.top - pad.bottom);

  const shape = useMemo<Shape | null>(() => {
    if (!model || !dims.w) return null;
    const steps = model.values.length - 1;
    return { ts: model.values.map(p => p.ts), points: model.values.map((p, i) => [pad.left + innerW * i / steps, pad.top + innerH - p.value / model.scale.ceiling * innerH]) };
  }, [model, dims.w, innerW, innerH]);

  // Morph from the line on screen, even halfway through the last morph, instead of jumping each second.
  useLayoutEffect(() => {
    motion.current?.stop();
    if (!shape) { drawn.current = null; return; }
    const draw = (points: [number, number][]) => {
      drawn.current = { ts: shape.ts, points, w: dims.w, h: dims.h };
      const path = smooth(points), base = pad.top + innerH, end = points[points.length - 1];
      line.current?.setAttribute("d", path);
      area.current?.setAttribute("d", `${path}L${end[0]},${base}L${points[0][0]},${base}Z`);
      tip.current?.setAttribute("transform", `translate(${end[0]} ${end[1]})`);
    };
    const before = drawn.current;
    if (!before || reduced || before.w !== dims.w || before.h !== dims.h) { draw(shape.points); return; }
    const from = shape.ts.map(ts => locate(before, ts));
    draw(from);
    motion.current = animate(0, 1, { ...springs.data, onUpdate: t => draw(shape.points.map(([px, py], i) => [
      from[i][0] + (px - from[i][0]) * t, from[i][1] + (py - from[i][1]) * t,
    ])) });
  }, [shape, reduced, dims.w, dims.h, innerH]);
  useEffect(() => () => motion.current?.stop(), []);

  if (!model || dims.w === 0) {
    return <div className="chart" ref={box}>
      {dims.w > 0 && <svg className="chart-svg" width={dims.w} height={dims.h} aria-hidden="true">
        {[0, 1, 2, 3, 4].map(i => <line key={i} className="chart-grid" x1={pad.left} x2={dims.w - pad.right}
          y1={pad.top + (innerH / 4) * i} y2={pad.top + (innerH / 4) * i} />)}
        <path className="chart-ghost" d={smooth(Array.from({ length: 24 }, (_, i) => [
          pad.left + (innerW / 23) * i,
          pad.top + innerH * (0.62 - 0.18 * Math.sin(i / 2.6) - 0.08 * Math.sin(i / 1.3)),
        ] as [number, number]))} />
      </svg>}
      <div className="chart-empty">{empty}</div>
    </div>;
  }

  const { values, scale, markers } = model;
  const x = (i: number) => pad.left + (values.length === 1 ? innerW : (innerW * i) / (values.length - 1));
  const y = (v: number) => pad.top + innerH - (v / scale.ceiling) * innerH;
  const last = values.length - 1;
  // Equal steps back from the newest reading, with enough room for each label.
  const labelStep = Math.max(1, Math.ceil(last / Math.max(1, Math.min(5, Math.floor(innerW / 110)))));
  const labels: number[] = [];
  for (let i = last; i >= 0; i -= labelStep) labels.unshift(i);
  const active = hover !== null ? Math.round(hover * last) : focusIndex !== null ? Math.min(focusIndex, last) : null;
  const point = active !== null ? values[active] : null;
  const pins: { at: number; left: number; alerts: Alert[] }[] = [];
  for (const [at, alerts] of [...markers].sort((a, b) => a[0] - b[0])) {
    const previous = pins[pins.length - 1];
    if (previous && x(at) - previous.left < 18) previous.alerts = [...alerts, ...previous.alerts];
    else pins.push({ at, left: x(at), alerts });
  }
  const worst = (alerts: Alert[]) => alerts.reduce((best, alert) => rank[alert.severity] > rank[best.severity] ? alert : best);
  const tipLeft = active !== null ? Math.min(Math.max(x(active), pad.left + 90), dims.w - 90) : 0;
  const tipAlerts = active !== null ? markers.get(active) ?? [] : [];

  function pick(clientX: number) {
    const rect = box.current!.getBoundingClientRect();
    const ratio = (clientX - rect.left - pad.left) / (innerW || 1);
    setHover(Math.min(1, Math.max(0, ratio)));
  }

  return <div className="chart" ref={box}>
    <svg className="chart-svg" width={dims.w} height={dims.h} viewBox={`0 0 ${dims.w} ${dims.h}`} role="img"
      aria-label={`${metric === "packets" ? "Packets" : "Data"} over time, peak ${unit(model.peak.value)} at ${clock(model.peak.ts)}`}>
      <defs>
        <linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--data-fill-top)" />
          <stop offset="100%" stopColor="var(--data-fill-bottom)" />
        </linearGradient>
      </defs>
      {scale.ticks.map(t => <g key={t}>
        <line className="chart-grid" data-zero={t === 0} x1={pad.left} x2={dims.w - pad.right} y1={y(t)} y2={y(t)} />
        <text className="chart-tick" x={pad.left - 12} y={y(t)} dy="0.35em" textAnchor="end">{tick(t)}</text>
      </g>)}
      {labels.map(i => <text key={i} className="chart-tick" x={x(i)} y={dims.h - 8}
        textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"}>{clock(values[i].ts)}</text>)}
      <g className="chart-series">
        <path className="chart-area" ref={area} fill="url(#chart-fill)" />
        <path className="chart-line" ref={line} />
      </g>
      {point && active !== null && <g className="chart-cursor">
        <line x1={x(active)} x2={x(active)} y1={pad.top} y2={pad.top + innerH} />
        <circle cx={x(active)} cy={y(point.value)} r="5" />
      </g>}
      <g ref={tip} className="chart-now" data-shown={live && active === null}>
        <circle className="chart-now-pulse" r="4" />
        <circle r="4" />
      </g>
    </svg>

    <div className="chart-hit" tabIndex={0} role="slider" aria-label="Inspect traffic over time. Press Enter on a reading with alerts to open one."
      aria-valuemin={1} aria-valuemax={values.length} aria-valuenow={(active ?? last) + 1}
      aria-valuetext={`${clock(values[active ?? last].ts)}: ${unit(values[active ?? last].value)}`}
      style={{ left: pad.left, top: pad.top, width: innerW, height: innerH }}
      onPointerMove={event => pick(event.clientX)} onPointerDown={event => pick(event.clientX)}
      onPointerLeave={() => setHover(null)} onBlur={() => setFocusIndex(null)}
      onKeyDown={event => {
        const current = Math.min(focusIndex ?? last, last);
        const here = markers.get(current);
        if (event.key === "Enter" && here && onOpenAlert) { event.preventDefault(); onOpenAlert(worst(here)); return; }
        const next = event.key === "Home" ? 0 : event.key === "End" ? last
          : event.key === "ArrowLeft" || event.key === "ArrowDown" ? Math.max(0, current - 1)
          : event.key === "ArrowRight" || event.key === "ArrowUp" ? Math.min(last, current + 1) : null;
        if (next === null) return;
        event.preventDefault();
        setHover(null);
        setFocusIndex(next);
      }} />

    {onOpenAlert && pins.map(({ at, left, alerts }) => {
      const alert = worst(alerts);
      return <button type="button" key={alerts[alerts.length - 1].id} className="chart-pin" tabIndex={-1} data-severity={alert.severity}
        style={{ transform: `translateX(${left}px)` }} onPointerEnter={() => setHover(at / last)} onPointerLeave={() => setHover(null)}
        onClick={() => onOpenAlert(alert)} aria-label={alerts.length > 1 ? `${alerts.length} alerts, including ${alert.title}` : alert.title}><i /></button>;
    })}

    {point && active !== null && <div className="chart-tip" style={{ left: tipLeft, top: Math.max(4, y(point.value) - 16) }} aria-hidden="true">
      <span className="chart-tip-time">{clock(point.ts)}</span>
      <span className="chart-tip-row"><i />{format(point.value)}<em>{metric === "packets" ? (point.value === 1 ? " packet" : " packets") : ""}</em></span>
      {tipAlerts.slice(0, 2).map(alert => <span key={alert.id} className="chart-tip-row" data-severity={alert.severity}><i />{alert.title}</span>)}
      {tipAlerts.length > 2 && <span className="chart-tip-more">+{tipAlerts.length - 2} more</span>}
    </div>}
  </div>;
}
