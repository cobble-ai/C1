import { findStyle, useStyleStore, activeStyle, type NamedStyle } from "../stores/style-store";
import { styleNotesContext } from "../services/style-notes";
import {
  BASIS_LABEL,
  checkValue,
  describeStyle,
  KEY_LABEL,
  STYLE_KEYS,
  valueText,
  type StyleKey,
  type StyleValues,
} from "../services/style/style-profile";
import { markFirstCut, refineStyle } from "./style-cut";

interface Reply {
  text: string;
  isError?: boolean;
}

const fail = (text: string): Reply => ({ text, isError: true });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** One style in plain words, then its values for a tool to copy, then where each came from. */
export function styleText(style: NamedStyle, inUse: boolean): string {
  const lines = [
    `Style “${style.name}”${inUse ? ", in use for first cuts" : ""}.${style.sources.length ? ` Worked out from ${style.sources.join(", ")}.` : ""}`,
    ...describeStyle(style.values).map((line) => `- ${line}`),
    "Where each value came from:",
    ...STYLE_KEYS.map((key) => `- ${KEY_LABEL[key]}: ${valueText(key, style.values[key])} (${BASIS_LABEL[style.basis[key]]})`),
    `Values: ${JSON.stringify(style.values)}`,
  ];
  return lines.join("\n");
}

export function readStyle(): Reply {
  const { styles, activeId } = useStyleStore.getState();
  const notes = styleNotesContext();
  if (!styles.length) {
    return { text: ["No style is saved. Cut with the playbook's defaults. The person can make one from their own past videos in Style, in the top bar, or you can save one with update_style.", notes].filter(Boolean).join("\n") };
  }
  const active = activeStyle();
  const others = styles.filter((style) => style.id !== activeId).map((style) => `“${style.name}”`);
  return {
    text: [
      active ? styleText(active, true) : "No style is set for first cuts. Name one to apply_style, or set one with update_style (active: true).",
      others.length ? `Other saved styles: ${others.join(", ")}. read_style does not show them in full; apply_style takes a name.` : "",
      "apply_style puts the words per caption, the caption look and the pause length on the cut. How it opens, the cuts a minute and the footage that is not the speaker are for you to follow when you cut.",
      notes,
    ].filter(Boolean).join("\n"),
  };
}

const VALUE_ARGS: StyleKey[] = [...STYLE_KEYS];

/** Set values of a style, make or rename one, or refine one from what the person changed by hand. */
export function updateStyle(input: Record<string, unknown>): Reply {
  const store = useStyleStore.getState();
  const named = typeof input.name === "string" && input.name.trim() ? input.name.trim() : undefined;
  const values: Partial<Record<StyleKey, unknown>> = {};
  for (const key of VALUE_ARGS) if (key in input && input[key] !== undefined) values[key] = input[key];
  const refine = input.refine === true;
  const newName = typeof input.newName === "string" && input.newName.trim() ? input.newName.trim() : undefined;
  if (!Object.keys(values).length && !refine && !newName && input.active === undefined) {
    return fail("Not done. Pass values to set (such as wordsPerCaption or pauseSeconds), refine: true, newName, or active.");
  }
  let style = named ? findStyle(store.styles, named) : activeStyle();
  let created = false;
  if (!style) {
    if (!named) return fail("Not done. No style is set. Pass a name to make one.");
    if (refine) return fail(`Not done. There is no style named “${named}” to refine.`);
    // Every value is checked before anything is saved.
    const checked: Partial<StyleValues> = {};
    for (const [key, raw] of Object.entries(values) as Array<[StyleKey, unknown]>) {
      const result = checkValue(key, raw);
      if ("error" in result) return fail(`Not done. ${result.error}`);
      (checked as Record<StyleKey, unknown>)[key] = result.value;
    }
    const basis = Object.fromEntries(Object.keys(checked).map((key) => [key, "edited" as const]));
    style = store.create(named, checked, basis);
    created = true;
  } else if (Object.keys(values).length) {
    const result = store.setValues(style.id, values as Partial<StyleValues>);
    if ("error" in result) return fail(`Not done. ${result.error}`);
    style = result.style;
  }
  const notes: string[] = [];
  if (refine) {
    const refined = refineStyle(style);
    if ("error" in refined) return fail(`Not done. ${refined.error}`);
    style = refined.style;
    notes.push(refined.changes.length
      ? `Refined from your edits since the first cut: ${refined.changes.map((change) => `${KEY_LABEL[change.key]} ${valueText(change.key, change.from)} became ${valueText(change.key, change.to)}`).join("; ")}.`
      : "You have not changed anything by hand since the first cut, so the style is as it was.");
  }
  if (newName && !created) {
    const renamed = useStyleStore.getState().rename(style.id, newName);
    if ("error" in renamed) return fail(`Not done. ${renamed.error}`);
    style = renamed.style;
  }
  if (input.active === true) useStyleStore.getState().setActive(style.id);
  if (input.active === false && useStyleStore.getState().activeId === style.id) useStyleStore.getState().setActive(null);
  const inUse = useStyleStore.getState().activeId === style.id;
  return { text: `Done. ${created ? "Saved a new style. " : ""}${notes.join(" ")}\n${styleText(style, inUse)}`.replace("Done.  ", "Done. ") };
}

/** Say the first cut is finished: remember how it looks, so Refine can tell what the person changes by hand afterwards. */
export function markCut(): Reply {
  const measure = markFirstCut(activeStyle()?.id ?? null);
  if (!measure) return fail("Not done. Open a project first.");
  return { text: `Done. Remembered the first cut: ${measure.wordsPerCaption ?? "no"} words a caption, ${measure.pauseSeconds === null ? "no pauses" : `pauses of ${Math.round(measure.pauseSeconds * 100) / 100} s on average`}, ${measure.cutsPerMinute} cuts a minute. When the person has edited it by hand, "Refine my style" in Style (or update_style with refine: true) takes those edits into the style.` };
}

export { isRecord };
