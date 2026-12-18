import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  checkValue,
  DEFAULT_STYLE,
  STYLE_KEYS,
  type Basis,
  type CutMeasure,
  type StyleKey,
  type StyleValues,
} from "../services/style/style-profile";
import type { ScriptRules } from "@openreel/core";
import { addVerdict, type TrialPreference, type VariableVerdict } from "../services/trial-reels/trial";

/** A style the person keeps: the values, where each came from, and the videos it was worked out from. */
export interface NamedStyle {
  id: string;
  name: string;
  values: StyleValues;
  basis: Record<StyleKey, Basis>;
  /** Names of the videos the style was worked out from. */
  sources: string[];
  /** What trial reels taught: "Hook: Question beat Bold claim, 3 of 3 tests". Absent on styles from before. */
  preferences?: TrialPreference[];
  /** The person's script rules (Script check), kept with the style. Absent: the defaults. */
  scriptRules?: ScriptRules;
  createdAt: number;
  updatedAt: number;
}

/** How a cut looked right after a first cut, to tell later what the person changed by hand. */
export interface FirstCutBaseline {
  at: number;
  styleId: string | null;
  measure: CutMeasure;
}

interface StyleState {
  styles: NamedStyle[];
  /** The style first cuts use. null: none is set. */
  activeId: string | null;
  /** Keyed by project id and version id. */
  baselines: Record<string, FirstCutBaseline>;
  create: (name: string, values?: Partial<StyleValues>, basis?: Partial<Record<StyleKey, Basis>>, sources?: string[]) => NamedStyle;
  setValues: (id: string, values: Partial<StyleValues>, basis?: Basis | Partial<Record<StyleKey, Basis>>) => { error: string } | { style: NamedStyle };
  rename: (id: string, name: string) => { error: string } | { style: NamedStyle };
  remove: (id: string) => void;
  setActive: (id: string | null) => void;
  /** Keep the person's script rules with a style. */
  setScriptRules: (id: string, rules: ScriptRules) => void;
  setBaseline: (key: string, baseline: FirstCutBaseline) => void;
  /** Add test verdicts to a style. Only conclusive ones count. Returns the style, or an error. */
  addVerdicts: (id: string, verdicts: readonly VariableVerdict[]) => { error: string } | { style: NamedStyle; added: number };
}

const BASELINE_LIMIT = 40;

const allAssumed = (): Record<StyleKey, Basis> => Object.fromEntries(STYLE_KEYS.map((key) => [key, "assumed" as Basis])) as Record<StyleKey, Basis>;

export const baselineKey = (projectId: string, versionId: string) => `${projectId}:${versionId}`;

/** A style by id or by name (case does not matter). */
export function findStyle(styles: readonly NamedStyle[], nameOrId: string): NamedStyle | undefined {
  const wanted = nameOrId.trim().toLowerCase();
  return styles.find((style) => style.id === nameOrId) ?? styles.find((style) => style.name.trim().toLowerCase() === wanted);
}

/** A name that no other style has. */
function freeName(styles: readonly NamedStyle[], wanted: string, except?: string): string {
  const base = wanted.trim() || "My style";
  let name = base;
  for (let n = 2; styles.some((style) => style.id !== except && style.name.trim().toLowerCase() === name.toLowerCase()); n += 1) name = `${base} ${n}`;
  return name;
}

export const useStyleStore = create<StyleState>()(
  persist(
    (set, get) => ({
      styles: [],
      activeId: null,
      baselines: {},
      create: (name, values = {}, basis = {}, sources = []) => {
        const now = Date.now();
        const style: NamedStyle = {
          id: crypto.randomUUID(),
          name: freeName(get().styles, name),
          values: { ...DEFAULT_STYLE, ...values },
          basis: { ...allAssumed(), ...basis },
          sources,
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({ styles: [...state.styles, style], activeId: state.activeId ?? style.id }));
        return style;
      },
      setValues: (id, values, basis = "edited") => {
        const style = get().styles.find((item) => item.id === id);
        if (!style) return { error: "That style is not saved." };
        const next: StyleValues = { ...style.values };
        const nextBasis = { ...style.basis };
        for (const [key, raw] of Object.entries(values) as Array<[StyleKey, unknown]>) {
          if (!STYLE_KEYS.includes(key)) return { error: `There is no style value named ${key}.` };
          const checked = checkValue(key, raw);
          if ("error" in checked) return { error: checked.error };
          (next as Record<StyleKey, unknown>)[key] = checked.value;
          nextBasis[key] = typeof basis === "string" ? basis : basis[key] ?? "edited";
          // A value set by hand to nothing is, plainly, not detected.
          if ((key === "overlaysPerMinute" || key === "brollShare") && checked.value === null) nextBasis[key] = "not-detected";
        }
        const updated: NamedStyle = { ...style, values: next, basis: nextBasis, updatedAt: Date.now() };
        set((state) => ({ styles: state.styles.map((item) => (item.id === id ? updated : item)) }));
        return { style: updated };
      },
      rename: (id, name) => {
        if (!name.trim()) return { error: "A style needs a name." };
        const style = get().styles.find((item) => item.id === id);
        if (!style) return { error: "That style is not saved." };
        const updated = { ...style, name: freeName(get().styles, name, id), updatedAt: Date.now() };
        set((state) => ({ styles: state.styles.map((item) => (item.id === id ? updated : item)) }));
        return { style: updated };
      },
      remove: (id) => set((state) => ({
        styles: state.styles.filter((style) => style.id !== id),
        activeId: state.activeId === id ? state.styles.find((style) => style.id !== id)?.id ?? null : state.activeId,
      })),
      setActive: (id) => set({ activeId: id }),
      setScriptRules: (id, rules) => set((state) => ({ styles: state.styles.map((item) => (item.id === id ? { ...item, scriptRules: rules, updatedAt: Date.now() } : item)) })),
      addVerdicts: (id, verdicts) => {
        const style = get().styles.find((item) => item.id === id);
        if (!style) return { error: "That style is not saved." };
        let preferences = style.preferences ?? [];
        let added = 0;
        for (const verdict of verdicts) {
          if (!verdict.conclusive) continue;
          preferences = addVerdict(preferences, verdict);
          added += 1;
        }
        const updated: NamedStyle = { ...style, preferences, updatedAt: Date.now() };
        set((state) => ({ styles: state.styles.map((item) => (item.id === id ? updated : item)) }));
        return { style: updated, added };
      },
      setBaseline: (key, baseline) => set((state) => {
        const entries = Object.entries({ ...state.baselines, [key]: baseline }).sort((a, b) => b[1].at - a[1].at).slice(0, BASELINE_LIMIT);
        return { baselines: Object.fromEntries(entries) };
      }),
    }),
    { name: "cobble-styles", version: 1 },
  ),
);

export function activeStyle(): NamedStyle | undefined {
  const { styles, activeId } = useStyleStore.getState();
  return styles.find((style) => style.id === activeId);
}
