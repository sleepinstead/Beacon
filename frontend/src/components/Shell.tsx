import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Link, NavLink, useLocation, useSearchParams } from "react-router-dom";
import { Bell, ChevronRight, History, LayoutGrid, Settings2, Volume2, VolumeX, WifiOff } from "lucide-react";
import { legalPages } from "../legal";
import { sessionNumber, type Status } from "../lib/api";
import { settingsTabs } from "../preferences";
import { Tip } from "./ui";

const nav = [
  ["/monitor", "Overview", LayoutGrid],
  ["/alerts", "Alerts", Bell],
  ["/history", "History", History],
  ["/settings", "Settings", Settings2],
] as const;

function Crumbs() {
  const { pathname: locationPath } = useLocation();
  const [query] = useSearchParams();
  const pathname = locationPath.toLowerCase().replace(/\/+$/, "");
  const crumbs = [{ label: "Beacon", to: "/monitor" }];
  const policy = legalPages.find(page => page.path === pathname);

  if (policy) {
    crumbs.push({ label: "Settings", to: "/settings" }, { label: "About", to: "/settings?tab=about" }, { label: policy.title, to: policy.path });
  } else {
    const page = nav.find(([path]) => path === pathname) ?? nav[0];
    crumbs.push({ label: page[1], to: page[0] });

    const session = sessionNumber(query.get("session"));
    if (pathname === "/monitor" && session !== null) {
      crumbs.push({ label: `Session #${session}`, to: `/monitor?session=${session}` });
    }
    if (pathname === "/history") {
      const report = query.get("report");
      const reportId = sessionNumber(report);
      if (report === "latest" || reportId !== null) {
        crumbs.push({ label: report === "latest" ? "Latest report" : `Session #${reportId}`, to: `/history?report=${report}` });
      }
    }
    if (pathname === "/alerts") {
      const alertsPath = session === null ? "/alerts" : `/alerts?session=${session}`;
      if (session !== null) crumbs.push({ label: `Session #${session}`, to: alertsPath });
      if (query.get("view") === "rules") {
        crumbs.push({ label: "Rules", to: `${alertsPath}${session === null ? "?" : "&"}view=rules` });
      }
    }
    if (pathname === "/settings") {
      const tab = settingsTabs.find(([key]) => key !== "general" && key === query.get("tab"));
      if (tab) crumbs.push({ label: tab[1], to: `/settings?tab=${tab[0]}` });
    }
  }

  return <nav className="crumbs" aria-label="Breadcrumb">
    <ol>
      {crumbs.map(({ label, to }, index) => <li key={label}>
        {index > 0 && <ChevronRight size={13} aria-hidden="true" />}
        {index === crumbs.length - 1 ? <span aria-current="page">{label}</span> : <Link to={to}>{label}</Link>}
      </li>)}
    </ol>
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
