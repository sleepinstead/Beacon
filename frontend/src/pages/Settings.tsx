import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { NumberField } from "@base-ui/react/number-field";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { ArrowRight, Bell, CheckCheck, Database, Gauge, Info, Minus, Monitor, Moon, Plus, Radar, SlidersHorizontal, Sun, Trash2, TriangleAlert } from "lucide-react";
import { version } from "../../package.json";
import { legalPages } from "../legal";
import { ruleUnits, rules, scoringRules, type Config, type DemoPace, type EngineSettings, type Preferences, type Rule, type ScoreSetting } from "../preferences";
import { PageHead, Segmented, TabPanel, Tabs } from "../components/ui";

const tabs = [["general", <><SlidersHorizontal size={15} aria-hidden="true" />General</>], ["detection", <><Radar size={15} aria-hidden="true" />Detection</>],
  ["scoring", <><Gauge size={15} aria-hidden="true" />Risk scoring</>], ["storage", <><Database size={15} aria-hidden="true" />Storage</>],
  ["about", <><Info size={15} aria-hidden="true" />About</>]] as const;
type Tab = typeof tabs[number][0];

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

function getChanges<T extends object>(draft: Partial<T>, original: T | null): Partial<T> {
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) => !Object.is(original?.[key as keyof T], value))) as Partial<T>;
}

function Confirm({ open, onOpenChange, title, children, action, danger, onConfirm, busy }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; children: ReactNode; action: string;
  danger?: boolean; onConfirm: () => void; busy?: boolean;
}) {
  return <AlertDialog.Root open={open} onOpenChange={next => { if (!busy) onOpenChange(next); }}>
    <AlertDialog.Portal>
      <AlertDialog.Backdrop className="modal-backdrop" />
      <AlertDialog.Popup className="modal">
        <div className="modal-body">
          <AlertDialog.Title className="modal-title">{title}</AlertDialog.Title>
          <AlertDialog.Description render={<div />} className="modal-copy">{children}</AlertDialog.Description>
        </div>
        <footer className="modal-foot">
          <AlertDialog.Close className="btn btn-outline" disabled={busy}>Cancel</AlertDialog.Close>
          <button type="button" className={danger ? "btn btn-danger" : "btn btn-primary"} disabled={busy} onClick={onConfirm}>
            {danger && <Trash2 size={15} aria-hidden="true" />}{action}
          </button>
        </footer>
      </AlertDialog.Popup>
    </AlertDialog.Portal>
  </AlertDialog.Root>;
}

export function SettingsPage({ config, preferences, online, monitoring, save, clearDatabase }: {
  config: Config | null; preferences: Preferences; online: boolean | null; monitoring: boolean;
  save: (engine: Partial<EngineSettings>, browser: Partial<Preferences>) => Promise<void>;
  clearDatabase: () => Promise<number>;
}) {
  const [query, setQuery] = useSearchParams();
  const tab: Tab = tabs.some(([key]) => key === query.get("tab")) ? query.get("tab") as Tab : "general";
  const [engineEdits, setEngineEdits] = useState<Partial<EngineSettings>>({});
  const [browserEdits, setBrowserEdits] = useState<Partial<Preferences>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [confirmRetention, setConfirmRetention] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState("");
  const [clearMessage, setClearMessage] = useState("");
  const engine: EngineSettings | null = config ? { ...config, ...engineEdits } : null;
  const browser = { ...preferences, ...browserEdits };
  const engineChanges = getChanges(engineEdits, config);
  const browserChanges = getChanges(browserEdits, preferences);
  const engineDirty = Object.keys(engineChanges).length > 0;
  const dirty = engineDirty || Object.keys(browserChanges).length > 0;
  const shorten = Boolean(config && engine && engine.retention < config.retention);
  const preset = engine ? presets.find(([, values]) => rules.every(([key]) => values[key] === engine[key]))?.[0] : undefined;
  const invalid = (key: NumericSetting) => !engine || !Number.isInteger(engine[key]) || engine[key] < minimum(key) || engine[key] > max[key];
  const invalidCount = engineDirty && (Object.keys(max) as NumericSetting[]).some(invalid);
  const cannotSave = invalidCount || (engineDirty && !online);

  const changeBrowser = <T extends keyof Preferences>(key: T, value: Preferences[T]) => { setFeedback(""); setBrowserEdits(c => ({ ...c, [key]: value })); };
  const changeEngine = (edits: Partial<EngineSettings>) => { setFeedback(""); setEngineEdits(c => ({ ...c, ...edits })); };
  const discard = () => { setEngineEdits({}); setBrowserEdits({}); setFeedback(""); };

  async function apply() {
    if (saving || !dirty || cannotSave) return;
    setSaving(true); setFeedback("");
    try { await save(engineChanges, browserChanges); discard(); }
    catch (error) { setFeedback((error as Error).message); }
    finally { setSaving(false); }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (shorten && dirty && !invalidCount && !saving) { setConfirmRetention(true); return; }
    void apply();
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
        min={minimum(key)} max={max[key]} step={1} onValueChange={value => changeEngine({ [key]: value ?? Number.NaN })}>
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
    <PageHead title="Settings" description="How Beacon captures, detects, scores and keeps your traffic.">
      {(tab !== "about" || dirty || saving) && <span className="saved-pill" data-dirty={dirty} role="status">
        {dirty ? <i aria-hidden="true" /> : <CheckCheck size={15} aria-hidden="true" />}{saving ? "Saving…" : dirty ? "Unsaved changes" : "All changes saved"}
      </span>}
    </PageHead>
    <form noValidate onSubmit={submit}>
      <fieldset className="set-fields" disabled={saving}>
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
                <Segmented label="Demo pace" value={engine.demoPace} onChange={value => changeEngine({ demoPace: value })}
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
                  <Segmented label="Sensitivity preset" value={preset ?? ""} onChange={name => { const p = presets.find(([n]) => n === name); if (p) changeEngine(p[1]); }}
                    items={presets.map(([name]) => [name, name] as const)} />
                </Row>
                {rules.map(([key, name, description]) => <Row key={key} label={name} description={description}>{numeric(key, name, ruleUnits[key])}</Row>)}
              </> : offlineNote("detection rules")}
            </Group>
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
                  <Segmented size="sm" label="Retention presets" value={[7, 30, 90].includes(engine.retention) ? String(engine.retention) : ""}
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
      </fieldset>
      {feedback && <p className="inline-error" role="alert"><TriangleAlert size={14} aria-hidden="true" />{feedback}</p>}
      {dirty && <footer className="savebar" aria-label="Pending settings changes">
        <span role="status">{cannotSave ? <TriangleAlert size={15} aria-hidden="true" /> : <i aria-hidden="true" />}
          {invalidCount ? "Fix the highlighted values." : cannotSave ? "Reconnect the local backend to save." : "You have unsaved changes"}</span>
        <div>
          <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={discard}>Discard</button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={saving || cannotSave}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </footer>}
    </form>
    <Confirm open={confirmRetention} onOpenChange={setConfirmRetention} title="Shorten session retention?" action="Save and apply"
      onConfirm={() => { setConfirmRetention(false); void apply(); }}>
      <p>Keeping sessions for {engine?.retention} days removes finished sessions older than that, with their traffic and alerts.</p>
    </Confirm>
    <Confirm open={confirmClear} onOpenChange={setConfirmClear} title="Clear the database?" action={clearing ? "Clearing…" : "Clear database"}
      danger busy={clearing} onConfirm={() => void clearRecordedData()}>
      <p>This permanently deletes every saved session, its traffic and alerts. You can’t undo it.</p>
      {clearError && <p className="inline-error" role="alert">{clearError}</p>}
    </Confirm>
  </div>;
}
