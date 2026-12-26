import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { AnimatePresence, m } from "motion/react";
import { Bell, ChevronRight, History, LayoutGrid, Settings2, Volume2, VolumeX, WifiOff } from "lucide-react";
import { legalPages } from "../legal";
import { sessionNumber, type Status } from "../lib/api";
import { settingsTabs } from "../preferences";
import { Kick, springs, SwapIcon, Thumb } from "../lib/motion";
import { Tip } from "./ui";

const nav = [
  ["/monitor", "Overview", LayoutGrid],
  ["/alerts", "Alerts", Bell],
  ["/history", "History", History],
  ["/settings", "Settings", Settings2],
] as const;

const cleanPath = (path: string) => path.toLowerCase().replace(/\/+$/, "");

/* Sections sit side by side in the sidebar. Sessions, reports and policies sit one level deeper. */
function place(path: string, search: string) {
  const policy = legalPages.some(page => page.path === path);
  const index = policy ? nav.length - 1 : Math.max(0, nav.findIndex(([to]) => to === path));
  const query = new URLSearchParams(search);
  return { key: path + (query.get("report") ?? query.get("session") ?? ""), index, depth: policy || query.has("report") || query.has("session") ? 1 : 0 };
}

function useEntrance() {
  const { pathname, search } = useLocation();
  const current = place(cleanPath(pathname), search);
  const [track, setTrack] = useState({ place: current, enter: "up" });
  if (track.place.key === current.key) return { ...track, section: nav[current.index][0] };
  const from = track.place;
  const enter = current.depth > from.depth ? "push" : current.depth < from.depth ? "pop" : current.index < from.index ? "down" : "up";
  setTrack({ place: current, enter });
  return { place: current, enter, section: nav[current.index][0] };
}

function Crumbs() {
  const { pathname: locationPath } = useLocation();
  const [query] = useSearchParams();
  const pathname = cleanPath(locationPath);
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

  const title = crumbs.slice(1).reverse().map(crumb => crumb.label).join(" · ");
  useEffect(() => { document.title = `${title} · Beacon`; }, [title]);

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
  alertCount: number | null; muted: boolean; soundDisabled: boolean; toggleSound: () => void; children: ReactNode;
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

  const { enter, section } = useEntrance();
  const state = online === false ? "offline" : recording ? "recording" : status.id !== null ? "waiting" : "idle";
  const stateText = { offline: "Server disconnected", recording: status.mode === "live" ? "Capturing live" : "Running demo", waiting: "Waiting for capture", idle: "Not monitoring" }[state];
  return <div className="app">
    <aside className="sidebar" ref={sidebar}>
      <div className="brand">
        <strong>Beacon</strong><span>This computer</span>
      </div>
      <nav className="side-nav" aria-label="Main navigation">
        <Thumb active={section} className="nav-thumb" />
        {nav.map(([path, name, Icon]) => <Link key={path} to={path} data-thumb={path} aria-current={path === section ? "page" : undefined}>
          <Icon size={16} strokeWidth={1.8} aria-hidden="true" /><span>{name}</span>
          {path === "/alerts" && alertCount !== null && alertCount > 0 && <em className="side-count num"><Kick value={alertCount}>{alertCount > 999 ? "999+" : alertCount}</Kick></em>}
        </Link>)}
      </nav>
      <div className="side-foot">
        <div className="side-status" data-state={state} role="status">
          <i aria-hidden="true" />
          <strong>{stateText}</strong>
        </div>
      </div>
    </aside>
    <div className="workspace" data-enter={enter}>
      <header className="topbar">
        <Crumbs />
        <div className="topbar-tools">
          {online === false && <span className="topbar-offline"><WifiOff size={14} aria-hidden="true" />Local server disconnected</span>}
          <AnimatePresence initial={false}>
            {state === "recording" && <m.span key="recording" className="rec-pill" initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8, transition: { duration: 0.14 } }} transition={springs.move}><i aria-hidden="true" />Recording</m.span>}
          </AnimatePresence>
          <Tip label={muted ? "Unmute alert sound" : "Mute alert sound"}>
            <button type="button" className="icon-btn" onClick={toggleSound} disabled={soundDisabled}
              aria-label="Mute alert sound" aria-pressed={muted}>
              <SwapIcon id={muted ? "muted" : "on"}>{muted ? <VolumeX size={16} strokeWidth={1.8} /> : <Volume2 size={16} strokeWidth={1.8} />}</SwapIcon>
            </button>
          </Tip>
        </div>
      </header>
      <main className="main" id="main" ref={main} tabIndex={-1}>{children}</main>
    </div>
  </div>;
}
