import { MADE_FONTS, PLAIN_MADE_INFO, TASTE_FACE, type CodeOverlay, type MadeInfo } from "@openreel/core";

/**
 * Fonts for made clips. The sandbox cannot load anything, so the editor hands it the bundled font itself, as a data
 * URL inside the SVG's own style sheet, together with each character's width (the clip's code has nothing to measure
 * with). Only the families in MADE_FONTS are used, all bundled and under the Open Font License.
 */
interface Face { url: string; weight: string; ranges: Array<[number, number]> | null }
export interface MadeSetup { info: MadeInfo; fontCss: string }

const FALLBACK = TASTE_FACE;
const HEAVY = 700;
const NORMAL = 600;
/** Characters the templates add themselves: figures, signs and quotes. */
const ALWAYS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("") + "…−“”—•";

let faces: Map<string, Face[]> | null = null;
const files = new Map<string, Promise<string>>();
const ready = new Map<string, Promise<MadeSetup>>();

function rangesOf(text: string): Array<[number, number]> | null {
  const found = [...text.matchAll(/U\+([\da-f?]+)(?:-([\da-f]+))?/gi)].map((m): [number, number] => [parseInt(m[1].replace(/\?/g, "0"), 16), parseInt(m[2] ?? m[1].replace(/\?/g, "f"), 16)]);
  return found.length ? found : null;
}

function readFaces(): Map<string, Face[]> {
  if (faces?.size) return faces;
  const out = new Map<string, Face[]>();
  for (const sheet of [...document.styleSheets]) {
    let rules: CSSRule[] = [];
    try { rules = [...sheet.cssRules]; } catch { continue; }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const family = rule.style.getPropertyValue("font-family").replace(/["']/g, "").trim();
      if (!(MADE_FONTS as readonly string[]).includes(family) || rule.style.getPropertyValue("font-style") === "italic") continue;
      const url = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
      if (!url) continue;
      const list = out.get(family) ?? [];
      list.push({ url: new URL(url, sheet.href ?? document.baseURI).href, weight: rule.style.getPropertyValue("font-weight") || "400", ranges: rangesOf(rule.style.getPropertyValue("unicode-range")) });
      out.set(family, list);
    }
  }
  faces = out;
  return out;
}

const closest = (weights: number[], wanted: number) => weights.reduce((best, weight) => (Math.abs(weight - wanted) < Math.abs(best - wanted) ? weight : best), weights[0] ?? 400);

function fileText(url: string): Promise<string> {
  let file = files.get(url);
  if (!file) {
    file = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error(`The font could not be read (${response.status}).`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return btoa(text);
    });
    file.catch(() => files.delete(url));
    files.set(url, file);
  }
  return file;
}

export const madeFont = (value: unknown): string => ((MADE_FONTS as readonly unknown[]).includes(value) ? String(value) : FALLBACK);

async function load(family: string, characters: string): Promise<{ css: string; widths: Record<string, number>; heavy: number; normal: number }> {
  const all = readFaces().get(family) ?? [];
  const weights = [...new Set(all.map((face) => Number(face.weight)).filter(Number.isFinite))];
  const heavy = closest(weights, HEAVY);
  const normal = closest(weights, NORMAL);
  const points = [...characters].map((c) => c.codePointAt(0)!);
  const used = all.filter((face) => (Number(face.weight) === heavy || Number(face.weight) === normal) && (!face.ranges || points.some((p) => face.ranges!.some(([a, b]) => p >= a && p <= b))));
  const css = await Promise.all(used.map(async (face) => `@font-face{font-family:"${family}";font-weight:${face.weight};src:url(data:font/woff2;base64,${await fileText(face.url)}) format("woff2");}`));
  await document.fonts.load(`${heavy} 100px "${family}"`, characters).catch(() => []);
  const pen = document.createElement("canvas").getContext("2d");
  const widths: Record<string, number> = {};
  if (pen) {
    pen.font = `${heavy} 100px "${family}", sans-serif`;
    // A little over, so kerning and rounding never push a line past its box.
    for (const c of characters) widths[c] = Math.round(pen.measureText(c).width * 10.1) / 1000;
  }
  return { css: css.join(""), widths, heavy, normal };
}

/** What the sandbox needs to draw a made clip. Older motion overlays get nothing extra, so they draw as they always did. */
export async function madeSetup(overlay: Pick<CodeOverlay, "made" | "params" | "code" | "duration">, fps: number): Promise<Partial<MadeSetup>> {
  if (!overlay.made) return {};
  const family = madeFont(overlay.params?.font);
  const characters = [...new Set(ALWAYS + Object.values(overlay.params ?? {}).flat().join("") + overlay.code)].filter((c) => c >= " ").sort().join("");
  const key = `${family}|${characters}`;
  let font = ready.get(key) as Promise<MadeSetup> | undefined;
  if (!font) {
    font = load(family, characters).then(({ css, widths, heavy, normal }) => ({ fontCss: css, info: { ...PLAIN_MADE_INFO, widths, heavy, normal, font: `"${family}", sans-serif` } }));
    font.catch(() => ready.delete(key));
    if (ready.size > 60) ready.delete(ready.keys().next().value!);
    ready.set(key, font);
  }
  const { info, fontCss } = await font;
  return { fontCss, info: { ...info, duration: overlay.duration, fps } };
}
