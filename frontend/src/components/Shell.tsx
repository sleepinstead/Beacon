import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { NavLink, useLocation, useSearchParams } from "react-router-dom";
import { Bell, ChevronRight, History, LayoutGrid, Settings2, Volume2, VolumeX, WifiOff } from "lucide-react";
import { legalPages } from "../legal";
import { sessionNumber, type Status } from "../lib/api";
import { Tip } from "./ui";

const nav = [
  ["/monitor", "Overview", LayoutGrid],
  ["/alerts", "Alerts", Bell],
  ["/history", "History", History],
  ["/settings", "Settings", Settings2],
] as const;

function Crumbs() {
  const { pathname } = useLocation();
  const [query] = useSearchParams();
  const page = nav.find(([path]) => path === pathname)?.[1] ?? legalPages.find(p => p.path === pathname)?.title ?? "Overview";
  const session = sessionNumber(query.get("session"));
  const report = query.get("report");
  const tail = pathname === "/monitor" && session ? `Session #${session}`
    : pathname === "/history" && report ? (report === "latest" ? "Latest report" : `Session #${report}`) : null;
  return <nav className="crumbs" aria-label="Breadcrumb">
    <span className="crumbs-root">Beacon</span>
    <ChevronRight size={13} aria-hidden="true" />
    {tail ? <NavLink to={pathname}>{page}</NavLink> : <span aria-current="page">{page}</span>}
    {tail && <><ChevronRight size={13} aria-hidden="true" /><span aria-current="page">{tail}</span></>}
  </nav>;
}

export function Shell({ main, status, recording, online, alertCount, muted, soundDisabled, toggleSound, children }: {
  main: RefObject<HTMLElement | null>; status: Status; recording: boolean; online: boolean | null;
  alertCount: number; muted: boolean; soundDisabled: boolean; toggleSound: () => void; children: ReactNode;
}) {
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = sidebar.current;
    if (!node) return;
    // Stop wheel and trackpad gestures from reaching the host web view.
    const preventSidebarScroll = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) event.preventDefault();
    };
    node.addEventListener("wheel", preventSidebarScroll, { passive: false });
    return () => node.removeEventListener("wheel", preventSidebarScroll);
  }, []);

  const state = online === false ? "offline" : recording ? "recording" : status.id !== null ? "waiting" : "idle";
  const stateText = { offline: "Server disconnected", recording: status.mode === "live" ? "Capturing live" : "Running demo", waiting: "Waiting for capture", idle: "Not monitoring" }[state];
  return <div className="app">
    <aside className="sidebar" ref={sidebar}>
      <div className="brand">
        <strong>Beacon</strong><span>This computer</span>
      </div>
      <nav className="side-nav" aria-label="Main navigation">
        {nav.map(([path, name, Icon]) => <NavLink key={path} to={path}>
          <Icon size={16} strokeWidth={1.8} aria-hidden="true" /><span>{name}</span>
          {path === "/alerts" && alertCount > 0 && <em className="side-count num">{alertCount >= 200 ? "200+" : alertCount}</em>}
        </NavLink>)}
      </nav>
      <div className="side-foot">
        <div className="side-status" data-state={state} role="status">
          <i aria-hidden="true" />
          <div><strong>{stateText}</strong>
            <span>{status.id !== null ? `Session #${status.id}` : online === false ? "Run npm run dev to reconnect" : "Start a session from Overview"}</span></div>
        </div>
        <nav className="side-legal" aria-label="Legal">
          {legalPages.map(({ path, label }) => <NavLink key={path} to={path}>{label}</NavLink>)}
        </nav>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <Crumbs />
        <div className="topbar-tools">
          {online === false && <span className="topbar-offline"><WifiOff size={14} aria-hidden="true" />Local server disconnected</span>}
          {state === "recording" && <span className="rec-pill"><i aria-hidden="true" />Recording</span>}
          <Tip label={muted ? "Unmute alert sound" : "Mute alert sound"}>
            <button type="button" className="icon-btn" onClick={toggleSound} disabled={soundDisabled}
              aria-label="Mute alert sound" aria-pressed={muted}>
              {muted ? <VolumeX size={16} strokeWidth={1.8} aria-hidden="true" /> : <Volume2 size={16} strokeWidth={1.8} aria-hidden="true" />}
            </button>
          </Tip>
        </div>
      </header>
      <main className="main" id="main" ref={main} tabIndex={-1}>{children}</main>
    </div>
  </div>;
}
