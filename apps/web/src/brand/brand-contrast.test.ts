import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * WCAG contrast for the brand v2 token pairs (docs/brand/brand.md section 2, prompt 15). The colours are read from
 * docs/brand/tokens.css and src/brand/app-tokens.css, so a change to either file is caught here.
 * Targets: main text 12–16:1 ("about 16:1" on bg, so up to 17), secondary text at least 7:1 on bg, small labels and
 * anything else people read at least 4.5:1, and never white on orange.
 */
const here = dirname(fileURLToPath(import.meta.url));
const tokensCss = readFileSync(join(here, "../../../../docs/brand/tokens.css"), "utf8");
const appCss = readFileSync(join(here, "app-tokens.css"), "utf8");

function token(name: string): string {
  const match = (tokensCss + appCss).match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\b`));
  if (!match) throw new Error(`token --${name} not found`);
  return match[1].toLowerCase();
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const channel = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const luminance = (hex: string) => { const [r, g, b] = rgb(hex); return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b); };
const ratio = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

const bg = token("bg");
const s1 = token("surface-1");
const s2 = token("surface-2");
const text = token("text");
const muted = token("text-muted");
const accent = token("accent");
const onAccent = token("on-accent");
const bone = token("bone");
const ink = token("ink");
const danger = token("danger");

/** [foreground, background, minimum, maximum, where] */
const PAIRS: Array<[string, string, number, number, string]> = [
  [text, bg, 12, 17, "main text on the page"],
  [text, s1, 12, 17, "main text on a panel"],
  [text, s2, 12, 17, "main text on a raised card or hover"],
  [muted, bg, 7, 21, "secondary text on the page"],
  [muted, s1, 4.5, 21, "small labels on a panel"],
  [muted, s2, 4.5, 21, "small labels on a raised card"],
  [onAccent, accent, 4.5, 21, "text on the main button"],
  [accent, bg, 4.5, 21, "orange labels, timecodes and ticks on the page"],
  [accent, s1, 4.5, 21, "orange timecodes on a panel (plan doc)"],
  [accent, s2, 4.5, 21, "orange labels on a raised card"],
  [bone, bg, 12, 21, "display headlines in bone"],
  [ink, bone, 4.5, 21, "mascot face on its body"],
  [danger, bg, 4.5, 21, "error text on the page"],
  [danger, s1, 4.5, 21, "error text on a panel"],
  [danger, s2, 4.5, 21, "error text on a raised card"],
  [onAccent, danger, 4.5, 21, "text on a destructive button"],
];

describe("brand v2 contrast", () => {
  it("reads the brand palette", () => {
    expect([bg, s1, s2, text, muted, accent, onAccent, bone]).toEqual(["#121110", "#1a1817", "#232120", "#f3efea", "#a39e98", "#f65a24", "#121110", "#eae0cc"]);
  });

  for (const [fg, back, min, max, where] of PAIRS) {
    it(`${fg} on ${back} is ${min}:1 or more (${where})`, () => {
      const r = ratio(fg, back);
      expect(r).toBeGreaterThanOrEqual(min);
      expect(r).toBeLessThanOrEqual(max);
    });
  }

  it("never puts white on orange: on-accent is dark", () => {
    expect(luminance(onAccent)).toBeLessThan(luminance(accent));
  });
});
