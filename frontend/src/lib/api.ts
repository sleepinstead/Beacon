import { useEffect, useState } from "react";
import { echoRule, rules, sshRule, type AlertSeverity, type Mode, type Rule, type Span } from "../preferences";

export type Status = {
  id: number | null; mode: Mode | null; connected: boolean; error: string | null;
  sshLog: "connecting" | "listening" | "unavailable" | "redacted" | null;
};
export type Session = { id: number; mode: Mode; started: number; ended: number | null };
export type Saved = Session & { packets: number; bytes: number; alerts: number };
export type Alert = {
  id: number; session_id: number; ts: number; title: string; rule: Rule | "echo" | "ssh"; source: string;
  severity: AlertSeverity; observed: number; threshold: number; metric: string; window: number; mode: Mode; score?: number;
};
export type Packet = { id: number; ts: number; source: string; destination: string; protocol: string; port: number | null; bytes: number };
export type Trusted = { address: string; added: number };
export type AlertSort = "time" | "risk" | "severity" | "detection" | "source";
export type AlertPage = { total: number; alerts: Alert[]; timeline: { ts: number; severity: AlertSeverity; count: number }[] };
export type Summary = {
  session: Session; packets: number; bytes: number; alert_count: number; elapsed: number;
  start: number; end: number; bucket: number;
  protocols: { protocol: string; packets: number }[];
  sources: { source: string; packets: number; bytes: number }[];
  timeline: { ts: number; packets: number; bytes: number }[];
  alerts: Alert[]; recent: Packet[];
};

export async function api<T>(path: string, method = "GET", body?: object, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(5000);
  const response = await fetch("/api" + path, {
    method, headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(typeof error?.detail === "string" ? error.detail : "The request could not be completed.");
  }
  return response.json();
}

const numberFormatter = new Intl.NumberFormat();
export const num = (n: number) => numberFormatter.format(n);
export const fixed = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
export const clock = (n: number) => new Date(n * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
export const size = (n: number) => n >= 1073741824 ? fixed(n / 1073741824) + " GB" : n >= 1048576 ? fixed(n / 1048576) + " MB" : n >= 1024 ? fixed(n / 1024) + " KB" : num(n) + " B";
export const modeLabel = (mode: Mode) => mode === "demo" ? "Simulated" : "Live";
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const dateTimeFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const day = (n: number) => dateFormat.format(new Date(n * 1000));
export const when = (n: number) => dateTimeFormat.format(new Date(n * 1000));

export function duration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/* A summary’s own `elapsed` covers the selected range, so the session’s length is worked out here. */
export const sessionLength = ({ session, end }: Summary) => Math.max(1, (session.ended ?? end + 1) - session.started);

export function canonicalAddress(address: string) {
  if (!address.includes(":")) return address;
  try { return new URL(`http://[${address}]`).hostname.slice(1, -1); } catch { return address; }
}

export function ago(ts: number, now = Date.now() / 1000) {
  const s = Math.max(0, Math.round(now - ts));
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return day(ts);
}

export const severities = {
  high: { label: "High" },
  medium: { label: "Medium" },
  low: { label: "Low" },
} as const;

export const detectionRules = [...rules, echoRule, sshRule] as const;

export const threatDescriptions: Record<Alert["rule"], string> = {
  ports: "Many ports contacted by one source may indicate a scan to find available services. Authorized network tools can cause this too.",
  syn: "Many connection starts may indicate probing or a SYN flood. Check whether the source is expected; this alert doesn’t confirm an outage or successful connection.",
  spike: "A burst of packets may come from automated activity or a normal transfer. Check the source and nearby traffic for context.",
  echo: "Repeated pings can be used to find active devices, but are also common during network checks. Confirm the source is expected.",
  ssh: "Repeated failed SSH logins may be password guessing against remote access. Check the source and authentication logs; this alert doesn’t mean anyone got in.",
};

export function sessionNumber(value: string | null) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function useSummary(id: number | null, span: Span, live: boolean) {
  const [result, setResult] = useState<{ id: number; span: Span; summary: Summary | null; error: string } | null>(null);
  useEffect(() => {
    if (id === null) return;
    const controller = new AbortController();
    let timer = 0;
    async function refresh(sessionId: number) {
      try {
        const summary = await api<Summary>(`/sessions/${sessionId}?span=${span}`, "GET", undefined, controller.signal);
        if (!controller.signal.aborted) setResult({ id: sessionId, span, summary, error: "" });
      } catch (error) {
        if (!controller.signal.aborted) setResult(previous => previous?.id === sessionId
          ? { ...previous, error: (error as Error).message }
          : { id: sessionId, span, summary: null, error: (error as Error).message });
      } finally {
        if (live && !controller.signal.aborted) timer = window.setTimeout(() => void refresh(sessionId), 1000);
      }
    }
    void refresh(id);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [id, span, live]);
  // Keep the last range on screen while the next one loads, so the chart can zoom between them.
  return result?.id === id ? result : { summary: null, error: "", span };
}

export type AlertQuery = { session: number | null; severity: AlertSeverity | "all"; text: string; sort: AlertSort; ascending: boolean; limit: number };

/* Searches every stored alert. `version` changes when new alerts arrive or sessions are removed. */
export function useAlertSearch({ session, severity, text, sort, ascending, limit }: AlertQuery, version: string, enabled: boolean) {
  const [result, setResult] = useState<{ session: number | null; page: AlertPage | null; error: string }>({ session, page: null, error: "" });
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ sort, order: ascending ? "asc" : "desc", limit: String(limit) });
    if (session !== null) params.set("session", String(session));
    if (severity !== "all") params.set("severity", severity);
    if (text.trim()) params.set("q", text.trim());
    const timer = window.setTimeout(async () => {
      try {
        const page = await api<AlertPage>(`/alerts/search?${params}`, "GET", undefined, controller.signal);
        if (!controller.signal.aborted) setResult({ session, page, error: "" });
      } catch (error) {
        if (!controller.signal.aborted) setResult(previous => ({ session, page: previous.session === session ? previous.page : null, error: (error as Error).message }));
      }
    }, 80);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [session, severity, text, sort, ascending, limit, version, enabled]);
  return result.session === session ? result : { session, page: null, error: "" };
}
