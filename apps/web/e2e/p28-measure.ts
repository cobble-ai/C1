import type { Page } from "@playwright/test";

/**
 * Prompt 28: what a person sees on one screen, counted. Runs in the page, reads only (nothing is clicked, scrolled or
 * changed), and knows nothing about how the screen was opened, so the same numbers can be taken before and after the
 * redesign. "Visible" means: rendered, opacity above 0, inside the window, not clipped away by an ancestor, and not
 * under a dialog's backdrop or another opaque layer.
 */

/**
 * The person's own content: never counted as the app's words. A screen of the redesign can also mark its own with
 * `data-own`. A plan's layout names and labels (Hook, Line 1, Face, screen on top) are the app's words, so they are not
 * in this list.
 */
export const OWN: readonly string[] = [
  "[data-own]", // the redesign's own mark
  // Names of videos and clips
  '[data-testid="row-question"]', // Home: the three questions to answer, beside its 40 words (V16)
  '[data-testid="project-name"]', // Home: a video's name on its card
  '[data-testid="project-stage"]', // Home: what to do next on each of their videos, as many as there are (V16)
  '[data-testid="plan-project-name"]', // Check the plan: the video's name
  '[data-testid="script-title"]', // Plan: the video's name in the top bar
  '[data-testid="script-page-title"]', // Doc view: the video's name on the page
  '[data-testid="script-video"] .name', // Plan's sidebar: the other videos (their stage beside it is the app's)
  ".cb-done-bar h1", // Done: the video's name
  "[data-own-name]",
  '[aria-label="Project name"]', // editor's top bar: the video's name
  '[data-testid="version-name"]', // Versions panel: a saved version's name
  '[data-testid="canvas-title"]', // a view's own title
  // Script, transcript and caption text
  '[data-testid="script-text"]', // Plan: a line of the script
  '[data-testid="script-gaptext"]', // Plan: a line with a gap in it
  '[data-testid="script-gap"]', // Plan: the gap in the line
  '[data-testid^="brief-text-"]:not([data-empty])', // the brief: story, angle, format and hook in their words
  '[data-testid="preview-caption"]', // the placeholder timeline: the line being said
  '[data-testid="preview-prompter"]', // Read it out: the line to read
  '[data-testid="preview-shot-note"]', // the placeholder timeline: their shot note
  '[data-testid="plan-text"]', // Check the plan: a line's words
  '[data-testid="take-line"] .cb-line-text', // Media panel, Lines: a line of the script
  '[data-testid="caption-timeline-item"]', // timeline: a caption
  '[data-testid="source-transcript-words"]', // a clip's transcript
  ".cb-cut-thumb figcaption", // Making the cut: the line under its picture
  // What they said, and what Cobble keeps of it
  ".cb-msg-user", '[data-testid="user-message"]', '[data-testid="message-edit-input"]', // their chat messages
  '[data-testid="chat-history-item"]', // earlier chats, named by their first message
  '[data-testid="saved-line"]', // "Saved:" lines under a chat message
  '[data-testid="knows-line"] > div:first-child', // What Cobble knows: a remembered line
  '[data-testid="style-note"] > span', // Your style: a note in their words
  // Creators and reels
  '[data-testid="buddy-creator"]', '[data-testid="buddy-reel"] a', // Home: a saved creator, a found reel's handle and day
  '[data-testid="studied-reel"] h3', '[data-testid="inspiration-card"] h3', // a studied reel's name
];

/** Inside the person's own content, but the app's words: "You said it in…", and the like. */
export const NOT_OWN: readonly string[] = [
  '[data-testid="knows-line"] small', // What Cobble knows: where and when it was said
];

export interface Rect { x: number; y: number; w: number; h: number }
export interface Action { role: string; name: string; testId: string; disabled: boolean }
export interface Measure {
  /** Words of the app's own a person can read now. */
  words: number;
  /** Words of the person's own content. */
  ownWords: number;
  /** Each counted string, in page order. "…" stands for a piece of it that is the person's own. */
  texts: string[];
  ownTexts: string[];
  small: Array<{ text: string; size: number; selector: string }>;
  contrast: Array<{ text: string; ratio: number; needs: number; color: string; background: string; selector: string }>;
  claude: string[];
  mains: string[];
  mascots: Array<Rect & { overlaps: string[] }>;
  clipped: Array<{ kind: "cut-off" | "overlap"; text: string; with?: string; selector: string }>;
  actions: Action[];
  /** Pages inside the page (a view's sandbox) can't be read from here: how many are in view. */
  frames: number;
}

/**
 * `ownTexts`: what the made-up person wrote, said or named (p28-screens.ts). A string that holds one of them ("You said
 * a user called Carl…") is split: that piece is theirs, the rest is the app's. With file names and @handles this finds
 * own content wherever a redesign puts it, with no selector.
 */
export function measure(page: Page, ownTexts: readonly string[] = [], /** Actions further down a list too, not only the ones in the window. */ scrolled = false): Promise<Measure> {
  return page.evaluate(([ownList, notOwnList, theirs, further]) => {
    const OWN_SELECTOR = ownList.join(", ");
    const NOT_OWN_SELECTOR = notOwnList.join(", ");
    const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const PIECES = new RegExp([
      ...[...theirs].sort((a, b) => b.length - a.length).map((text) => `(?<![\\p{L}\\p{N}])${escape(text)}(?:\\.(?:mp4|mov))?(?![\\p{L}\\p{N}])`),
      "[^\\s/]+\\.(?:mp4|mov|m4v|webm|mkv|mp3|wav|m4a|png|jpe?g)(?![\\p{L}\\p{N}])", // a file name
      "@(?!name\\b)[\\w.]*\\w(?![\\w/])", // a handle; not the "@name" of a hint, not an npm package
    ].join("|"), "giu");
    const LETTER = /\p{L}/u;
    const words = (text: string) => text.split(/\s+/).filter((token) => LETTER.test(token)).length;
    const clean = (text: string) => text.replace(/\s+/g, " ").trim();
    interface Box { left: number; top: number; right: number; bottom: number }
    const meet = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) });
    const real = (b: Box) => b.right - b.left > 2 && b.bottom - b.top > 2;
    const WINDOW: Box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };

    const styles = new Map<Element, CSSStyleDeclaration>();
    const css = (el: Element) => { let s = styles.get(el); if (!s) { s = getComputedStyle(el); styles.set(el, s); } return s; };
    const opacities = new Map<Element, number>();
    const opacity = (el: Element | null): number => {
      if (!el) return 1;
      const known = opacities.get(el);
      if (known !== undefined) return known;
      const value = Number(css(el).opacity) * opacity(el.parentElement);
      opacities.set(el, value);
      return value;
    };
    /** The part of the window an element's content can show in: every ancestor that hides its overflow cuts it. */
    const windows = new Map<Element, Box>();
    const clipOf = (el: Element): Box => {
      const known = windows.get(el);
      if (known) return known;
      const style = css(el);
      const parent = style.position === "fixed" ? null : el.parentElement;
      let box = parent ? clipOf(parent) : WINDOW;
      if (style.overflowX !== "visible" || style.overflowY !== "visible" || (style.clipPath !== "none" && style.clipPath !== "")) {
        const r = el.getBoundingClientRect();
        if (el !== document.documentElement && el !== document.body) box = meet(box, r);
      }
      windows.set(el, box);
      return box;
    };
    const shown = (el: Element) => (el as HTMLElement).checkVisibility?.({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) !== false && opacity(el) > 0.02;

    // Colours, as the browser itself resolves them (oklch, color-mix and names included).
    const dot = document.createElement("canvas");
    dot.width = dot.height = 1;
    const pen = dot.getContext("2d", { willReadFrequently: true })!;
    type Rgba = [number, number, number, number];
    const colours = new Map<string, Rgba>();
    const rgba = (value: string): Rgba => {
      const known = colours.get(value);
      if (known) return known;
      pen.clearRect(0, 0, 1, 1);
      pen.fillStyle = "rgba(0,0,0,0)";
      pen.fillStyle = value;
      pen.fillRect(0, 0, 1, 1);
      const d = pen.getImageData(0, 0, 1, 1).data;
      const out: Rgba = [d[0], d[1], d[2], d[3] / 255];
      colours.set(value, out);
      return out;
    };
    const over = (top: Rgba, under: Rgba): Rgba => {
      const a = top[3] + under[3] * (1 - top[3]);
      if (a === 0) return [0, 0, 0, 0];
      return [0, 1, 2].map((i) => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a).concat(a) as Rgba;
    };
    const light = (c: Rgba) => { const f = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
    const ratio = (a: Rgba, b: Rgba) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const hex = (c: Rgba) => `#${c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

    /** Something drawn over this spot that is not part of the element: a backdrop, a dialog, a popover, a sticky bar. */
    const PICTURE = "img, video, canvas";
    const covers = (el: Element) => {
      if (opacity(el) < 0.35) return false;
      if (el.matches(PICTURE) || el.tagName === "IFRAME") return true;
      const style = css(el);
      return rgba(style.backgroundColor)[3] > 0.35;
    };
    const coveredAt = (el: Element, x: number, y: number): boolean => {
      const stack = document.elementsFromPoint(x, y);
      if (!stack.length) return false;
      // An element that lets the pointer through is not in the list: its nearest ancestor that is stands for it.
      let place = stack.indexOf(el);
      for (let up = el.parentElement; place < 0 && up; up = up.parentElement) place = stack.indexOf(up);
      if (place < 0) return covers(stack[0]) && !stack[0].contains(el);
      return stack.slice(0, place).some((h) => !h.contains(el) && !el.contains(h) && covers(h));
    };
    const covered = (el: Element, b: Box): boolean => {
      const y = (b.top + b.bottom) / 2;
      const w = b.right - b.left;
      return [b.left + 1.5, b.left + w / 2, b.right - 1.5].every((x) => coveredAt(el, x, y));
    };
    const where = (el: Element): string => {
      const tested = el.closest("[data-testid]");
      const cls = [...el.classList].slice(0, 3).join(".");
      return `${tested ? `[${tested.getAttribute("data-testid")}] ` : ""}${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}`;
    };

    interface Seen { el: Element; text: string; boxes: Box[]; own: boolean; kind: "text" | "placeholder" | "value" | "select" | "drawn" }
    const seen: Seen[] = [];
    const visibleBoxes = (el: Element, rects: Iterable<Box>): Box[] => {
      if (!shown(el)) return [];
      const clip = clipOf(el);
      return [...rects].map((r) => meet(r, clip)).filter(real).filter((b) => !covered(el, b));
    };
    const isOwn = (el: Element) => el.closest(OWN_SELECTOR) !== null && el.closest(NOT_OWN_SELECTOR) === null;

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement;
      const text = clean(node.textContent ?? "");
      if (!el || !text || el.closest("script, style, noscript, template, textarea, select, title, option") || (el.closest("details:not([open])") && !el.closest("summary"))) continue;
      range.selectNodeContents(node);
      const boxes = rgba(css(el).color)[3] > 0.02 ? visibleBoxes(el, range.getClientRects()) : [];
      if (boxes.length) seen.push({ el, text, boxes, own: isOwn(el), kind: "text" });
    }
    for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select")) {
      if (["hidden", "file", "checkbox", "radio", "range", "color"].includes(field.type)) continue;
      const boxes = visibleBoxes(field, [field.getBoundingClientRect()]);
      // A field whose words are see-through has them drawn by something else (a script line with a gap in it).
      if (!boxes.length || (field.value && rgba(css(field).color)[3] < 0.02)) continue;
      if (field instanceof HTMLSelectElement) {
        const text = clean(field.selectedOptions[0]?.textContent ?? "");
        if (text) seen.push({ el: field, text, boxes, own: isOwn(field), kind: "select" });
      } else if (["button", "submit", "reset"].includes(field.type)) seen.push({ el: field, text: clean(field.value), boxes, own: false, kind: "text" });
      // What is typed in a field is the person's.
      else if (clean(field.value)) seen.push({ el: field, text: clean(field.value), boxes, own: true, kind: "value" });
      else if (clean(field.placeholder)) seen.push({ el: field, text: clean(field.placeholder), boxes, own: false, kind: "placeholder" });
    }
    // Words a style sheet draws (an empty editable line's hint).
    for (const el of document.querySelectorAll("[data-placeholder], [contenteditable]")) {
      for (const part of ["::before", "::after"]) {
        const style = getComputedStyle(el, part);
        const drawn = /^"(.*)"$/s.exec(style.content)?.[1];
        const boxes = drawn && LETTER.test(drawn) ? visibleBoxes(el, [el.getBoundingClientRect()]) : [];
        if (drawn && boxes.length) seen.push({ el, text: clean(drawn), boxes, own: false, kind: "drawn" });
      }
    }

    const small: Measure["small"] = [];
    const contrast: Measure["contrast"] = [];
    const clipped: Measure["clipped"] = [];
    const cutOff = new Set<Element>();
    for (const item of seen) {
      const { el, text, boxes, kind } = item;
      if (!/[\p{L}\p{N}]/u.test(text)) continue;
      const style = kind === "placeholder" ? getComputedStyle(el, "::placeholder") : css(el);
      const size = parseFloat(css(el).fontSize);
      if (size < 13) small.push({ text: text.slice(0, 80), size: Math.round(size * 10) / 10, selector: where(el) });

      // Contrast, against the nearest opaque background under the words.
      if (!el.closest(':disabled, [aria-disabled="true"], [data-disabled]')) {
        const box = boxes[0];
        const under = document.elementsFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2);
        const from = Math.max(0, under.indexOf(el));
        let ground: Rgba = [0, 0, 0, 0];
        let picture = false;
        let up: Element | null = el;
        while (up && ground[3] < 0.99) {
          const s = css(up);
          if (up !== document.documentElement && s.backgroundImage !== "none") { picture = true; break; }
          ground = over(ground, rgba(s.backgroundColor));
          const here = under.indexOf(up);
          // A picture lying between the words and the ground that would be used.
          if (ground[3] < 0.99 && here >= 0 && under.slice(from, Math.max(from, under.indexOf(up.parentElement ?? up))).some((h) => h.matches(PICTURE))) { picture = true; break; }
          up = up.parentElement;
        }
        if (!picture) {
          if (ground[3] < 0.99) ground = over(ground, [255, 255, 255, 1]);
          const ink = rgba(style.color);
          const seenInk = over([ink[0], ink[1], ink[2], ink[3] * opacity(el) * (kind === "placeholder" ? Number(style.opacity) || 1 : 1)], ground);
          const large = size >= 24 || (size >= 18.66 && Number(css(el).fontWeight) >= 700);
          const needs = large ? 3 : 4.5;
          const value = ratio(seenInk, ground);
          if (value < needs - 0.01) contrast.push({ text: text.slice(0, 80), ratio: Math.round(value * 100) / 100, needs, color: hex(seenInk), background: hex(ground), selector: where(el) });
        }
      }

      if (kind === "text" && !cutOff.has(el)) {
        const s = css(el);
        const hides = (v: string) => v === "hidden" || v === "clip";
        const wide = hides(s.overflowX) && el.scrollWidth > el.clientWidth + 1;
        const tall = hides(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
        const told = s.textOverflow === "ellipsis" || (s.webkitLineClamp !== "none" && s.webkitLineClamp !== "") || el.closest("[title]") !== null;
        if ((wide || tall) && !told) { cutOff.add(el); clipped.push({ kind: "cut-off", text: text.slice(0, 80), selector: where(el) }); }
      }
    }
    // Two pieces of text drawn over each other.
    const lines = seen.filter((item) => item.kind === "text").flatMap((item) => item.boxes.map((box) => ({ item, box })));
    const pairs = new Set<string>();
    for (let i = 0; i < lines.length; i += 1) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const a = lines[i];
        const b = lines[j];
        if (a.item.el === b.item.el || a.item.el.contains(b.item.el) || b.item.el.contains(a.item.el)) continue;
        const both = meet(a.box, b.box);
        const w = both.right - both.left;
        const h = both.bottom - both.top;
        if (w < 4 || h < 4) continue;
        const [x0, y0] = [(both.left + both.right) / 2, (both.top + both.bottom) / 2];
        // A menu over part of a line hides that part: nothing is drawn over anything.
        if (coveredAt(a.item.el, x0, y0) || coveredAt(b.item.el, x0, y0)) continue;
        const area = (x: Box) => (x.right - x.left) * (x.bottom - x.top);
        if ((w * h) / Math.min(area(a.box), area(b.box)) < 0.25) continue;
        const key = `${a.item.text}|${b.item.text}`;
        if (pairs.has(key)) continue;
        pairs.add(key);
        clipped.push({ kind: "overlap", text: a.item.text.slice(0, 80), with: b.item.text.slice(0, 80), selector: `${where(a.item.el)} / ${where(b.item.el)}` });
      }
    }

    // Everything that can be pressed or filled in.
    const nameOf = (el: Element): string => {
      const by = el.getAttribute("aria-labelledby");
      if (by) { const named = clean(by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ")); if (named) return named; }
      const label = clean(el.getAttribute("aria-label") ?? "");
      if (label) return label;
      const field = el as HTMLInputElement;
      if (field.labels?.length) { const named = clean([...field.labels].map((l) => l.textContent ?? "").join(" ")); if (named) return named.slice(0, 120); }
      const inner = el.matches("select, input, textarea") ? "" : clean((el as HTMLElement).innerText ?? el.textContent ?? "");
      if (inner) return inner.slice(0, 120);
      const pictured = [...el.querySelectorAll("img[alt], [aria-label]")].map((p) => p.getAttribute("alt") || p.getAttribute("aria-label") || "").filter(Boolean).join(" ");
      return clean(pictured || el.getAttribute("title") || el.getAttribute("placeholder") || "");
    };
    const roleOf = (el: Element): string => {
      const role = el.getAttribute("role");
      if (role) return role;
      const tag = el.tagName.toLowerCase();
      if (tag === "a") return "link";
      if (tag === "select") return "combobox";
      if (tag === "textarea" || el.hasAttribute("contenteditable")) return "textbox";
      if (tag === "summary") return "button";
      if (tag !== "input") return tag;
      const type = (el as HTMLInputElement).type;
      return ({ checkbox: "checkbox", radio: "radio", range: "slider", button: "button", submit: "button", number: "spinbutton", search: "searchbox" } as Record<string, string>)[type] ?? "textbox";
    };
    const CAN = 'a[href], button, input:not([type="hidden"]):not([type="file"]), select, textarea, summary, [contenteditable]:not([contenteditable="false"]), ' +
      ["button", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "switch", "checkbox", "radio", "slider", "option", "textbox", "combobox", "spinbutton", "treeitem"].map((r) => `[role="${r}"]`).join(", ");
    const controls = [...document.querySelectorAll(CAN)].flatMap((el) => {
      const box = visibleBoxes(el, [el.getBoundingClientRect()])[0];
      return box ? [{ el, box }] : [];
    });
    const offered = further ? [...document.querySelectorAll(CAN)].filter((el) => shown(el) || el.matches("select, input")).map((el) => ({ el })) : controls;
    const actions: Action[] = offered.map(({ el }) => ({
      role: roleOf(el), name: nameOf(el), testId: el.getAttribute("data-testid") ?? "",
      disabled: el.matches(':disabled, [aria-disabled="true"], [data-disabled]'),
    }));

    // Solid orange buttons: the brand accent, whatever name the style sheet has for it.
    const root = getComputedStyle(document.documentElement);
    const oranges = ["#F65A24", ...["--accent", "--brand-accent"].map((name) => root.getPropertyValue(name).trim())]
      .filter((v) => v && CSS.supports("color", v)).map(rgba).filter((c) => c[3] > 0.9 && c[0] > 200 && c[1] > 50 && c[1] < 140 && c[2] < 90);
    const orange = (c: Rgba) => c[3] > 0.9 && oranges.some((o) => Math.abs(o[0] - c[0]) + Math.abs(o[1] - c[1]) + Math.abs(o[2] - c[2]) < 12);
    const mains = controls.filter(({ el }) => orange(rgba(css(el).backgroundColor)) && !el.matches("input, [role=slider], [role=switch]")).map(({ el }) => nameOf(el) || where(el));

    const watched = [
      ...[...document.querySelectorAll('video, canvas[aria-label^="Program frame"]')].map((el) => ({ el, name: el.tagName.toLowerCase() })),
      ...controls.map(({ el }) => ({ el, name: `${roleOf(el)} ${nameOf(el)}`.trim().slice(0, 60) })),
    ];
    const mascots = [...document.querySelectorAll(".cb-mascot, [data-mascot]")].filter((el) => !el.parentElement?.closest(".cb-mascot, [data-mascot]")).flatMap((el) => {
      const r = el.getBoundingClientRect();
      const box = meet(r, clipOf(el));
      if (!shown(el) || !real(box)) return [];
      // It lets the pointer through, so the page can't say where it is in the stack unless it takes it for a moment.
      const before = (el as HTMLElement).style.pointerEvents;
      (el as HTMLElement).style.pointerEvents = "auto";
      const hidden = covered(el, box);
      (el as HTMLElement).style.pointerEvents = before;
      if (hidden) return [];
      const overlaps = watched.filter((other) => !other.el.contains(el) && !el.contains(other.el) && real(meet(r, meet(other.el.getBoundingClientRect(), clipOf(other.el)))) && shown(other.el)).map((other) => other.name);
      return [{ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), overlaps }];
    });

    const texts: string[] = [];
    const mine: string[] = [];
    for (const item of seen) {
      if (item.own) { mine.push(item.text); continue; }
      const theirPieces = item.text.match(PIECES) ?? [];
      mine.push(...theirPieces);
      const rest = theirPieces.length ? clean(item.text.replace(PIECES, " … ")) : item.text;
      // A single letter is an icon (the profile button's initial, a meter's L and R, a key).
      if (LETTER.test(rest) && rest.length > 1) texts.push(rest);
    }
    const count = (list: string[]) => list.reduce((sum, text) => sum + words(text), 0);
    return {
      words: count(texts), ownWords: count(mine), texts, ownTexts: mine,
      small, contrast,
      claude: seen.filter((item) => /claude/i.test(item.text)).map((item) => item.text),
      mains, mascots, clipped, actions,
      frames: [...document.querySelectorAll("iframe")].filter((el) => visibleBoxes(el, [el.getBoundingClientRect()]).length > 0).length,
    };
  }, [[...OWN], [...NOT_OWN], [...ownTexts], scrolled] as const);
}
