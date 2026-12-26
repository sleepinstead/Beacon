import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { domMax, LazyMotion, MotionConfig } from "motion/react";
import { ToastViewport, useToasts } from "./toasts";
import { legalPages } from "./legal";
import { loadPreferences, showAlertPopup, writePreferences, type Config, type EngineSettings, type Preferences } from "./preferences";
import { alertIcon } from "./lib/alertIcons";
import { api, modeLabel, sessionNumber, type Alert, type Saved, type Status, type Trusted } from "./lib/api";
import { Shell } from "./components/Shell";
import { AlertDrawer } from "./components/AlertDrawer";
import { PageHead, TipProvider } from "./components/ui";
import { OverviewPage } from "./pages/Overview";
import { AlertsPage } from "./pages/Alerts";
import { HistoryPage } from "./pages/History";
import { SettingsPage } from "./pages/Settings";

const initial: Status = { id: null, mode: null, connected: false, error: null, sshLog: null };

export function App() {
  const [status, setStatus] = useState(initial);
  const [sessions, setSessions] = useState<Saved[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [trusted, setTrusted] = useState<Trusted[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [historyChanges, setHistoryChanges] = useState(0);
  const [config, setConfig] = useState<Config | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [soundBusy, setSoundBusy] = useState(false);
  const { notices, notify, dismiss, filterAlertNotices, dismissSession } = useToasts();
  const [detail, setDetail] = useState<Alert | null>(null);
  const [preferences, setPreferences] = useState(loadPreferences);
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const prefsRef = useRef(preferences);
  const dark = preferences.theme === "dark" || (preferences.theme === "system" && systemDark);
  const cursor = useRef<number | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const configRef = useRef<Config | null>(null);
  const settingsVersion = useRef(0);
  const historyVersion = useRef(0);
  const trustVersion = useRef(0);
  const statusVersion = useRef(0);
  const nextCollectionsPoll = useRef(0);
  const soundOverride = useRef<boolean | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const main = useRef<HTMLElement>(null);
  // A report replaces the History page while keeping its pathname.
  const pagePath = location.pathname === "/history" ? location.pathname + location.search : location.pathname;
  const lastPath = useRef(pagePath);

  function unlock() {
    try {
      audio.current ??= new AudioContext();
      if (audio.current.state === "suspended") void audio.current.resume().catch(() => {});
    } catch { /* Audio may be blocked by the browser. */ }
  }

  function chime() {
    const context = audio.current;
    if (!context || context.state !== "running") return;
    const start = context.currentTime;
    const playNote = (frequency: number, offset: number) => {
      const tone = context.createOscillator();
      const gain = context.createGain();
      const noteStart = start + offset;
      const length = 0.24;
      tone.type = "sine";
      tone.frequency.value = frequency;
      gain.gain.setValueAtTime(0.001, noteStart);
      gain.gain.exponentialRampToValueAtTime(0.035, noteStart + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, noteStart + length);
      tone.connect(gain);
      gain.connect(context.destination);
      tone.onended = () => { tone.disconnect(); gain.disconnect(); };
      tone.start(noteStart);
      tone.stop(noteStart + length + 0.01);
    };
    playNote(659.25, 0);
    playNote(880, 0.11);
  }

  // Browsers only allow sound after a gesture. Without this, reloading during a session muted alerts.
  useEffect(() => {
    const events = ["pointerdown", "keydown"] as const;
    const first = () => { unlock(); events.forEach(name => window.removeEventListener(name, first)); };
    events.forEach(name => window.addEventListener(name, first));
    return () => events.forEach(name => window.removeEventListener(name, first));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const get = <T,>(path: string) => api<T>(path, "GET", undefined, controller.signal);
    let timer = 0;
    async function poll() {
      const versionAtStart = settingsVersion.current;
      const historyAtStart = historyVersion.current;
      const statusAtStart = statusVersion.current;
      const trustAtStart = trustVersion.current;
      const refreshCollections = performance.now() >= nextCollectionsPoll.current;
      try {
        const [s, latest, saved, options, trust] = await Promise.all([
          get<Status>("/status"),
          get<Alert[]>(cursor.current === null ? "/alerts" : "/alerts?after=" + cursor.current),
          refreshCollections ? get<Saved[]>("/sessions") : null,
          refreshCollections ? get<Config>("/settings") : null,
          refreshCollections ? get<Trusted[]>("/trusted") : null,
        ]);
        if (controller.signal.aborted || historyAtStart !== historyVersion.current) return;
        if (saved && statusAtStart === statusVersion.current && saved.length < 500) {
          const ids = new Set(saved.map(item => item.id));
          setAlerts(current => current.some(a => !ids.has(a.session_id)) ? current.filter(a => ids.has(a.session_id)) : current);
        }
        const first = cursor.current === null;
        if (first) setAlerts(latest);
        else if (latest.length) {
          setAlerts(current => [...latest.slice().reverse(), ...current].slice(0, 200));
          const visible = latest.filter(alert => showAlertPopup(prefsRef.current.popups, alert.severity));
          notify(visible.map(alert => ({
            type: alert.severity,
            session: alert.session_id,
            icon: alertIcon(alert.rule),
            score: alert.score,
            title: alert.title,
            description: `${alert.source} on a ${modeLabel(alert.mode).toLowerCase()} session`,
            action: { label: "View alert", run: () => setDetail(alert) },
          })));
          const savedSound = options && versionAtStart === settingsVersion.current ? options.sound : configRef.current?.sound;
          if (soundOverride.current ?? savedSound) chime();
        }
        if (!first && latest.length) nextCollectionsPoll.current = 0;
        if (first || latest.length) cursor.current = Math.max(cursor.current ?? 0, ...latest.map(a => a.id));
        if (statusAtStart === statusVersion.current) {
          setStatus(current => current.id === s.id && current.mode === s.mode && current.connected === s.connected &&
            current.error === s.error && current.sshLog === s.sshLog ? current : s);
          if (saved) {
            setSessions(saved);
            setLoaded(true);
            nextCollectionsPoll.current = performance.now() + (!first && latest.length ? 0 : 5000);
          }
        }
        setOnline(true);
        if (trust && trustAtStart === trustVersion.current) setTrusted(trust);
        if (options && versionAtStart === settingsVersion.current && JSON.stringify(configRef.current) !== JSON.stringify(options)) {
          configRef.current = options; setConfig(options);
        }
      } catch {
        if (!controller.signal.aborted && historyAtStart === historyVersion.current) {
          setOnline(false);
          nextCollectionsPoll.current = 0;
        }
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(poll, 1000);
      }
    }
    void poll();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [notify]);

  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const theme = dark ? "dark" : "light";
    // Reports print on white paper, so use the light colours whatever the screen shows.
    const beforePrint = () => { root.dataset.theme = "light"; };
    const afterPrint = () => { root.dataset.theme = theme; };
    window.addEventListener("beforeprint", beforePrint);
    window.addEventListener("afterprint", afterPrint);
    let timer = 0;
    if (root.dataset.theme !== theme) {
      root.classList.add("theme-ease");
      root.dataset.theme = theme;
      timer = window.setTimeout(() => root.classList.remove("theme-ease"), 320);
    }
    return () => {
      window.clearTimeout(timer);
      root.classList.remove("theme-ease");
      window.removeEventListener("beforeprint", beforePrint);
      window.removeEventListener("afterprint", afterPrint);
    };
  }, [dark]);
  useEffect(() => {
    if (location.pathname === "/history" || location.pathname === "/settings") nextCollectionsPoll.current = 0;
  }, [location.pathname]);
  useLayoutEffect(() => {
    const target = location.hash ? document.getElementById(location.hash.slice(1)) : null;
    if (target) { target.scrollIntoView(); target.focus({ preventScroll: true }); return; }
    if (lastPath.current === pagePath) return;
    lastPath.current = pagePath;
    main.current?.scrollTo(0, 0);
    main.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
  }, [location, pagePath]);

  function updatePreferences(changes: Partial<Preferences>) {
    const next = { ...prefsRef.current, ...changes };
    const persisted = writePreferences(next);
    prefsRef.current = next;
    setPreferences(next);
    if (changes.popups) filterAlertNotices(changes.popups);
    return persisted;
  }

  async function act(path: string, body?: object) {
    unlock(); setBusy(true);
    const stopping = path === "/stop" ? status.id : null;
    try {
      const updated = await api<Status>(path, "POST", body);
      statusVersion.current++;
      nextCollectionsPoll.current = 0;
      setStatus(updated);
      if (stopping !== null) notify([{
        type: "success", title: `Session #${stopping} saved`,
        session: stopping, action: { label: "Open report", run: () => navigate(`/history?report=${stopping}`) },
      }]);
    } catch (error) {
      notify([{ type: "error", title: path === "/start" ? "Couldn’t start monitoring" : "Couldn’t stop monitoring", description: (error as Error).message }]);
    } finally { setBusy(false); }
  }

  async function saveSettings(engine: Partial<EngineSettings>, browser: Partial<Preferences>) {
    if (Object.keys(engine).length) {
      const updated = await api<Config>("/settings", "PUT", engine);
      settingsVersion.current++;
      configRef.current = updated;
      setConfig(updated);
    }
    if (Object.keys(browser).length) updatePreferences(browser);
  }

  async function clearDatabase() {
    const { deletedSessions } = await api<{ deletedSessions: number }>("/sessions", "DELETE");
    historyVersion.current++;
    nextCollectionsPoll.current = 0;
    setSessions([]);
    setAlerts([]);
    setHistoryChanges(count => count + 1);
    dismissSession(null);
    setDetail(null);
    return deletedSessions;
  }

  async function deleteSession(id: number) {
    await api(`/sessions/${id}`, "DELETE");
    historyVersion.current++;
    nextCollectionsPoll.current = 0;
    setSessions(current => current.filter(session => session.id !== id));
    setAlerts(current => current.filter(alert => alert.session_id !== id));
    setHistoryChanges(count => count + 1);
    dismissSession(id);
    setDetail(current => current?.session_id === id ? null : current);
  }

  async function setTrust(address: string, trust: boolean) {
    const updated = await api<Trusted[]>("/trusted", trust ? "POST" : "DELETE", { address });
    trustVersion.current++;
    setTrusted(updated);
  }

  async function toggleSound() {
    if (!configRef.current || soundOverride.current !== null) return;
    const sound = !configRef.current.sound;
    if (sound) unlock();
    soundOverride.current = sound;
    setSoundBusy(true);
    try {
      const updated = await api<Config>("/settings/sound", "PATCH", { sound });
      settingsVersion.current++;
      configRef.current = updated;
      setConfig(updated);
    } catch (error) {
      notify([{ type: "error", title: "Couldn’t update alert sound", description: (error as Error).message }]);
    } finally {
      soundOverride.current = null;
      setSoundBusy(false);
    }
  }

  const muted = (soundOverride.current ?? config?.sound) === false;
  const recording = status.id !== null && status.connected && !status.error;

  // Alert searches run again when this changes.
  const alertsVersion = `${alerts[0]?.id ?? 0}.${historyChanges}.${online}`;

  return <LazyMotion features={domMax} strict><MotionConfig reducedMotion="user"><TipProvider delay={350}>
    <a className="skip-link" href="#main">Skip to content</a>
    <Shell main={main} status={status} recording={recording} online={online} alertCount={loaded ? sessions.reduce((sum, session) => sum + session.alerts, 0) : null}
      muted={muted} soundDisabled={soundBusy || !config || online !== true} toggleSound={() => void toggleSound()}>
      <Routes>
        <Route path="/monitor" element={<OverviewPage status={status} recording={recording} act={act} busy={busy || online !== true}
          defaults={preferences} openAlert={setDetail} />} />
        <Route path="/alerts" element={<AlertsPage version={alertsVersion} config={config} open={setDetail} trusted={trusted} />} />
        <Route path="/history" element={<HistoryPage sessions={sessions} loaded={loaded} online={online}
          activeId={status.id} open={setDetail} deleteSession={deleteSession} />} />
        <Route path="/settings" element={<SettingsPage config={config} preferences={preferences} online={online}
          monitoring={status.id !== null || busy} trusted={trusted} setTrust={setTrust} save={saveSettings} clearDatabase={clearDatabase} />} />
        {legalPages.map(({ path, title, description, sections }) =>
          <Route path={path} key={path} element={<div key={path} className="page page-narrow">
            <PageHead title={title} description={description} />
            <article className="prose">
              {sections.map(([heading, copy]) => <section key={heading}><h2>{heading}</h2><p>{copy}</p></section>)}
            </article>
          </div>} />)}
        <Route path="/analysis" element={<Navigate to={`/monitor${location.search}`} replace />} />
        <Route path="/detection" element={<Navigate to="/alerts?view=rules" replace />} />
        <Route path="/report" element={<Navigate to={`/history?report=${sessionNumber(new URLSearchParams(location.search).get("session")) ?? "latest"}`} replace />} />
        <Route path="*" element={<Navigate to="/monitor" replace />} />
      </Routes>
    </Shell>
    <ToastViewport notices={notices} dismiss={dismiss} />
    <AlertDrawer alert={detail} close={() => setDetail(null)} trusted={trusted} setTrust={setTrust} online={online === true} />
  </TipProvider></MotionConfig></LazyMotion>;
}
