import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NumberField } from "@base-ui/react/number-field";
import { ArrowRight, Bell, Database, Gauge, Info, Minus, Monitor, Moon, Plus, Radar, SlidersHorizontal, Sun, ShieldCheck, Trash2, TriangleAlert, X } from "lucide-react";
import { version } from "../../package.json";
import { legalPages } from "../legal";
import { when, type Trusted } from "../lib/api";
import { useListMotion } from "../lib/motion";
import { ruleUnits, rules, scoringRules, settingsTabs, type Config, type DemoPace, type EngineSettings, type Preferences, type Rule, type ScoreSetting } from "../preferences";
import { Confirm, PageHead, Segmented, TabPanel, Tabs } from "../components/ui";

const tabIcons = { general: SlidersHorizontal, detection: Radar, scoring: Gauge, storage: Database, about: Info };
const tabs = settingsTabs.map(([key, label]) => {
  const Icon = tabIcons[key];
  return [key, <><Icon size={15} aria-hidden="true" />{label}</>] as const;
});

const demoPaceDescriptions: Record<DemoPace, string> = {
  observational: "Simulated activity about every 12–18 seconds.",
  presentation: "Simulated activity about every 5–7 seconds.",
  fast: "Simulated activity about every 2–3 seconds.",
};
const presets = [
  ["Sensitive", { ports: 6, syn: 15, spike: 50 }],
  ["Balanced", { ports: 12, syn: 30, spike: 100 }],
  ["Conservative", { ports: 24, syn: 60, spike: 200 }],
] as const;

type NumericSetting = Rule | ScoreSetting | "retention";
const max: Record<NumericSetting, number> = { ports: 50, syn: 100, spike: 250, retention: 365, scorePorts: 100, scoreSyn: 100, scoreSpike: 100, scoreEcho: 100, scoreSsh: 100 };
const minimum = (key: NumericSetting) => key.startsWith("score") ? 0 : key === "retention" ? 1 : 2;

function Group({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return <section className="set-group">
    <header><h2>{title}</h2>{description && <p>{description}</p>}</header>
    <div className="set-rows">{children}</div>
  </section>;
}

function Row({ label, description, children }: { label: string; description: string; children: ReactNode }) {
  return <div className="set-row">
    <div className="set-copy"><strong>{label}</strong><p>{description}</p></div>
    <div className="set-control">{children}</div>
  </div>;
}

function AboutBeacon() {
  return <Group title="About Beacon">
    <div className="about-summary">
      <div className="about-heading">
        <h3>Local network monitoring</h3>
        <span className="about-version num">Version {version}</span>
      </div>
      <p>Beacon monitors traffic on your computer and flags unusual activity. Use Live capture on macOS or Ubuntu, or start a Demo session to explore simulated traffic and alerts.</p>
      <p>Session summaries and alerts are stored on this computer.</p>
    </div>
    <nav className="about-links" aria-label="Beacon policies">
      {legalPages.map(({ path, title }) => <Link className="btn btn-outline btn-sm" key={path} to={path}>
        {title}<ArrowRight size={14} aria-hidden="true" />
      </Link>)}
    </nav>
  </Group>;
}

function TrustedAddresses({ trusted, online, setTrust }: {
  trusted: Trusted[]; online: boolean | null; setTrust: (address: string, trust: boolean) => Promise<void>;
}) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const list = useRef<HTMLUListElement>(null);
  useListMotion(list);

  async function change(value: string, trust: boolean) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await setTrust(value, trust);
      if (trust) setAddress("");
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <Group title="Trusted addresses" description="These sources never raise alerts. Their traffic is still recorded.">
    <form className="set-row" onSubmit={(event: FormEvent) => { event.preventDefault(); if (address.trim()) void change(address.trim(), true); }}>
      <div className="set-copy"><strong>Trust an address</strong><p>An IPv4 or IPv6 address you recognize, such as a backup server.</p></div>
      <div className="set-control trust-form">
        <input className="text-input mono" value={address} onChange={event => { setAddress(event.target.value); setError(""); }} disabled={online !== true}
          aria-label="IP address to trust" aria-invalid={error !== ""} aria-describedby={error ? "trust-error" : undefined}
          placeholder="192.168.1.20" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={64} />
        <button type="submit" className="btn btn-outline btn-sm" disabled={online !== true || busy || !address.trim()}>
          <ShieldCheck size={14} aria-hidden="true" />Trust</button>
      </div>
    </form>
    {error && <p id="trust-error" className="inline-error set-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{error}</p>}
    {trusted.length ? <ul className="trust-list" ref={list}>{trusted.map(row => <li key={row.address} data-key={row.address}>
      <code>{row.address}</code><span className="muted small">Added {when(row.added)}</span>
      <button type="button" className="icon-btn icon-btn-sm" disabled={online !== true || busy} aria-label={`Stop trusting ${row.address}`}
        title="Stop trusting" onClick={() => void change(row.address, false)}><X size={14} aria-hidden="true" /></button>
    </li>)}</ul> : <p className="muted set-offline trust-empty">No trusted addresses. You can also add one from any alert.</p>}
  </Group>;
}

export function SettingsPage({ config, preferences, online, monitoring, trusted, setTrust, save, clearDatabase }: {
  trusted: Trusted[]; setTrust: (address: string, trust: boolean) => Promise<void>;
  config: Config | null; preferences: Preferences; online: boolean | null; monitoring: boolean;
  save: (engine: Partial<EngineSettings>, browser: Partial<Preferences>) => Promise<void>;
  clearDatabase: () => Promise<number>;
}) {
  const [query, setQuery] = useSearchParams();
  const tab = settingsTabs.find(([key]) => key === query.get("tab"))?.[0] ?? "general";
  const [engineEdits, setEngineEdits] = useState<Partial<EngineSettings>>({});
  const [browserEdits, setBrowserEdits] = useState<Partial<Preferences>>({});
  const [feedback, setFeedback] = useState("");
  const [confirmRetention, setConfirmRetention] = useState(false);
  const [pendingRetention, setPendingRetention] = useState<number | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState("");
  const [clearMessage, setClearMessage] = useState("");
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const saveSequence = useRef(0);
  const latestEdit = useRef(new Map<string, number>());
  const engine: EngineSettings | null = config ? { ...config, ...engineEdits } : null;
  const browser = { ...preferences, ...browserEdits };
  const preset = engine ? presets.find(([, values]) => rules.every(([key]) => values[key] === engine[key]))?.[0] : undefined;
  const invalid = (key: NumericSetting) => !engine || !Number.isInteger(engine[key]) || engine[key] < minimum(key) || engine[key] > max[key];

  useEffect(() => {
    if (!config) return;
    setEngineEdits(current => Object.fromEntries(Object.entries(current).filter(([key, value]) => !Object.is(config[key as keyof EngineSettings], value))));
  }, [config]);
  useEffect(() => {
    setBrowserEdits(current => Object.fromEntries(Object.entries(current).filter(([key, value]) => !Object.is(preferences[key as keyof Preferences], value))));
  }, [preferences]);

  function queueSave(enginePatch: Partial<EngineSettings>, browserPatch: Partial<Preferences>) {
    if (!Object.keys(enginePatch).length && !Object.keys(browserPatch).length) return;
    const sequence = ++saveSequence.current;
    for (const key of Object.keys(enginePatch)) latestEdit.current.set(`engine:${key}`, sequence);
    for (const key of Object.keys(browserPatch)) latestEdit.current.set(`browser:${key}`, sequence);
    setFeedback("");
    const task = saveQueue.current.catch(() => {}).then(async () => {
      try {
        await save(enginePatch, browserPatch);
      } catch (error) {
        setEngineEdits(current => {
          const next = { ...current };
          for (const [key, value] of Object.entries(enginePatch)) {
            if (latestEdit.current.get(`engine:${key}`) === sequence && Object.is(next[key as keyof EngineSettings], value)) delete next[key as keyof EngineSettings];
          }
          return next;
        });
        setBrowserEdits(current => {
          const next = { ...current };
          for (const [key, value] of Object.entries(browserPatch)) {
            if (latestEdit.current.get(`browser:${key}`) === sequence && Object.is(next[key as keyof Preferences], value)) delete next[key as keyof Preferences];
          }
          return next;
        });
        setFeedback((error as Error).message);
      }
    });
    saveQueue.current = task;
  }

  const changeBrowser = <T extends keyof Preferences>(key: T, value: Preferences[T]) => {
    setBrowserEdits(current => ({ ...current, [key]: value }));
    queueSave({}, { [key]: value });
  };
  const previewEngine = (edits: Partial<EngineSettings>) => {
    setFeedback("");
    setEngineEdits(current => ({ ...current, ...edits }));
  };
  const changeEngine = (edits: Partial<EngineSettings>) => {
    if (!engine || online !== true) return;
    const next = { ...engine, ...edits };
    for (const key of Object.keys(edits) as NumericSetting[]) {
      if (Object.hasOwn(max, key) && (!Number.isInteger(next[key]) || next[key] < minimum(key) || next[key] > max[key])) return;
    }
    setEngineEdits(current => ({ ...current, ...edits }));
    if (edits.retention !== undefined && config && edits.retention < config.retention) {
      setPendingRetention(edits.retention);
      setConfirmRetention(true);
      return;
    }
    queueSave(edits, {});
  };

  function cancelRetention() {
    if (pendingRetention !== null) {
      setEngineEdits(current => {
        const next = { ...current };
        if (Object.is(next.retention, pendingRetention)) delete next.retention;
        return next;
      });
    }
    setPendingRetention(null);
    setConfirmRetention(false);
  }

  async function clearRecordedData() {
    if (clearing || !online || monitoring) return;
    setClearing(true); setClearError("");
    try {
      const deleted = await clearDatabase();
      setConfirmClear(false);
      setClearMessage(deleted === 0 ? "There was no recorded data to clear." : `Cleared ${deleted} ${deleted === 1 ? "session" : "sessions"} with their traffic and alerts.`);
    } catch (error) { setClearError((error as Error).message); }
    finally { setClearing(false); }
  }

  function numeric(key: NumericSetting, name: string, unit: string) {
    if (!engine) return null;
    const bad = Object.hasOwn(engineEdits, key) && invalid(key);
    return <div className="numfield-wrap">
      <NumberField.Root className="numfield" data-invalid={bad || undefined} value={Number.isNaN(engine[key]) ? null : engine[key]}
        min={minimum(key)} max={max[key]} step={1} disabled={online !== true}
        onValueChange={value => previewEngine({ [key]: value ?? Number.NaN })}
        onValueCommitted={value => changeEngine({ [key]: value ?? Number.NaN })}>
        <NumberField.Group className="numfield-group">
          <NumberField.Decrement className="numfield-step" aria-label={`Decrease ${name}`}><Minus size={13} aria-hidden="true" /></NumberField.Decrement>
          <NumberField.Input className="numfield-input num" aria-label={name} aria-invalid={bad} />
          <NumberField.Increment className="numfield-step" aria-label={`Increase ${name}`}><Plus size={13} aria-hidden="true" /></NumberField.Increment>
        </NumberField.Group>
      </NumberField.Root>
      <span className="numfield-unit">{unit}</span>
      {bad && <small className="field-error">Use a whole number from {minimum(key)} to {max[key]}.</small>}
    </div>;
  }

  const offlineNote = (what: string) => <p className="muted set-offline">{online === null ? "Loading settings…" : `Connect to the local backend to edit ${what}.`}</p>;

  return <div className="page page-settings">
    <PageHead title="Settings" description="How Beacon captures, detects, scores and keeps your traffic." />
      <div className="set-fields">
        <Tabs className="set-tabs" label="Settings sections" value={tab} items={tabs}
          onChange={next => setQuery(next === "general" ? {} : { tab: next }, { replace: true })}>
          <TabPanel value="general" className="set-panel">
            <Group title="Appearance">
              <Row label="Theme" description="Follow your system or pick one.">
                <Segmented label="Theme" value={browser.theme} onChange={value => changeBrowser("theme", value)}
                  items={[["system", <><Monitor size={14} aria-hidden="true" />System</>], ["light", <><Sun size={14} aria-hidden="true" />Light</>], ["dark", <><Moon size={14} aria-hidden="true" />Dark</>]]} />
              </Row>
            </Group>
            <Group title="Sessions">
              <Row label="Default capture source" description="Preselected on Overview. You can still switch before starting.">
                <Segmented label="Default capture source" value={browser.capture} onChange={value => changeBrowser("capture", value)}
                  items={[["demo", "Demo"], ["live", "Live capture"]]} />
              </Row>
              <Row label="Default chart range" description="Where the traffic chart starts.">
                <Segmented label="Default chart range" value={browser.range} onChange={value => changeBrowser("range", value)}
                  items={[["all", "Whole session"], ["minute", "Last minute"]]} />
              </Row>
              {engine && <Row label="Demo pace" description={demoPaceDescriptions[engine.demoPace]}>
                <Segmented label="Demo pace" value={engine.demoPace} disabled={online !== true} onChange={value => changeEngine({ demoPace: value })}
                  items={[["observational", "Relaxed"], ["presentation", "Presentation"], ["fast", "Fast"]]} />
              </Row>}
            </Group>
            <Group title="Notifications">
              <Row label="Alert popups" description="What appears on screen. Every detection is still listed in Alerts.">
                <Segmented label="Alert popups" value={browser.popups} onChange={value => changeBrowser("popups", value)}
                  items={[["all", <><Bell size={14} aria-hidden="true" />All</>], ["high", "High only"], ["off", "Off"]]} />
              </Row>
            </Group>
          </TabPanel>
          <TabPanel value="detection" className="set-panel">
            <Group title="Thresholds" description="What triggers an alert within a rolling 10-second window.">
              {engine ? <>
                <Row label="Sensitivity" description={preset ? "Pick a preset or tune each rule below." : "Custom values in use. A preset replaces all three."}>
                  <Segmented label="Sensitivity preset" value={preset ?? ""} disabled={online !== true} onChange={name => { const p = presets.find(([n]) => n === name); if (p) changeEngine(p[1]); }}
                    items={presets.map(([name]) => [name, name] as const)} />
                </Row>
                {rules.map(([key, name, description]) => <Row key={key} label={name} description={description}>{numeric(key, name, ruleUnits[key])}</Row>)}
              </> : offlineNote("detection rules")}
            </Group>
            <TrustedAddresses trusted={trusted} online={online} setTrust={setTrust} />
          </TabPanel>
          <TabPanel value="scoring" className="set-panel">
            <Group title="Base risk scores" description="A starting score from 0 to 100 for each rule. Applies to new alerts.">
              {engine ? scoringRules.map(([key, name]) => <Row key={key} label={name} description="Score before threshold and correlation adjustments.">
                {numeric(key, `${name} base risk score`, "pts")}</Row>) : offlineNote("risk scores")}
            </Group>
          </TabPanel>
          <TabPanel value="storage" className="set-panel">
            <Group title="Recordings" description="Everything stays in a local database on this computer.">
              {engine ? <Row label="Keep sessions for" description="Finished sessions older than this are removed.">
                <div className="retention">
                  {numeric("retention", "Session retention", "days")}
                  <Segmented size="sm" label="Retention presets" value={[7, 30, 90].includes(engine.retention) ? String(engine.retention) : ""} disabled={online !== true}
                    onChange={days => changeEngine({ retention: Number(days) })} items={[["7", "7d"], ["30", "30d"], ["90", "90d"]]} />
                </div>
              </Row> : offlineNote("retention")}
              <Row label="Recorded data" description={monitoring ? "Stop monitoring to clear recorded data." : online === false ? "Reconnect the local backend to clear recorded data." : "Delete every saved session, its traffic and alerts."}>
                <button type="button" className="btn btn-outline-danger btn-sm" disabled={online !== true || monitoring || clearing}
                  onClick={() => { setClearMessage(""); setClearError(""); setConfirmClear(true); }}>
                  <Trash2 size={14} aria-hidden="true" />Clear database
                </button>
              </Row>
              {clearMessage && <p className="muted set-offline" role="status">{clearMessage}</p>}
            </Group>
          </TabPanel>
          <TabPanel value="about" className="set-panel">
            <AboutBeacon />
          </TabPanel>
        </Tabs>
      </div>
      {feedback && <p className="inline-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{feedback}</p>}
    <Confirm open={confirmRetention} onOpenChange={open => { if (!open) cancelRetention(); }} title="Shorten session retention?" action="Save and apply"
      onConfirm={() => {
        const retention = pendingRetention;
        setConfirmRetention(false);
        setPendingRetention(null);
        if (retention !== null) queueSave({ retention }, {});
      }}>
      <p>Keeping sessions for {pendingRetention ?? engine?.retention} days removes finished sessions older than that, with their traffic and alerts.</p>
    </Confirm>
    <Confirm open={confirmClear} onOpenChange={setConfirmClear} title="Clear the database?" action={clearing ? "Clearing…" : "Clear database"}
      danger busy={clearing} onConfirm={() => void clearRecordedData()}>
      <p>This permanently deletes every saved session, its traffic and alerts. You can’t undo it.</p>
      {clearError && <p className="inline-error" role="alert">{clearError}</p>}
    </Confirm>
  </div>;
}
