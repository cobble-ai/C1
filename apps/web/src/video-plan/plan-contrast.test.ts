import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Text contrast on the plan screens (prompt 11, part 9): every text colour the Script, Plan, Making the cut and editor
 * plan pieces use, against every background it sits on, is at least 4.5:1 (WCAG AA for body text). The colours are
 * read from the app's own tokens (index.css, shell.css), so a change to the palette is caught here; the few colours
 * those files hard-code (status colours) are listed below with where they are used.
 */
const here = dirname(fileURLToPath(import.meta.url));
const read = (path: string) => readFileSync(join(here, path), "utf8");

/** `--name: #rrggbb;` inside the first block of a file that declares it. */
function token(css: string, name: string): string {
  const match = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\b`));
  if (!match) throw new Error(`token --${name} not found`);
  return match[1].toLowerCase();
}

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const toHex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
const channel = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = (hex: string) => { const [r, g, b] = rgb(hex); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b); };
const ratio = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** `top` drawn at `alpha` over `under` (an element with opacity < 1). */
const blend = (top: string, under: string, alpha: number) => toHex(rgb(top).map((v, i) => v * alpha + rgb(under)[i] * (1 - alpha)));

const index = read("../index.css");
const shell = read("../components/editor/shell/shell.css");
const bg = token(index, "bg");
const bg1 = token(index, "bg-1");
const bg2 = token(index, "bg-2");
const elev = token(index, "bg-elev");
const selected = token(index, "selected");
const fg = token(index, "fg");
const fg2 = token(index, "fg-2");
const accent = token(index, "accent");
const accentFg = token(index, "accent-fg");
const gutter = token(shell, "cb-gutter");
// Colours the plan files hard-code: tailwind amber-300 and red-300 (Plan screen status words), status warning and
// error fills with dark text (plan tab marks, plan row segments, top bar count), the error red (Making the cut,
// check panel), the script warning yellow.
const AMBER_300 = "#fcd34d";
const RED_300 = "#fca5a5";
const WARNING = "#eab308";
const ERROR = "#ef4444";
const ERROR_TEXT = "#ff6b63";
const SCRIPT_WARN = "#e8c15a";
const DARK_TEXT = "#111111";

/** [text colour, background, where it is used] */
const PAIRS: Array<[string, string, string]> = [
  [fg, bg, "body text on the page (Plan screen, Making the cut)"],
  [fg, bg1, "text on a panel (Script cards, check panel, picker)"],
  [fg, gutter, "Script screen background"],
  [fg, bg2, "text on a button, a select, a hover row"],
  [fg, elev, "text on a check card"],
  [fg, selected, "the selected Plan tab line"],
  [fg2, bg, "muted text on the page (counts, hints, step pills)"],
  [fg2, bg1, "muted text on a panel (Script rules, labels, placeholders)"],
  [fg2, gutter, "muted text on the Script screen background"],
  [fg2, bg2, "muted text on a button or a hovered row"],
  [fg2, elev, "'Plan:' and 'Cut:' labels on a check card"],
  [fg2, selected, "muted text in the selected Plan tab line"],
  [accent, bg, "links and 'Improve the draft' (text-accent)"],
  [accentFg, accent, "text on a primary button"],
  [DARK_TEXT, WARNING, "marks, plan row segments, top bar count on the warning fill"],
  [DARK_TEXT, ERROR, "marks and plan row segments on the error fill"],
  [AMBER_300, bg, "'Pick one' and 'Pick the picture' on the Plan screen"],
  [RED_300, bg, "'Missing' on the Plan screen"],
  [ERROR_TEXT, bg, "errors on Making the cut and the check panel"],
  [ERROR_TEXT, bg1, "errors on the check panel"],
  [SCRIPT_WARN, bg1, "the warning under a Script line"],
  [SCRIPT_WARN, gutter, "the warning when the card sits on the gutter"],
];

describe("plan screens contrast", () => {
  it("reads the palette", () => {
    expect([bg, bg2, fg, fg2, accent]).toEqual(["#18181a", "#222225", "#ececec", "#9a9a9f", "#ececec"]);
  });

  for (const [text, background, where] of PAIRS) {
    it(`${text} on ${background} is at least 4.5:1 (${where})`, () => {
      expect(ratio(text, background)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("keeps muted text readable where an element is faded", () => {
    // An answered Script question (opacity .7) and an info or kept check card (opacity .85).
    expect(ratio(blend(fg, bg1, 0.7), blend(bg1, bg1, 0.7))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(blend(fg, bg1, 0.7), bg1)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(blend(fg2, bg1, 0.85), blend(elev, bg1, 0.85))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(blend(fg, bg1, 0.85), blend(elev, bg1, 0.85))).toBeGreaterThanOrEqual(4.5);
  });

  it("prints the ratios it checked", () => {
    const rows = PAIRS.map(([text, background, where]) => `${ratio(text, background).toFixed(2)}  ${text} on ${background}  ${where}`);
    // eslint-disable-next-line no-console
    console.info(`\n${rows.join("\n")}`);
    expect(rows.length).toBeGreaterThan(15);
  });
});
