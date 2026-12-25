/**
 * Pasted text → VideoPlan, with no model. A pure function: the same text always gives the same plan.
 *
 * Reads, in this order:
 *   1. a Cobble plan block (exact; see plan-format.ts), if the text has one;
 *   2. a markdown table with a column for the words and one for the shot;
 *   3. lists and labelled lines: "HOOK:", "Hook –", "END:", "Outro", "CTA", "Line 3:", "1.", bullets,
 *      markdown headings and bold, "Script:" sections, "[B-roll: …]" brackets, and a "B-roll" or
 *      "Shots" section that points at lines ("Line 2: laptop, typing");
 *   4. otherwise one line per non-empty line.
 *
 * The spoken text is the quoted part of an item; without quotes, the sentence before the shot
 * description. A shot phrase it does not know becomes a `custom` layout with the phrase as the
 * shot note, and is reported; a line with no shot gets the default layout, marked suggested.
 */
import { LAYOUT_NAMES } from "./plan-script-checklist";
import { makePlanLine } from "./plan-state";
import { findCobblePlanBlock, parseCobbleRows } from "./plan-format";
import { readLayoutPhrase, tidyNote } from "./plan-layout-phrases";
import type { LayoutId, PlanLine, PlanRole, VideoPlan } from "./plan-types";

export interface PlanParseOptions {
  /** The layout for a line with no shot (the style's default). Default face-close. */
  readonly defaultLayout?: LayoutId;
  /** For tests: deterministic ids. */
  readonly makeId?: (index: number) => string;
  readonly now?: number;
  readonly planId?: string;
}

export interface PlanParseResult {
  readonly plan: VideoPlan;
  /** What the parser was unsure about, in plain words, to show the person. */
  readonly unsure: string[];
  readonly format: "cobble" | "table" | "list" | "lines" | "empty";
  /** "Found 6 lines, 6 shots". */
  readonly counts: { readonly lines: number; readonly shots: number; readonly layouts: number };
}

interface Item {
  role?: PlanRole;
  /** The label as written, for messages ("Line 3", "Hook"). */
  label?: string;
  number?: number;
  body: string[];
  shots: string[];
}

// ---------------------------------------------------------------------------------------------
// Clean-up of pasted text (Google Docs, Notes, chat apps)

export function cleanPastedText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[     ]/g, " ")
    .replace(/[​‌‍﻿⁠]/g, "")
    .replace(/[‘’‚′]/g, "'")
    .replace(/…/g, "...")
    .replace(/\t/g, "  ")
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n");
}

const BULLET = /^\s*(?:[-*+•◦▪▫●○■□·‣⁃–—]|\d+[.)]|\(\d+\)|[a-z][.)])\s+/i;
const BULLET_ONLY = /^\s*(?:[-*+•◦▪▫●○■□·‣⁃]\s*)+$/;

const ROLE_WORDS: ReadonlyArray<readonly [RegExp, PlanRole]> = [
  [/^(?:the\s+)?(?:hook|opening(?:\s+line)?|opener|intro|cold\s+open)$/i, "hook"],
  [/^(?:the\s+)?(?:end|ending|outro|cta|call\s+to\s+action|close|closing(?:\s+line)?|closer|sign[\s-]?off|conclusion|wrap[\s-]?up)$/i, "end"],
];

function roleOf(label: string): PlanRole | null {
  const clean = label.replace(/[*_#`]/g, "").trim();
  for (const [pattern, role] of ROLE_WORDS) if (pattern.test(clean)) return role;
  return null;
}

/** "Line 3", "Beat 2", "Point 1", "Scene 4", "Shot 5", "Step 2" or "3". */
function numberedLabel(label: string): number | null {
  const m = /^(?:(?:line|beat|point|scene|shot|step|part|section|body)\s*)?#?(\d{1,3})$/i.exec(label.replace(/[*_#`]/g, "").trim());
  return m ? Number(m[1]) : null;
}

// ---------------------------------------------------------------------------------------------
// Sections

type SectionKind = "script" | "shots" | "skip" | "label" | "neutral";

interface Section {
  heading: string;
  kind: SectionKind;
  role?: PlanRole;
  number?: number;
  lines: string[];
}

const SCRIPT_HEADINGS = /\b(script|plan|video|voice\s*over|voiceover|lines|dialogue|storyboard|outline|draft|reel|transcript|cobble)\b/i;
const SHOT_HEADINGS = /\b(b[\s-]?roll|shots?|shot\s+list|visuals?|footage|camera|layouts?|on[\s-]screen|screen\s+recordings?)\b/i;
const SKIP_HEADINGS =
  /\b(hook\s+(?:options|ideas|alternatives|variations)|alternative|alternatives|options|ideas|notes?|tips|why|caption(?:s)?|hashtags?|title(?:s)?|thumbnail|description|music|summary|length|duration|cta\s+options|post\s+copy|next\s+steps?)\b/i;

/** A heading line: markdown "#", a whole-line bold, or a short line that ends with ":". Returns its text. */
function headingOf(line: string): string | null {
  const md = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
  if (md) return md[1].replace(/[*_`]/g, "").replace(/:$/, "").trim();
  const bold = /^\s*(?:\*\*|__)([^*_]{1,60}?)(?::)?(?:\*\*|__)\s*:?\s*$/.exec(line);
  if (bold) return bold[1].replace(/:$/, "").trim();
  const colon = /^\s*([A-Za-z][A-Za-z0-9 /&()'-]{0,40}):\s*$/.exec(line);
  if (colon) return colon[1].trim();
  return null;
}

function classify(heading: string): Pick<Section, "kind" | "role" | "number"> {
  const role = roleOf(heading);
  if (role) return { kind: "label", role };
  const n = numberedLabel(heading);
  if (n !== null) return { kind: "label", number: n };
  if (SKIP_HEADINGS.test(heading) && !/\bscript\b/i.test(heading)) return { kind: "skip" };
  if (SCRIPT_HEADINGS.test(heading)) return { kind: "script" };
  if (SHOT_HEADINGS.test(heading)) return { kind: "shots" };
  return { kind: "neutral" };
}

const RULE = /^\s*(?:-{3,}|\*{3,}|_{3,}|={3,})\s*$/;
/** "**Caption:** text" or "Hashtags: #a #b": an inline label that starts a part that is not the script. */
const INLINE_SKIP = /^\s*(?:\*\*|__)?\s*([A-Za-z][A-Za-z ]{1,24}?)\s*:\s*(?:\*\*|__)?\s+\S/;

function splitSections(lines: readonly string[]): Section[] {
  const sections: Section[] = [{ heading: "", kind: "neutral", lines: [] }];
  for (const line of lines) {
    if (RULE.test(line)) {
      sections.push({ heading: "", kind: "neutral", lines: [] });
      continue;
    }
    const inline = INLINE_SKIP.exec(line);
    if (inline && SKIP_HEADINGS.test(inline[1]) && !roleOf(inline[1])) {
      sections.push({ heading: inline[1].trim(), kind: "skip", lines: [line] });
      continue;
    }
    const heading = headingOf(line);
    if (heading !== null) {
      sections.push({ heading, ...classify(heading), lines: [] });
      continue;
    }
    sections[sections.length - 1].lines.push(line);
  }
  return sections.filter((s) => s.heading || s.lines.some((l) => l.trim()));
}

// ---------------------------------------------------------------------------------------------
// Items

/** Splits "HOOK: text", "**Line 3** – text", "Outro - text" into a label and the rest. */
function labelAndRest(line: string): { label: string; rest: string } | null {
  const s = line.replace(/^\s*(?:[-*+•◦▪▫●○■□·‣⁃]\s+)?/, "");
  // "[HOOK] text", "**[POINT 1]** text": a bracketed label needs no colon.
  const bracketed = /^\s*(?:\*\*|__)?\s*\[([^\]]{1,25})\]\s*(?:\*\*|__)?\s*(?:[:\-–—]\s*)?(.*)$/.exec(s);
  if (bracketed && (roleOf(bracketed[1]) || numberedLabel(bracketed[1]) !== null)) return { label: bracketed[1].trim(), rest: bracketed[2] };
  const m =
    /^\s*(?:\*\*|__)?\s*\[?((?:the\s+)?[A-Za-z][A-Za-z ]{0,20}?(?:\s*#?\d{1,3})?|\d{1,3})\]?\s*(?:\*\*|__)?\s*(?:[:\-–—|]|\.(?=\s))\s*(?:\*\*|__)?\s*(.*)$/.exec(
      s,
    );
  if (!m) return null;
  const label = m[1].trim();
  if (!roleOf(label) && numberedLabel(label) === null) return null;
  return { label, rest: m[2] };
}

const SHOT_LABEL = /^\s*(?:\*\*|__)?\s*\[?\s*(shot|visual|visuals|b[\s-]?roll|broll|on[\s-]screen|screen|camera|layout|cutaway|footage|scene|show|image)\s*\]?\s*(?:\*\*|__)?\s*[:\-–—]\s*/i;

function startItem(items: Item[], line: string): boolean {
  const labelled = labelAndRest(line);
  if (labelled) {
    const role = roleOf(labelled.label);
    const number = numberedLabel(labelled.label);
    items.push({ role: role ?? undefined, number: number ?? undefined, label: labelled.label, body: [labelled.rest], shots: [] });
    return true;
  }
  if (BULLET.test(line) && !BULLET_ONLY.test(line)) {
    const num = /^\s*(\d{1,3})[.)]\s+/.exec(line);
    items.push({ number: num ? Number(num[1]) : undefined, body: [line.replace(BULLET, "")], shots: [] });
    return true;
  }
  return false;
}

function itemsOf(lines: readonly string[], markerless: boolean): Item[] {
  const items: Item[] = [];
  for (const raw of lines) {
    if (!raw.trim() || BULLET_ONLY.test(raw)) continue;
    if (markerless) {
      items.push({ body: [raw.trim()], shots: [] });
      continue;
    }
    if (startItem(items, raw)) continue;
    const last = items[items.length - 1];
    if (!last) {
      items.push({ body: [raw.trim()], shots: [] });
      continue;
    }
    if (SHOT_LABEL.test(raw)) last.shots.push(raw.trim());
    else last.body.push(raw.trim());
  }
  return items;
}

function hasMarkers(lines: readonly string[]): boolean {
  return lines.some((line) => line.trim() && (labelAndRest(line) !== null || (BULLET.test(line) && !BULLET_ONLY.test(line))));
}

// ---------------------------------------------------------------------------------------------
// Spoken text and shot

const QUOTED = /"([^"]+)"|“([^”]+)”/g;
const BRACKETED = /\[([^\]]*)\]|\(([^)]*)\)|\{([^}]*)\}/g;

function stripMarkdown(s: string): string {
  return s
    .replace(/\*\*|__/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|[.,!?]|$)/g, "$1$2")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isShotish(s: string): boolean {
  return SHOT_LABEL.test(s) || readLayoutPhrase(s) !== null;
}

/** Splits an item's words into what is said and what the shot is. */
export function splitSpokenAndShot(input: string): { spoken: string; shots: string[] } {
  let text = stripMarkdown(input);
  const shots: string[] = [];

  // Brackets that describe a shot: "[B-roll: laptop]", "(screen recording)", "[cut to: the app]".
  text = text.replace(BRACKETED, (whole, a, b, c) => {
    const inner = (a ?? b ?? c ?? "").trim();
    if (!inner) return " ";
    if (isShotish(inner) || /^(cut to|show|showing|visual|shot|on screen)\b/i.test(inner) || whole.startsWith("[")) {
      shots.push(inner.replace(SHOT_LABEL, "").trim() ? inner : inner);
      return " ";
    }
    return whole;
  });

  // Pipes: "words | layout | note".
  if (text.includes("|")) {
    const [first, ...rest] = text.split("|").map((s) => s.trim());
    if (rest.length) {
      shots.push(...rest.filter(Boolean));
      text = first;
    }
  }

  // Inline shot labels: "… Shot: screen recording".
  const inline = /\s(?:—|–|-)?\s*((?:shot|visual|b[\s-]?roll|broll|on[\s-]screen|camera|layout)\s*:\s*.+)$/i.exec(text);
  if (inline) {
    shots.push(inline[1]);
    text = text.slice(0, inline.index);
  }

  // Quoted words are what is said; whatever else is left describes the shot.
  const quotes: string[] = [];
  let outside = text;
  for (const m of text.matchAll(QUOTED)) quotes.push((m[1] ?? m[2]).trim());
  if (quotes.length) {
    outside = text.replace(QUOTED, " ");
    const rest = tidyNote(outside.replace(/\b(says?|said|saying|vo|v\.o\.)\b\s*:?/gi, " "));
    if (rest && /[a-z]/i.test(rest)) shots.push(rest);
    return { spoken: quotes.join(" ").replace(/\s+/g, " ").trim(), shots: shots.map((s) => s.trim()).filter(Boolean) };
  }

  // No quotes: the words before a dash separator are said, the part after is the shot,
  // if it reads like one.
  const dash = /\s+(?:—|–|--|-)\s+(.+)$/.exec(text);
  if (dash && isShotish(dash[1])) {
    shots.push(dash[1]);
    text = text.slice(0, dash.index);
  } else {
    // A last short sentence that is only a shot description: "It got three things wrong. Screen recording."
    const sentences = text.split(/(?<=[.!?])\s+/);
    if (sentences.length > 1) {
      const last = sentences[sentences.length - 1].replace(/[.!?]+$/, "");
      const reading = readLayoutPhrase(last);
      if (reading && last.split(/\s+/).length <= 8 && reading.rest.split(/\s+/).filter(Boolean).length <= 5) {
        shots.push(last);
        text = sentences.slice(0, -1).join(" ");
      }
    }
  }
  return { spoken: text.replace(/\s+/g, " ").trim(), shots: shots.map((s) => s.trim()).filter(Boolean) };
}

interface ShotReading {
  layout: LayoutId;
  note?: string;
  suggested: boolean;
  unknown?: string;
}

function readShots(shots: readonly string[], defaultLayout: LayoutId): ShotReading {
  const texts = shots.map((s) => s.replace(SHOT_LABEL, (m) => (/b[\s-]?roll|broll|cutaway/i.test(m) ? "B-roll: " : /screen/i.test(m) ? "screen: " : "")).trim()).filter(Boolean);
  if (!texts.length) return { layout: defaultLayout, suggested: true };
  let layout: LayoutId | null = null;
  const notes: string[] = [];
  for (const text of texts) {
    const reading = readLayoutPhrase(text);
    if (reading && reading.layout !== "custom") {
      // Two different layouts named for one line: a face with a screen under it wins over either alone.
      if (!layout || (layout !== reading.layout && (reading.layout === "face-top-screen-bottom" || layout === "face-close" || layout === "face-full")))
        layout = reading.layout;
      if (reading.rest) notes.push(reading.rest);
    } else if (/^screen:\s*/i.test(text)) {
      notes.push(text);
    } else {
      notes.push(text);
    }
  }
  const note = notes.join("; ").trim() || undefined;
  if (layout) return { layout, note, suggested: false };
  return { layout: "custom", note: texts.join("; "), suggested: false, unknown: texts.join("; ") };
}

// ---------------------------------------------------------------------------------------------
// Markdown tables

function tableRows(lines: readonly string[]): string[][] | null {
  const rows = lines.filter((l) => /^\s*\|.*\|\s*$/.test(l));
  if (rows.length < 3) return null;
  return rows.map((row) =>
    row
      .trim()
      .replace(/^\||\|$/g, "")
      .split("|")
      .map((c) => c.trim()),
  );
}

function fromTable(rows: string[][]): Item[] | null {
  const [header, separator, ...body] = rows;
  if (!separator.every((c) => /^:?-{2,}:?$/.test(c))) return null;
  const find = (pattern: RegExp) => header.findIndex((h) => pattern.test(stripMarkdown(h)));
  const textCol = find(/\b(line|lines|script|says|say|dialogue|words|text|voice|vo|spoken|what)\b/i);
  const shotCol = find(/\b(shot|shots|visual|visuals|layout|b[\s-]?roll|camera|scene|on[\s-]?screen|footage|picture)\b/i);
  const labelCol = find(/^(#|no\.?|beat|section|part|role|label|step)$/i);
  if (textCol < 0) return null;
  return body
    .filter((cells) => cells.some((c) => c.trim()))
    .map((cells) => {
      const label = labelCol >= 0 ? stripMarkdown(cells[labelCol] ?? "") : "";
      const role = label ? roleOf(label) : null;
      const number = label ? numberedLabel(label) : null;
      const extra = header
        .map((_, i) => i)
        .filter((i) => i !== textCol && i !== labelCol && i !== shotCol && /\b(note|notes|detail|details)\b/i.test(header[i]))
        .map((i) => cells[i])
        .filter(Boolean);
      return {
        role: role ?? undefined,
        number: number ?? undefined,
        label: label || undefined,
        body: [cells[textCol] ?? ""],
        shots: [shotCol >= 0 ? (cells[shotCol] ?? "") : "", ...extra].filter((s) => s.trim()),
      };
    });
}

// ---------------------------------------------------------------------------------------------
// Shot sections that point at lines: "Line 2: laptop, typing", "Hook – face close-up"

interface ShotPointer {
  role?: PlanRole;
  number?: number;
  text: string;
}

function shotPointers(lines: readonly string[]): { pointers: ShotPointer[]; loose: string[] } {
  const pointers: ShotPointer[] = [];
  const loose: string[] = [];
  for (const raw of lines) {
    if (!raw.trim() || BULLET_ONLY.test(raw)) continue;
    const line = raw.replace(BULLET, "").trim();
    const m = /^(?:\*\*|__)?\s*\(?((?:the\s+)?[A-Za-z]+(?:\s*#?\d{1,3})?|\d{1,3})\)?\s*(?:\*\*|__)?\s*[:\-–—]\s*(?:\*\*|__)?\s*(.+)$/.exec(line);
    const label = m?.[1] ?? "";
    const role = label ? roleOf(label) : null;
    const number = label ? numberedLabel(label) : null;
    if (m && (role || number !== null)) pointers.push({ role: role ?? undefined, number: number ?? undefined, text: stripMarkdown(m[2]) });
    else {
      // "laptop, typing (line 3)" / "… for line 3"
      const tail = /\(?\b(?:for\s+)?(line|beat)\s*#?(\d{1,3})\)?\.?$/i.exec(line);
      if (tail) pointers.push({ number: Number(tail[2]), text: stripMarkdown(line.slice(0, tail.index)) });
      else loose.push(stripMarkdown(line));
    }
  }
  return { pointers, loose };
}

// ---------------------------------------------------------------------------------------------

function finishRoles(items: Item[], unsure: string[]): PlanRole[] {
  const roles: PlanRole[] = items.map((item) => item.role ?? "line");
  if (items.length === 0) return roles;
  if (!roles.includes("hook")) {
    roles[0] = "hook";
    if (items.length > 1) unsure.push("No line was marked as the hook, so the first line is the hook.");
  }
  if (!roles.includes("end") && items.length > 2) {
    roles[roles.length - 1] = "end";
    unsure.push("No line was marked as the end, so the last line is the end.");
  }
  const hooks = roles.filter((r) => r === "hook").length;
  if (hooks > 1) unsure.push(`${hooks} lines are marked as the hook. They are kept in order; check which one you mean.`);
  return roles;
}

function labelFor(role: PlanRole, index: number, roles: readonly PlanRole[]): string {
  if (role === "hook") return "The hook";
  if (role === "end") return "The end";
  return `Line ${roles.slice(0, index + 1).filter((r) => r === "line").length}`;
}

export function parsePlanText(input: string, options: PlanParseOptions = {}): PlanParseResult {
  const defaultLayout = options.defaultLayout ?? "face-close";
  const makeId = options.makeId;
  const now = options.now ?? Date.now();
  const unsure: string[] = [];
  const text = cleanPastedText(input ?? "");
  const lineId = (i: number) => (makeId ? makeId(i) : undefined);
  const result = (lines: PlanLine[], format: PlanParseResult["format"]): PlanParseResult => {
    const plan: VideoPlan = { id: options.planId ?? `plan-${now.toString(36)}`, version: 1, source: "pasted", lines, updatedAt: now };
    const shots = lines.filter((l) => !l.layoutSuggested).length;
    const layouts = new Set(lines.map((l) => l.layout)).size;
    return { plan, unsure, format, counts: { lines: lines.length, shots, layouts } };
  };

  if (!text.trim()) {
    unsure.push("There is nothing to read yet. Paste a script or a plan.");
    return result([], "empty");
  }

  // 1. A Cobble plan block reads exactly.
  const block = findCobblePlanBlock(text);
  if (block && block.length) {
    const { rows, problems } = parseCobbleRows(block);
    unsure.push(...problems);
    const lines = rows.map((row, i) => {
      if (!row.layout) {
        const reading = readLayoutPhrase(row.layoutWritten);
        if (reading && reading.layout !== "custom") {
          unsure.push(`Row ${row.row}: "${row.layoutWritten}" is read as ${reading.layout}.`);
          return makePlanLine({ role: row.role, text: row.text, layout: reading.layout, shotNote: [reading.rest, row.shotNote].filter(Boolean).join("; ") || undefined }, lineId(i));
        }
        if (row.layoutWritten) unsure.push(`Row ${row.row}: "${row.layoutWritten}" is not a layout Cobble knows, so it is kept as a note and the line is custom.`);
        return makePlanLine(
          row.layoutWritten
            ? { role: row.role, text: row.text, layout: "custom", shotNote: [row.layoutWritten, row.shotNote].filter(Boolean).join("; ") }
            : { role: row.role, text: row.text, layout: defaultLayout, shotNote: row.shotNote, layoutSuggested: true },
          lineId(i),
        );
      }
      return makePlanLine({ role: row.role, text: row.text, layout: row.layout, shotNote: row.shotNote }, lineId(i));
    });
    return result(lines, "cobble");
  }

  const allLines = text.split("\n");

  // 2. A markdown table.
  const table = tableRows(allLines);
  let items: Item[] | null = table ? fromTable(table) : null;
  let format: PlanParseResult["format"] = items ? "table" : "list";
  let pointers: ShotPointer[] = [];
  let loosePictures: string[] = [];

  if (!items) {
    // 3. Sections, lists and labels.
    const sections = splitSections(allLines);
    const hasScript = sections.some((s) => s.kind === "script" || s.kind === "label");
    const skipped: string[] = [];
    items = [];
    for (const section of sections) {
      if (section.kind === "skip") {
        if (section.lines.some((l) => l.trim())) skipped.push(section.heading);
        continue;
      }
      if (section.kind === "shots") {
        const found = shotPointers(section.lines);
        // Under a "B-roll" heading, a note with no layout phrase is B-roll.
        const broll = /b[\s-]?roll|cutaway/i.test(section.heading);
        pointers.push(...found.pointers.map((p) => (broll && !readLayoutPhrase(p.text) ? { ...p, text: `B-roll: ${p.text}` } : p)));
        loosePictures.push(...found.loose);
        continue;
      }
      if (section.kind === "label") {
        const body = section.lines.filter((l) => l.trim());
        if (!body.length) continue;
        const inner = itemsOf(body, false);
        const first: Item = { role: section.role, number: section.number, label: section.heading, body: [], shots: [] };
        // Text under a label heading is that one item (with any shot lines), unless it is itself a list of labelled items.
        if (inner.length > 1 && inner.every((it) => it.role || it.number !== undefined)) items.push(...inner);
        else {
          for (const l of body) {
            if (SHOT_LABEL.test(l)) first.shots.push(l.trim());
            else first.body.push(l.replace(BULLET, "").trim());
          }
          items.push(first);
        }
        continue;
      }
      // Neutral text before any script heading is usually the assistant's preamble.
      if (section.kind === "neutral" && hasScript && !hasMarkers(section.lines)) continue;
      if (section.kind === "neutral" && hasScript && section.heading === "" && sections.indexOf(section) === 0 && !section.lines.some((l) => labelAndRest(l))) continue;
      const markerless = !hasMarkers(section.lines);
      items.push(...itemsOf(section.lines, markerless));
      if (markerless) format = "lines";
    }
    if (skipped.length) unsure.push(`Left out the ${skipped.map((s) => `"${s}"`).join(", ")} part${skipped.length > 1 ? "s" : ""}: ${skipped.length > 1 ? "they are" : "it is"} not lines of the video.`);
  }

  // Build lines.
  const spokenItems = items
    .map((item) => {
      const joined = item.body.join(" ").trim();
      const split = splitSpokenAndShot(joined);
      return { item, spoken: split.spoken, shots: [...split.shots, ...item.shots] };
    })
    .filter((x) => x.spoken || x.shots.length);

  const roles = finishRoles(
    spokenItems.map((x) => x.item),
    unsure,
  );

  // Shot sections pointing at lines.
  const numberIndex = new Map<number, number>();
  let n = 0;
  spokenItems.forEach((x, i) => {
    if (roles[i] === "line") n++;
    numberIndex.set(x.item.number ?? (roles[i] === "line" ? n : -1), i);
  });
  for (const pointer of pointers) {
    const index = pointer.role ? roles.indexOf(pointer.role) : pointer.number !== undefined ? (numberIndex.get(pointer.number) ?? -1) : -1;
    if (index >= 0) spokenItems[index].shots.push(pointer.text);
    else loosePictures.push(pointer.text);
  }
  if (loosePictures.length)
    unsure.push(`${loosePictures.length} shot note${loosePictures.length > 1 ? "s do" : " does"} not say which line ${loosePictures.length > 1 ? "they belong" : "it belongs"} to: ${loosePictures.map((s) => `"${s}"`).join(", ")}.`);

  let suggestedCount = 0;
  const lines = spokenItems.map((x, i) => {
    const reading = readShots(x.shots, defaultLayout);
    const label = labelFor(roles[i], i, roles);
    if (reading.unknown) unsure.push(`${label}: "${reading.unknown}" is not a layout Cobble knows, so it is kept as a note and the line is custom.`);
    if (reading.suggested) suggestedCount++;
    if (!x.spoken) unsure.push(`${label} has a shot but no words; it is a silent shot.`);
    return makePlanLine(
      { role: roles[i], text: x.spoken, layout: reading.layout, shotNote: reading.note, layoutSuggested: reading.suggested },
      lineId(i),
    );
  });
  if (suggestedCount && suggestedCount < lines.length)
    unsure.push(`${suggestedCount} line${suggestedCount > 1 ? "s have" : " has"} no shot, so ${suggestedCount > 1 ? "they use" : "it uses"} “${LAYOUT_NAMES[defaultLayout]}”.`);
  else if (suggestedCount && lines.length) unsure.push(`No shots were given, so every line uses “${LAYOUT_NAMES[defaultLayout]}”.`);
  if (!lines.length) unsure.push("No lines were found. Put each line on its own row, or use the Cobble plan format.");
  return result(lines, lines.length ? format : "empty");
}

/** "Found 6 lines, 6 shots" (shots = lines whose shot was given, not suggested). */
export function describePlanCounts(counts: PlanParseResult["counts"]): string {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  return `Found ${plural(counts.lines, "line")}, ${plural(counts.shots, "shot")}`;
}
