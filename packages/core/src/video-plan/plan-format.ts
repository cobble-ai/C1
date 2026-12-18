/**
 * The Cobble plan format: a plain-text block that any chat assistant can write and that reads
 * back exactly. Documented in docs/plan-format.md.
 *
 *   COBBLE PLAN
 *   HOOK | "I tried to edit this video with AI." | face-close
 *   1 | "It got three things wrong." | face-top-screen-bottom | screen: the editor timeline
 *   END | "Link in bio." | face-close
 *
 * One row per line, in order. The label is HOOK, END or a number. The spoken text is in double
 * quotes (a quote inside is written \" and a backslash \\). Then the layout id, then an optional
 * shot note, which runs to the end of the row and may hold "|".
 */
import { LAYOUT_IDS, type LayoutId, type PlanLine, type VideoPlan } from "./plan-types";

export const COBBLE_PLAN_HEADER = "COBBLE PLAN";

/** What to paste into Claude or ChatGPT so its scripts end with a block Cobble reads exactly (under 120 words). */
export const PLAN_ASSISTANT_INSTRUCTION = [
  "When you write a video script for me, end your answer with a Cobble plan: a plain-text block, not a table, exactly in this shape:",
  "",
  "COBBLE PLAN",
  'HOOK | "the first line, word for word" | face-close',
  '1 | "the next line" | face-top-screen-bottom | what the screen shows',
  'END | "the last line" | face-close',
  "",
  "One row per spoken line, in order, numbered 1, 2, 3 between HOOK and END. Put the words I will say in double quotes. The layout is one of: face-close, face-full, face-top-screen-bottom, screen-only, broll-over-voice, custom. After it, an optional note about the shot. Nothing else inside the block.",
].join("\n");

function quote(text: string): string {
  return `"${text.replace(/\s*\n\s*/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** Writes a plan as a Cobble plan block. `parseCobblePlanBlock(formatCobblePlan(p))` gives back the same lines. */
export function formatCobblePlan(plan: Pick<VideoPlan, "lines">): string {
  let n = 0;
  const rows = plan.lines.map((line) => {
    const label = line.role === "hook" ? "HOOK" : line.role === "end" ? "END" : String(++n);
    const cells = [label, quote(line.text), line.layout];
    if (line.shotNote?.trim()) cells.push(line.shotNote.trim().replace(/\s*\n\s*/g, " "));
    return cells.join(" | ");
  });
  return [COBBLE_PLAN_HEADER, ...rows].join("\n");
}

export interface CobbleRow {
  readonly role: PlanLine["role"];
  readonly text: string;
  /** The layout as written; null when it is not a layout id. */
  readonly layout: LayoutId | null;
  readonly layoutWritten: string;
  readonly shotNote?: string;
  /** 1-based row number in the block, for messages. */
  readonly row: number;
}

const HEADER = /^\s*(?:[#>*_`\s]*)cobble\s+plan\b[\s*_`:]*$/i;
const ROW = /^\s*(HOOK|END|\d+)\s*\|\s*/i;

/** Finds the Cobble plan block in a text; null if there is none. */
export function findCobblePlanBlock(text: string): string[] | null {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => HEADER.test(line));
  if (start < 0) return null;
  const rows: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i].replace(/^\s*[-*•]\s+/, "").replace(/^`+|`+$/g, "");
    if (!line.trim()) {
      if (rows.length) break;
      continue;
    }
    if (/^\s*```/.test(lines[i])) {
      if (rows.length) break;
      continue;
    }
    if (!ROW.test(line)) break;
    rows.push(line);
  }
  return rows;
}

function readQuoted(rest: string): { text: string; after: string } | null {
  const s = rest.trimStart();
  const open = s[0];
  const close = open === '"' ? '"' : open === "“" ? "”" : null;
  if (!close) return null;
  let text = "";
  for (let i = 1; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && i + 1 < s.length && (s[i + 1] === '"' || s[i + 1] === "\\")) {
      text += s[++i];
    } else if (c === close || (close === "”" && c === '"')) {
      return { text, after: s.slice(i + 1) };
    } else {
      text += c;
    }
  }
  return null;
}

/** Reads the rows of a Cobble plan block (as returned by findCobblePlanBlock). */
export function parseCobbleRows(rows: readonly string[]): { rows: CobbleRow[]; problems: string[] } {
  const out: CobbleRow[] = [];
  const problems: string[] = [];
  rows.forEach((raw, index) => {
    const head = ROW.exec(raw)!;
    const label = head[1].toUpperCase();
    const role: PlanLine["role"] = label === "HOOK" ? "hook" : label === "END" ? "end" : "line";
    let rest = raw.slice(head[0].length);
    let text: string;
    const quoted = readQuoted(rest);
    if (quoted) {
      text = quoted.text;
      rest = quoted.after.replace(/^\s*\|\s*/, "");
    } else {
      const bar = rest.indexOf("|");
      text = (bar < 0 ? rest : rest.slice(0, bar)).trim();
      rest = bar < 0 ? "" : rest.slice(bar + 1);
      problems.push(`Row ${index + 1}: the words are not in quotes, so they were read up to the next "|".`);
    }
    const bar = rest.indexOf("|");
    const layoutWritten = (bar < 0 ? rest : rest.slice(0, bar)).trim();
    const note = bar < 0 ? "" : rest.slice(bar + 1).trim();
    const id = layoutWritten.toLowerCase();
    const layout = (LAYOUT_IDS as readonly string[]).includes(id) ? (id as LayoutId) : null;
    out.push({ role, text: text.trim(), layout, layoutWritten, ...(note ? { shotNote: note } : {}), row: index + 1 });
  });
  return { rows: out, problems };
}
