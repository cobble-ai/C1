import type { OverlayParam } from "./code-overlay";

/**
 * The six templates. Each is a code overlay in the same format the agent can
 * write: `function (t, params, size)` returning an SVG the size of the frame.
 * `t` is seconds from the overlay's start. Every one defaults to white with a
 * soft shadow and no accent colour; `params.color` changes the ink.
 *
 * They are ready to place, and they are the examples the agent copies.
 */
export interface OverlayTemplate {
  description: string;
  params: Record<string, OverlayParam>;
  code: string;
}

/** Shared start of every template: ink, shadow, and the frame's own scale. */
const head = `function (t, params, size) {
  var W = size.width, H = size.height, u = H / 1080;
  var ink = params.color || '#FFFFFF';
  var shadow = '<filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="' + (2 * u) + '" stdDeviation="' + (3 * u) + '" flood-color="#000" flood-opacity="0.55"/></filter>';
  function esc(text) { return String(text).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fade(start, length) { return Math.max(0, Math.min(1, (t - start) / length)); }
  function svg(inner) { return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '"><defs>' + shadow + '</defs>' + inner + '</svg>'; }
  function text(x, y, sizePx, weight, body, opacity, anchor) {
    return '<text x="' + x + '" y="' + y + '" fill="' + ink + '" fill-opacity="' + (opacity === undefined ? 1 : opacity) + '" filter="url(#s)" font-family="-apple-system, BlinkMacSystemFont, system-ui, sans-serif" font-size="' + sizePx + '" font-weight="' + weight + '"' + (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + esc(body) + '</text>';
  }`;

const template = (description: string, params: Record<string, OverlayParam>, body: string): OverlayTemplate => ({
  description,
  params,
  code: `${head}\n${body}\n}`,
});

export const overlayTemplates: Record<string, OverlayTemplate> = {
  "title-card": template(
    "A large title that fades in. params: text; y (0 to 1 down the frame, default 0.82, below a face).",
    { text: "Title", y: 0.82 },
    `  var y = H * (params.y === undefined ? 0.82 : Number(params.y));
  return svg(text(W * 0.06, y, 96 * u, 800, params.text || '', fade(0, 0.3)));`,
  ),
  "lower-third": template(
    "A name and a role on a soft dark band, low on the left. params: name, role.",
    { name: "Name", role: "" },
    `  var y = H * 0.86, a = fade(0, 0.25);
  var band = '<rect x="' + (W * 0.04) + '" y="' + (y - 74 * u) + '" width="' + (W * 0.36) + '" height="' + (params.role ? 116 : 88) * u + '" rx="' + 10 * u + '" fill="#000" fill-opacity="' + (0.35 * a) + '"/>';
  return svg(band + text(W * 0.06, y - 20 * u, 52 * u, 800, params.name || '', a) + (params.role ? text(W * 0.06, y + 26 * u, 34 * u, 500, params.role, a) : ''));`,
  ),
  "counting-number": template(
    "A number that counts up to a target, with a label under it. params: to (the target number), from (default 0), label, duration (seconds to count, default 1.2), prefix, suffix, y (default 0.2, above a face).",
    { to: 100, from: 0, label: "", duration: 1.2, prefix: "", suffix: "", y: 0.2 },
    `  var to = Number(params.to) || 0, from = Number(params.from) || 0;
  var span = Math.max(0.01, Number(params.duration) || 1.2);
  var p = Math.min(1, t / span);
  var eased = 1 - Math.pow(1 - p, 3);
  var value = Math.round(from + (to - from) * eased);
  var y = H * (params.y === undefined ? 0.2 : Number(params.y));
  var shown = (params.prefix || '') + value.toLocaleString('en-US') + (params.suffix || '');
  return svg(text(W * 0.06, y, 140 * u, 800, shown, fade(0, 0.15)) + (params.label ? text(W * 0.06, y + 64 * u, 44 * u, 600, params.label, fade(0, 0.15)) : ''));`,
  ),
  "key-phrase": template(
    "A short phrase with a soft highlight bar that grows under it. params: text, y (default 0.8).",
    { text: "Key phrase", y: 0.8 },
    `  var y = H * (params.y === undefined ? 0.8 : Number(params.y));
  var size_ = 64 * u, width = String(params.text || '').length * size_ * 0.56;
  var grow = fade(0, 0.4);
  var bar = '<rect x="' + (W * 0.06 - 8 * u) + '" y="' + (y + 12 * u) + '" width="' + (width + 16 * u) * grow + '" height="' + 14 * u + '" rx="' + 4 * u + '" fill="' + ink + '" fill-opacity="0.35"/>';
  return svg(bar + text(W * 0.06, y, size_, 800, params.text || '', fade(0, 0.2)));`,
  ),
  "building-list": template(
    "A list that adds one item at a time. params: items (a list of short lines), every (seconds between items, default 0.6), y (default 0.25).",
    { items: ["One", "Two", "Three"], every: 0.6, y: 0.25 },
    `  var items = Array.isArray(params.items) ? params.items : String(params.items || '').split('|');
  var every = Math.max(0.05, Number(params.every) || 0.6);
  var y = H * (params.y === undefined ? 0.25 : Number(params.y));
  var out = '';
  for (var i = 0; i < items.length; i += 1) {
    var a = fade(i * every, 0.25);
    if (a <= 0) break;
    out += text(W * 0.06, y + i * 72 * u, 52 * u, 700, '\\u2022 ' + items[i], a);
  }
  return svg(out);`,
  ),
  "call-out": template(
    "A ring that draws around a point, with a label. params: label, x and y (0 to 1, where to point), radius (default 0.06 of the height).",
    { label: "Look here", x: 0.8, y: 0.25, radius: 0.06 },
    `  var cx = W * Number(params.x === undefined ? 0.8 : params.x), cy = H * Number(params.y === undefined ? 0.25 : params.y);
  var r = H * Number(params.radius || 0.06), c = 2 * Math.PI * r, p = fade(0, 0.5);
  var ring = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="none" stroke="' + ink + '" stroke-width="' + 6 * u + '" filter="url(#s)" stroke-dasharray="' + c + '" stroke-dashoffset="' + c * (1 - p) + '"/>';
  var below = cy + r + 56 * u < H;
  return svg(ring + text(cx, below ? cy + r + 52 * u : cy - r - 24 * u, 40 * u, 700, params.label || '', fade(0.3, 0.3), 'middle'));`,
  ),
};

export const overlayTemplateNames = Object.keys(overlayTemplates);

/** The same templates as code only (older name, kept for callers). */
export const overlayExamples: Record<string, string> = Object.fromEntries(
  overlayTemplateNames.map((name) => [name, overlayTemplates[name].code]),
);

export const overlayExampleNames = overlayTemplateNames;
