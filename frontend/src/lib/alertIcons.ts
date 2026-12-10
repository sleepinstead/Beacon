import { Activity, Network, Radio, ScanLine, ShieldAlert, type LucideIcon } from "lucide-react";
import type { Alert } from "./api";

const ruleIcons: Record<Alert["rule"], LucideIcon> = {
  ports: ScanLine,
  syn: Network,
  spike: Activity,
  echo: Radio,
  ssh: ShieldAlert,
};

export function alertIcon(rule: Alert["rule"]): LucideIcon {
  return ruleIcons[rule];
}
