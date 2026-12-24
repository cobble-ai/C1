import type { MadeField, OverlayParam } from "./code-overlay";
import { MADE_PLACES } from "./made-kit";

/**
 * The ten made-clip templates (prompt 27). Each is a code overlay drawn with the kit (made-kit.ts), its settings
 * named as plain fields, so the Edit panel, the agent and a clip Claude wrote itself all work the same way.
 * White on dark by default, never Cobble's own orange (design rule C10); a video's caption style replaces the look.
 */
export interface MadeTemplate {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  /** Default length in seconds. */
  readonly seconds: number;
  /** Shows figures, which must come from the person or from Cobble's own measurements. */
  readonly numbers?: boolean;
  /** Goes after the last clip unless a start is given. */
  readonly atEnd?: boolean;
  readonly fields: readonly MadeField[];
  readonly params: Readonly<Record<string, OverlayParam>>;
  readonly code: string;
}

const field = (key: string, label: string, type: MadeField["type"], more: Partial<MadeField> = {}): MadeField => ({ key, label, type, ...more });

const PLACE = field("place", "Place", "choice", { options: [...MADE_PLACES] });
const REGION: MadeField[] = [
  field("x", "Left", "number", { min: 0, max: 1, step: 0.01 }),
  field("y", "Top", "number", { min: 0, max: 1, step: 0.01 }),
  field("w", "Width", "number", { min: 0.02, max: 1, step: 0.01 }),
  field("h", "Height", "number", { min: 0.02, max: 1, step: 0.01 }),
];
/** Every made clip has these, whoever wrote it. */
export const MADE_LOOK_FIELDS: readonly MadeField[] = [
  field("color", "Text colour", "color"),
  field("accent", "Accent colour", "color"),
  field("background", "Background", "choice", { options: ["none", "card", "solid"] }),
  field("backgroundColor", "Background colour", "color"),
  field("font", "Font", "font"),
  field("speed", "Speed", "number", { min: 0.1, max: 10, step: 0.1 }),
  field("opacity", "Opacity", "number", { min: 0, max: 1, step: 0.05 }),
  PLACE,
  field("align", "Line up", "choice", { options: ["auto", "left", "center", "right"] }),
];
export const MADE_LOOK: Readonly<Record<string, OverlayParam>> = { color: "#FFFFFF", accent: "#FFFFFF", background: "none", backgroundColor: "#101010", font: "Inter", speed: 1, opacity: 1, place: "lower third", align: "auto" };

const make = (id: string, name: string, description: string, seconds: number, fields: MadeField[], params: Record<string, OverlayParam>, body: string, more: Partial<MadeTemplate> = {}): MadeTemplate => ({
  id, name, description, seconds, fields: [...fields, ...MADE_LOOK_FIELDS], params: { ...MADE_LOOK, ...params }, code: `function (t, params, size, kit) {\n${body}\n}`, ...more,
});

/** The card's outline round everything drawn: shared by the text templates. */
const boundsOf = `  function bounds(w, y, h) { var x = kit.align === 'left' ? a.x : kit.align === 'right' ? a.x + a.w - w : a.x + (a.w - w) / 2; return { x: x, y: y, w: w, h: h }; }`;

/** Shared by the two charts: the title, the scale and the axis of a list of points. */
const chartHead = `  var a = kit.inner, u = kit.u, pts = kit.points(params.points).slice(0, 12), n = pts.length;
  var title = params.title ? kit.fit(params.title, a.w, a.h * 0.24, 76 * u, 40 * u) : { lines: [], height: 0 };
  var labels = 40 * u, top = a.y + title.height + (title.height ? 32 * u : 0) + 64 * u, bottom = a.y + a.h - labels * 1.5;
  if (bottom < top + 60 * u) top = Math.min(top, bottom - 60 * u);
  var low = 0, high = 0, places = 0;
  pts.forEach(function (p) { low = Math.min(low, p.value); high = Math.max(high, p.value); places = Math.max(places, kit.decimalsOf(p.value)); });
  if (high === low) high = low + 1;
  function yOf(v) { return bottom - (v - low) / (high - low) * (bottom - top); }
  function say(v) { return (params.prefix || '') + kit.format(v, places) + (params.suffix || ''); }
  function small(text, w, px) { var s = px; while (s > 26 * u && kit.width(text, s) > w) s *= 0.94; if (kit.width(text, s) > w && kit.width(String(text).split(/\\s+/).pop(), 32 * u) <= w) { text = String(text).split(/\\s+/).pop(); s = px; while (s > 26 * u && kit.width(text, s) > w) s *= 0.94; } var body = text; while (body.length > 1 && kit.width(body, s) > w) body = body.slice(0, -1); return { px: s, body: body === text ? body : body.slice(0, -1) + '\\u2026' }; }
  var out = kit.lines(title, a, a.y, { align: 'left', opacity: kit.ease(0, 0.3) });
  if (!n) return kit.svg(out + kit.lines(kit.fit('No numbers yet', a.w, a.h / 2, 56 * u, 40 * u), a, a.y + a.h / 2, {}), a, {});`;

export const MADE_TEMPLATES: readonly MadeTemplate[] = [
  make("title-card", "Title card", "A short title in large letters, with a smaller line under it if wanted. Over the footage by default; place full with a solid background makes it a card of its own.", 2.5,
    [field("text", "Title", "text"), field("subtitle", "Smaller line", "text")],
    { text: "Your title", subtitle: "" },
    `  var a = kit.inner, u = kit.u;
${boundsOf}
  var sub = params.subtitle ? kit.fit(params.subtitle, a.w, a.h * 0.3, 60 * u, 40 * u) : { lines: [], height: 0, width: 0 };
  var gap = sub.height ? 20 * u : 0;
  var main = kit.fit(params.text || '', a.w, a.h - sub.height - gap, 190 * u, 44 * u, 1.04);
  var total = main.height + gap + sub.height, y = kit.topOf(total), p = kit.ease(0, 0.35);
  return kit.svg(kit.lines(main, a, y + (1 - p) * 40 * u, { opacity: p }) + kit.lines(sub, a, y + main.height + gap, { light: true, opacity: kit.ease(0.2, 0.3) }), bounds(Math.max(main.width, sub.width), y, total));`),

  make("lower-third", "Name and role", "Who is speaking: a name and a role, low on the picture.", 4,
    [field("name", "Name", "text"), field("role", "Role", "text")],
    { name: "Name", role: "", background: "card" },
    `  var a = kit.inner, u = kit.u, bar = 10 * u, side = 28 * u, r = { x: a.x + side, y: a.y, w: a.w - side, h: a.h };
  var role = params.role ? kit.fit(params.role, r.w, r.h * 0.4, 48 * u, 36 * u) : { lines: [], height: 0, width: 0 };
  var name = kit.fit(params.name || '', r.w, r.h - role.height, 84 * u, 44 * u, 1.1);
  var total = name.height + role.height, wide = Math.max(name.width, role.width), y = kit.topOf(total), p = kit.ease(0, 0.3);
  var x = kit.align === 'right' ? a.x + a.w - wide - side : kit.align === 'center' ? a.x + (a.w - wide - side) / 2 : a.x;
  var area = { x: x + side, y: y, w: wide, h: total };
  return kit.svg(kit.rect(x, y + total * (1 - p) / 2, bar, total * p, { fill: kit.accent, radius: bar / 2 }) + kit.lines(name, area, y, { align: 'left', opacity: p }) + kit.lines(role, area, y + name.height, { align: 'left', light: true, opacity: kit.ease(0.12, 0.3) }), { x: x, y: y, w: wide + side, h: total });`),

  make("big-number", "Big number", "One number that counts up, with what it is under it.", 3,
    [field("value", "Number", "number"), field("from", "Counts from", "number"), field("prefix", "Before it", "text"), field("suffix", "After it", "text"), field("label", "What it is", "text"), field("countSeconds", "Counts for (seconds)", "number", { min: 0.1, max: 20, step: 0.1 })],
    { value: 0, from: 0, prefix: "", suffix: "", label: "", countSeconds: 1.2 },
    `  var a = kit.inner, u = kit.u;
${boundsOf}
  var value = kit.num(params.value, 0), from = kit.num(params.from, 0), places = Math.max(kit.decimalsOf(value), kit.decimalsOf(from));
  function say(v) { return (params.prefix || '') + kit.format(v, places) + (params.suffix || ''); }
  var p = kit.ease(0, Math.max(0.05, kit.num(params.countSeconds, 1.2))), now = p >= 1 ? value : from + (value - from) * p;
  var label = params.label ? kit.fit(params.label, a.w, a.h * 0.36, 68 * u, 40 * u) : { lines: [], height: 0, width: 0 };
  var full = say(value).length >= say(from).length ? say(value) : say(from), px = 280 * u, room = a.h - label.height;
  while (px > 48 * u && (kit.width(full, px) > a.w || px * 1.04 > room)) px *= 0.95;
  var total = px * 1.04 + label.height, y = kit.topOf(total), wide = Math.max(kit.width(full, px), label.width);
  var x = kit.align === 'left' ? a.x : kit.align === 'right' ? a.x + a.w : a.x + a.w / 2, anchor = kit.align === 'left' ? 'start' : kit.align === 'right' ? 'end' : 'middle';
  return kit.svg(kit.text(x, y + px * 0.86, px, say(now), { color: kit.accent, anchor: anchor, opacity: kit.linear(0, 0.12) }) + kit.lines(label, a, y + px * 1.04, { opacity: kit.ease(0.15, 0.3) }), bounds(wide, y, total));`,
    { numbers: true }),

  make("bar-chart", "Bar chart", "Bars side by side that grow, each with its number and name.", 4,
    [field("title", "Title", "text"), field("points", "Bars (name: number, one a line)", "lines"), field("prefix", "Before each number", "text"), field("suffix", "After each number", "text")],
    { title: "", points: [], prefix: "", suffix: "", place: "lower half", background: "card" },
    `${chartHead}
  var slot = a.w / n, w = Math.min(slot * 0.66, 200 * u), zero = yOf(0);
  pts.forEach(function (p, i) {
    var g = kit.ease(0.15 + i * 0.08, 0.6), y = yOf(p.value * g), x = a.x + slot * i + (slot - w) / 2, mid = x + w / 2;
    var name = small(p.label, slot * 0.94, labels), value = small(say(p.value), slot * 0.98, 52 * u);
    out += kit.rect(x, Math.min(y, zero), w, Math.max(3 * u, Math.abs(zero - y)), { fill: kit.accent, radius: 10 * u });
    out += kit.text(mid, Math.min(y, zero) - 16 * u, value.px, value.body, { anchor: 'middle', opacity: g });
    out += kit.text(mid, a.y + a.h - labels * 0.3, name.px, name.body, { anchor: 'middle', light: true, opacity: kit.ease(0, 0.3) });
  });
  return kit.svg(out + kit.rect(a.x, zero - 1.5 * u, a.w, 3 * u, { opacity: 0.5 }), a);`,
    { numbers: true }),

  make("line-chart", "Line chart", "One line that draws itself from left to right: growth over time. Only the points given are marked.", 4,
    [field("title", "Title", "text"), field("points", "Points (when: number, one a line)", "lines"), field("prefix", "Before each number", "text"), field("suffix", "After each number", "text"), field("drawSeconds", "Draws for (seconds)", "number", { min: 0.1, max: 20, step: 0.1 })],
    { title: "", points: [], prefix: "", suffix: "", drawSeconds: 1.6, place: "lower half", background: "card" },
    `${chartHead}
  var side = Math.min(a.w * 0.12, 90 * u), step = n > 1 ? (a.w - 2 * side) / (n - 1) : 0;
  var xy = pts.map(function (p, i) { return { x: n > 1 ? a.x + side + step * i : a.x + a.w / 2, y: yOf(p.value) }; });
  var p = kit.ease(0.2, Math.max(0.05, kit.num(params.drawSeconds, 1.6))) * Math.max(0, n - 1), seg = Math.min(n - 1, Math.floor(p)), rest = p - seg;
  var path = 'M' + xy[0].x.toFixed(1) + ' ' + xy[0].y.toFixed(1), end = xy[0];
  for (var i = 1; i <= seg; i += 1) { path += 'L' + xy[i].x.toFixed(1) + ' ' + xy[i].y.toFixed(1); end = xy[i]; }
  if (rest > 0 && seg + 1 < n) { end = { x: xy[seg].x + (xy[seg + 1].x - xy[seg].x) * rest, y: xy[seg].y + (xy[seg + 1].y - xy[seg].y) * rest }; path += 'L' + end.x.toFixed(1) + ' ' + end.y.toFixed(1); }
  out += kit.rect(a.x, yOf(0) - 1.5 * u, a.w, 3 * u, { opacity: 0.4 });
  if (n > 1) out += '<path d="' + path + 'L' + end.x.toFixed(1) + ' ' + yOf(0).toFixed(1) + 'L' + xy[0].x.toFixed(1) + ' ' + yOf(0).toFixed(1) + 'Z" fill="' + kit.esc(kit.accent) + '" fill-opacity="0.18"/><path d="' + path + '" fill="none" stroke="' + kit.esc(kit.accent) + '" stroke-width="' + (10 * u).toFixed(2) + '" stroke-linejoin="round" stroke-linecap="round"/>';
  var every = Math.ceil(n / 6);
  pts.forEach(function (point, k) {
    var here = kit.linear(0.2 + (n > 1 ? k / n : 0) * 0.8, 0.2), reached = n < 2 || p >= k - 0.02, ends = k === 0 || k === n - 1;
    var anchor = n < 2 ? 'middle' : k === 0 ? 'start' : k === n - 1 ? 'end' : 'middle', edge = n < 2 ? xy[k].x : k === 0 ? a.x : k === n - 1 ? a.x + a.w : xy[k].x;
    if (reached) out += '<circle cx="' + xy[k].x.toFixed(1) + '" cy="' + xy[k].y.toFixed(1) + '" r="' + ((ends ? 15 : 10) * u).toFixed(1) + '" fill="' + kit.esc(kit.accent) + '"/>';
    if (reached && (ends || n <= 5)) { var v = small(say(point.value), ends ? a.w * 0.4 : step * 0.9, (k === n - 1 ? 72 : 52) * u); out += kit.text(n > 1 && ends ? edge : xy[k].x, xy[k].y + (point.value < 0 ? v.px + 12 * u : -28 * u), v.px, v.body, { anchor: anchor, opacity: here }); }
    if (ends || (k % every === 0 && n - 1 - k >= every)) { var name = small(point.label, ends ? a.w * 0.4 : step * every * 0.9, labels); out += kit.text(edge, a.y + a.h - labels * 0.3, name.px, name.body, { anchor: anchor, light: true, opacity: kit.ease(0, 0.3) }); }
  });
  return kit.svg(out, a);`,
    { numbers: true }),

  make("building-list", "List that builds", "Short lines that arrive one after the other.", 5,
    [field("title", "Title", "text"), field("items", "Lines (one a line)", "lines"), field("every", "Seconds between lines", "number", { min: 0.05, max: 20, step: 0.1 }), field("marks", "Marks", "choice", { options: ["numbers", "ticks", "dots", "none"] })],
    { title: "", items: ["First", "Second", "Third"], every: 0.7, marks: "numbers", place: "lower half", background: "card" },
    `  var a = kit.inner, u = kit.u, items = (Array.isArray(params.items) ? params.items : String(params.items || '').split('\\n')).filter(Boolean).slice(0, 10), n = Math.max(1, items.length);
  var title = params.title ? kit.fit(params.title, a.w, a.h * 0.26, 80 * u, 44 * u) : { lines: [], height: 0, width: 0 }, gap = title.height ? 24 * u : 0;
  var px = 68 * u, fits, sum, mark = params.marks === 'none' ? 0 : 1.35;
  for (;;) {
    fits = items.map(function (item) { return kit.fit(item, a.w - px * mark, 1e6, px, px, 1.12); });
    sum = fits.reduce(function (total, f) { return total + f.height + px * 0.36; }, 0) - px * 0.36;
    if (title.height + gap + sum <= a.h || px <= 26 * u) break;
    px *= 0.94;
  }
  var wide = Math.max.apply(null, [title.width].concat(fits.map(function (f) { return f.width + px * mark; }))), total = Math.min(a.h, title.height + gap + Math.max(0, sum)), y = kit.topOf(total);
  var x = kit.align === 'right' ? a.x + a.w - wide : kit.align === 'left' ? a.x : a.x + (a.w - wide) / 2, area = { x: x + px * mark, y: y, w: wide, h: total };
  var out = kit.lines(title, { x: x, y: y, w: wide, h: total }, y, { align: 'left', opacity: kit.ease(0, 0.3) }), at = y + title.height + gap, every = Math.max(0.05, kit.num(params.every, 0.7));
  fits.forEach(function (f, i) {
    if (at + f.height > a.y + a.h + px * 0.3) return;
    var p = kit.ease(0.1 + i * every, 0.3), base = at + px * 0.86, dx = (1 - p) * -24 * u;
    if (p > 0) {
      if (params.marks === 'ticks') out += '<path d="M' + (x + px * 0.1 + dx) + ' ' + (base - px * 0.3) + 'l' + px * 0.24 + ' ' + px * 0.24 + 'l' + px * 0.44 + ' ' + -px * 0.5 + '" fill="none" stroke="' + kit.esc(kit.accent) + '" stroke-opacity="' + p + '" stroke-width="' + px * 0.14 + '" stroke-linecap="round" stroke-linejoin="round"/>';
      else if (params.marks === 'dots') out += '<circle cx="' + (x + px * 0.35 + dx) + '" cy="' + (base - px * 0.32) + '" r="' + px * 0.16 + '" fill="' + kit.esc(kit.accent) + '" fill-opacity="' + p + '"/>';
      else if (params.marks !== 'none') out += kit.text(x + dx, base, px, String(i + 1), { color: kit.accent, opacity: p });
      out += kit.lines(f, { x: area.x + dx, y: at, w: area.w, h: f.height }, at, { align: 'left', opacity: p });
    }
    at += f.height + px * 0.36;
  });
  return kit.svg(out, { x: x, y: y, w: wide, h: total });`),

  make("quote", "Quote or message", "Someone's words, as a quote or as a text message on a phone.", 4,
    [field("text", "Words", "text"), field("name", "Who said it", "text"), field("look", "Looks like", "choice", { options: ["quote", "message"] })],
    { text: "Their words", name: "", look: "quote", place: "lower half", background: "card" },
    `  var a = kit.inner, u = kit.u, message = params.look === 'message', p = kit.ease(0, 0.35);
  if (message) {
    var m = 40 * u, who = params.name ? kit.fit(params.name, a.w * 0.9, 60 * u, 40 * u, 32 * u) : { lines: [], height: 0, width: 0 };
    var body = kit.fit(params.text || '', a.w * 0.86 - 2 * m, a.h - who.height - 2 * m, 76 * u, 40 * u, 1.2);
    var w = body.width + 2 * m, h = body.height + 2 * m * 0.8, all = who.height + h, y = kit.topOf(all), wide = Math.max(w, who.width);
    var x = kit.align === 'right' ? a.x + a.w - wide : kit.align === 'left' ? a.x : a.x + (a.w - wide) / 2, area = { x: x, y: y, w: wide, h: all }, rise = (1 - p) * 30 * u;
    return kit.svg(kit.lines(who, { x: x + m * 0.4, y: y, w: wide, h: all }, y, { align: 'left', light: true, opacity: p }) + '<g opacity="' + p.toFixed(2) + '" transform="translate(0 ' + rise.toFixed(1) + ')">' + kit.rect(x, y + who.height, w, h, { fill: '#F1F1F3', radius: 44 * u }) + kit.lines(body, { x: x + m, y: y, w: body.width, h: h }, y + who.height + m * 0.8, { align: 'left', light: true, color: '#111111' }) + '</g>', null);
  }
  var by = params.name ? kit.fit('\\u2014 ' + params.name, a.w, 70 * u, 48 * u, 36 * u) : { lines: [], height: 0, width: 0 }, gap = by.height ? 24 * u : 0;
  var words = kit.fit('\\u201c' + (params.text || '') + '\\u201d', a.w, a.h - by.height - gap, 110 * u, 40 * u, 1.14), total = words.height + gap + by.height, top = kit.topOf(total);
  var wideQ = Math.max(words.width, by.width), xQ = kit.align === 'right' ? a.x + a.w - wideQ : kit.align === 'left' ? a.x : a.x + (a.w - wideQ) / 2, areaQ = { x: xQ, y: top, w: wideQ, h: total };
  return kit.svg(kit.lines(words, areaQ, top, { align: 'left', each: function (i) { return { opacity: kit.ease(i * 0.12, 0.3) }; } }) + kit.lines(by, areaQ, top + words.height + gap, { align: 'left', light: true, color: kit.accent, opacity: kit.ease(0.35, 0.3) }), areaQ);`),

  make("highlight-box", "Highlight box", "A box drawn round one part of the picture, the rest dimmed. Set the part with x, y, w and h, or drag it in the Edit panel. Give moveTo to follow something that moves.", 3,
    [field("label", "Label", "text"), field("dim", "Dim the rest", "number", { min: 0, max: 1, step: 0.05 }), field("thickness", "Line", "number", { min: 1, max: 40, step: 1 }), ...REGION, field("moveTo", "Moves to (seconds: left, top, width, height)", "lines")],
    { label: "", dim: 0.45, thickness: 10, place: "region", x: 0.15, y: 0.4, w: 0.7, h: 0.2, moveTo: [], accent: "#FFFFFF" },
    `  var u = kit.u, stops = [{ at: 0, r: [kit.num(params.x, 0.15), kit.num(params.y, 0.4), kit.num(params.w, 0.7), kit.num(params.h, 0.2)] }];
  (Array.isArray(params.moveTo) ? params.moveTo : []).forEach(function (row) { var n = String(row).split(/[:,]/).map(Number); if (n.length === 5 && n.every(isFinite)) stops.push({ at: n[0], r: n.slice(1) }); });
  stops.sort(function (p, q) { return p.at - q.at; });
  var now = stops[0].r;
  for (var i = 1; i < stops.length; i += 1) { var s = stops[i - 1], e = stops[i], k = kit.clamp((t - s.at) / Math.max(0.001, e.at - s.at), 0, 1); if (t >= s.at) now = s.r.map(function (v, j) { return v + (e.r[j] - v) * k; }); }
  var line = Math.max(1, kit.num(params.thickness, 10)) * u, half = line / 2;
  var x0 = kit.clamp(now[0] * kit.W, half, kit.W - half), y0 = kit.clamp(now[1] * kit.H, half, kit.H - half), x1 = kit.clamp((now[0] + now[2]) * kit.W, x0 + 1, kit.W - half), y1 = kit.clamp((now[1] + now[3]) * kit.H, y0 + 1, kit.H - half);
  var w = x1 - x0, h = y1 - y0, p = kit.ease(0, 0.4), around = 2 * (w + h), radius = Math.min(20 * u, w / 2, h / 2), dim = kit.clamp(kit.num(params.dim, 0.45), 0, 1) * p;
  function hole(x, y, a, b, r) { return 'M' + (x + r) + ' ' + y + 'h' + (a - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + r + 'v' + (b - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + -r + ' ' + r + 'h' + -(a - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + -r + ' ' + -r + 'v' + -(b - 2 * r) + 'a' + r + ' ' + r + ' 0 0 1 ' + r + ' ' + -r + 'z'; }
  var out = dim > 0 ? '<path fill-rule="evenodd" fill="#000" fill-opacity="' + dim.toFixed(3) + '" d="M0 0H' + kit.W + 'V' + kit.H + 'H0Z' + hole(x0, y0, w, h, radius) + '"/>' : '';
  out += '<path d="' + hole(x0, y0, w, h, radius) + '" fill="none" stroke="' + kit.esc(kit.accent) + '" stroke-width="' + line + '"' + (p < 1 ? ' stroke-dasharray="' + around + '" stroke-dashoffset="' + (around * (1 - p)) + '"' : '') + '/>';
  if (params.label) {
    var room = Math.max(120 * u, y0 - 40 * u), below = y0 < 150 * u, f = kit.fit(params.label, kit.W * 0.88, below ? Math.max(60 * u, kit.H - y1 - 40 * u) : room, 68 * u, 40 * u);
    var cx = kit.clamp(x0 + w / 2, kit.W * 0.06 + f.width / 2, kit.W * 0.94 - f.width / 2), y = below ? y1 + 24 * u : y0 - 24 * u - f.height;
    out += kit.lines(f, { x: cx - f.width / 2, y: y, w: f.width, h: f.height }, y, { align: 'center', opacity: kit.ease(0.25, 0.3) });
  }
  return kit.svg(out, null, { flat: !params.label });`),

  make("progress", "Progress or countdown", "A bar that fills over the clip's length, or a countdown in seconds.", 5,
    [field("mode", "Shows", "choice", { options: ["bar", "countdown"] }), field("label", "Label", "text"), field("from", "Counts down from (0: the clip's length)", "number", { min: 0, max: 3600, step: 1 })],
    { mode: "bar", label: "", from: 0, place: "top" },
    `  var a = kit.inner, u = kit.u, part = kit.clamp(t / Math.max(0.001, kit.duration), 0, 1);
${boundsOf}
  var label = params.label ? kit.fit(params.label, a.w, a.h * 0.4, 60 * u, 40 * u) : { lines: [], height: 0, width: 0 }, gap = label.height ? 18 * u : 0;
  if (params.mode === 'countdown') {
    var from = kit.num(params.from, 0), start = from > 0 ? from : kit.duration, leftNow = Math.max(from > 0 ? 0 : 1, Math.ceil(start - t - 1e-6));
    var s = leftNow < 60 ? String(leftNow) : Math.floor(leftNow / 60) + ':' + String(leftNow % 60).padStart(2, '0'), widest = start < 60 ? String(Math.ceil(start)) : Math.floor(start / 60) + ':00', px = 240 * u;
    while (px > 48 * u && (kit.width(widest, px) > a.w || px * 1.04 > a.h - label.height)) px *= 0.95;
    var all = px * 1.04 + label.height, top = kit.topOf(all), x = kit.align === 'left' ? a.x : kit.align === 'right' ? a.x + a.w : a.x + a.w / 2;
    return kit.svg(kit.text(x, top + px * 0.86, px, s, { color: kit.accent, anchor: kit.align === 'left' ? 'start' : kit.align === 'right' ? 'end' : 'middle' }) + kit.lines(label, a, top + px * 1.04, {}), bounds(Math.max(kit.width(widest, px), label.width), top, all));
  }
  var thick = 24 * u, total = label.height + gap + thick, y = kit.topOf(total), by = y + label.height + gap;
  return kit.svg(kit.lines(label, a, y, {}) + kit.rect(a.x, by, a.w, thick, { opacity: 0.3, radius: thick / 2 }) + kit.rect(a.x, by, Math.max(thick, a.w * part), thick, { fill: kit.accent, radius: thick / 2 }), { x: a.x, y: y, w: a.w, h: total });`),

  make("end-card", "End card", "The last thing on screen: a line, and where to find you. It goes after the last clip.", 3,
    [field("text", "Line", "text"), field("handle", "Where to find you", "text")],
    { text: "Thanks for watching", handle: "", place: "full", background: "solid" },
    `  var a = kit.inner, u = kit.u;
${boundsOf}
  var handle = params.handle ? kit.fit(params.handle, a.w, a.h * 0.24, 80 * u, 44 * u) : { lines: [], height: 0, width: 0 }, gap = handle.height ? 40 * u : 0;
  var main = kit.fit(params.text || '', a.w, a.h - handle.height - gap, 170 * u, 48 * u, 1.06), total = main.height + gap + handle.height, y = kit.topOf(total), p = kit.ease(0, 0.4);
  return kit.svg(kit.lines(main, a, y + (1 - p) * 40 * u, { opacity: p }) + kit.lines(handle, a, y + main.height + gap, { light: true, color: kit.accent, opacity: kit.ease(0.25, 0.35) }), bounds(Math.max(main.width, handle.width), y, total));`,
    { atEnd: true }),
];

export const madeTemplate = (id: string | undefined): MadeTemplate | undefined => MADE_TEMPLATES.find((template) => template.id === id);

/** The bundled families a made clip may use, all under the SIL Open Font License (LICENSES.md). */
export const MADE_FONTS = ["Inter", "Geist", "Geist Mono", "Montserrat", "Poppins", "Outfit", "Oswald", "Anton", "Bebas Neue", "Archivo Black", "Space Grotesk", "Nunito", "Rubik", "Playfair Display", "DM Serif Display", "Lora", "Caveat"] as const;

/** A figure as a person writes it in a setting, for checking where it came from: "1,200" and "1200" are the same. */
export function figuresIn(value: OverlayParam | undefined): string[] {
  const text = Array.isArray(value) ? value.map((row) => row.slice(row.lastIndexOf(":") + 1)).join(" ") : value === undefined || typeof value === "boolean" ? "" : String(value);
  return [...text.replace(/(\d)[, ](?=\d{3}(\D|$))/g, "$1").matchAll(/\d+(?:\.\d+)?/g)].map((match) => String(Number(match[0])));
}
