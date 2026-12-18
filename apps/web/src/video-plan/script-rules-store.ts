/**
 * The person's script rules: kept with the active style if there is one, otherwise on this device.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DEFAULT_SCRIPT_RULES, normalizeScriptRules, type ScriptRules } from "@openreel/core";
import { activeStyle, useStyleStore } from "../stores/style-store";

interface DeviceRules {
  rules: ScriptRules;
  set: (rules: ScriptRules) => void;
}

export const useDeviceScriptRules = create<DeviceRules>()(
  persist(
    (set) => ({ rules: DEFAULT_SCRIPT_RULES, set: (rules) => set({ rules: normalizeScriptRules(rules) }) }),
    { name: "cobble-script-rules", version: 1, merge: (stored, current) => ({ ...current, rules: normalizeScriptRules((stored as Partial<DeviceRules> | undefined)?.rules) }) },
  ),
);

/** The rules in force now, and where they are kept. */
export function currentScriptRules(): { rules: ScriptRules; keptWith: "style" | "device"; styleName?: string } {
  const style = activeStyle();
  if (style) return { rules: normalizeScriptRules(style.scriptRules), keptWith: "style", styleName: style.name };
  return { rules: useDeviceScriptRules.getState().rules, keptWith: "device" };
}

export function saveScriptRules(rules: ScriptRules): void {
  const style = activeStyle();
  if (style) useStyleStore.getState().setScriptRules(style.id, normalizeScriptRules(rules));
  else useDeviceScriptRules.getState().set(rules);
}

/** The rules in force, re-read when the device rules, the styles or the active style change. */
export function useScriptRules(): { rules: ScriptRules; keptWith: "style" | "device"; styleName?: string } {
  useDeviceScriptRules((s) => s.rules);
  useStyleStore((s) => s.styles);
  useStyleStore((s) => s.activeId);
  return currentScriptRules();
}
