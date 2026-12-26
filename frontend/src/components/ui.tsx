import { useEffect, useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { Toggle } from "@base-ui/react/toggle";
import { Tooltip } from "@base-ui/react/tooltip";
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Check, Copy, Trash2 } from "lucide-react";
import type { AlertSeverity, Mode } from "../preferences";
import { severities } from "../lib/api";
import { SwapIcon, Thumb, useDirection } from "../lib/motion";

/*
  Bento card. Ported from the 21st.dev "Bento Grid" pattern (Mark Yo, MIT):
  a quiet tile with a cursor-tracked spotlight on its border. Rewritten in plain CSS.
*/
export function Card({ className, title, meta, actions, children, labelledBy, ...rest }: {
  className?: string; title?: ReactNode; meta?: ReactNode; actions?: ReactNode; children?: ReactNode; labelledBy?: string;
} & Omit<ComponentProps<"section">, "title">) {
  const ref = useRef<HTMLElement>(null);
  return <section ref={ref} className={className ? `card ${className}` : "card"} aria-labelledby={labelledBy} {...rest}
    onPointerMove={event => {
      const node = ref.current;
      if (!node || event.pointerType === "touch") return;
      const box = node.getBoundingClientRect();
      node.style.setProperty("--spot-x", `${event.clientX - box.left}px`);
      node.style.setProperty("--spot-y", `${event.clientY - box.top}px`);
    }}>
    {(title || actions) && <header className="card-head">
      <div className="card-title">
        {title && <h2 id={labelledBy}>{title}</h2>}
        {meta && <span className="card-meta">{meta}</span>}
      </div>
      {actions && <div className="card-actions">{actions}</div>}
    </header>}
    {children}
  </section>;
}

export function Segmented<T extends string>({ value, items, onChange, label, size = "md", disabled }: {
  value: T; items: readonly (readonly [T, ReactNode])[]; onChange: (value: T) => void; label: string;
  size?: "sm" | "md"; disabled?: boolean;
}) {
  return <ToggleGroup className="segmented" data-size={size} aria-label={label} value={[value]} disabled={disabled}
    onValueChange={next => { if (next[0]) onChange(next[0] as T); }}>
    <Thumb active={value} className="segment-thumb" />
    {items.map(([key, text]) => <Toggle key={key} value={key} data-thumb={key} className="segment">{text}</Toggle>)}
  </ToggleGroup>;
}

export function Tabs<T extends string>({ value, items, onChange, label, children, className }: {
  value: T; items: readonly (readonly [T, ReactNode])[]; onChange: (value: T) => void; label: string;
  children?: ReactNode; className?: string;
}) {
  const direction = useDirection(items.findIndex(([key]) => key === value));
  return <BaseTabs.Root className={className ? `tabs ${className}` : "tabs"} data-direction={direction} value={value} onValueChange={next => onChange(next as T)}>
    <BaseTabs.List className="tabs-list" aria-label={label}>
      <Thumb active={value} className="tabs-indicator" />
      {items.map(([key, text]) => <BaseTabs.Tab key={key} value={key} data-thumb={key} className="tabs-tab">{text}</BaseTabs.Tab>)}
    </BaseTabs.List>
    {children}
  </BaseTabs.Root>;
}
export const TabPanel = BaseTabs.Panel;

export function Tip({ label, children, side = "bottom" }: { label: ReactNode; children: ReactElement; side?: "top" | "bottom" | "left" | "right" }) {
  return <Tooltip.Root>
    <Tooltip.Trigger render={children} />
    <Tooltip.Portal>
      <Tooltip.Positioner side={side} sideOffset={8}>
        <Tooltip.Popup className="tip">{label}</Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
export const TipProvider = Tooltip.Provider;

/* Signal-bar glyph from the reference's severity chips: one, two or three filled bars. */
function Bars({ level }: { level: number }) {
  return <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    {[0, 1, 2].map(i => <rect key={i} x={1 + i * 4} y={8 - i * 3} width="2.5" height={3 + i * 3} rx="0.8"
      fill="currentColor" opacity={i < level ? 1 : 0.25} />)}
  </svg>;
}

export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  const level = severity === "high" ? 3 : severity === "medium" ? 2 : 1;
  return <span className="chip chip-severity" data-severity={severity}><Bars level={level} />{severities[severity].label}</span>;
}

export function ModeChip({ mode }: { mode: Mode }) {
  return <span className="chip chip-tag" data-tone={mode === "live" ? "ok" : "data"}>
    <i aria-hidden="true" />{mode === "live" ? "Live" : "Simulated"}
  </span>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}{action}</div>;
}

/* Copies text and confirms it in place. `label` names what is copied for screen readers. */
export function CopyButton({ text, label, children, className }: { text: string; label: string; children?: ReactNode; className: string }) {
  const [feedback, setFeedback] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), feedback === "copied" ? 2000 : 5000);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  return <>
    <button type="button" className={className} aria-label={children ? undefined : `Copy ${label}`} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setFeedback("copied"); } catch { setFeedback("failed"); }
    }}>
      <SwapIcon id={feedback === "copied" ? "done" : "copy"}>{feedback === "copied" ? <Check size={13} /> : <Copy size={13} />}</SwapIcon>
      {children && (feedback === "copied" ? "Copied" : children)}
    </button>
    <span role="status" className={feedback === "failed" ? "muted small" : "visually-hidden"}>
      {feedback === "copied" ? `Copied ${label}.` : feedback === "failed" ? "Couldn’t copy. Select the text instead." : ""}
    </span>
  </>;
}

export function Confirm({ open, onOpenChange, title, children, action, danger, onConfirm, busy }: {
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

export function PageHead({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return <header className="page-head">
    <div><h1 tabIndex={-1}>{title}</h1>{description && <p>{description}</p>}</div>
    {children && <div className="page-head-actions">{children}</div>}
  </header>;
}
