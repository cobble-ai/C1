/**
 * The drawing helpers a made clip gets as its fourth argument, `kit` (prompt 27). They are source text, not a module:
 * the browser sandbox (apps/web/src/agent-bridge/overlay-sandbox.ts) and the Node runner for unit tests both compile
 * this same text beside the clip's code, so there is one set of helpers and one picture.
 *
 * Everything is worked out from (t, params, size, info): no clock, no randomness, no measuring at draw time. Text is
 * measured from `info.widths`, each character's advance as a share of the font size, read once from the real font.
 */
export interface MadeInfo {
  /** How long the clip is, in seconds, and the project's frames a second. */
  duration: number;
  fps: number;
  /** Each character's width as a share of the font size, for the heavy weight (the widest used). */
  widths: Record<string, number>;
  /** CSS family list, and the two weights the font really has. */
  font: string;
  heavy: number;
  normal: number;
}

/** Without the browser (unit tests): one plausible width for every character. */
export const PLAIN_MADE_INFO: MadeInfo = { duration: 3, fps: 30, widths: {}, font: "sans-serif", heavy: 800, normal: 600 };

/** Where a made clip can sit. "region" uses the x, y, w and h settings, each 0 to 1 of the frame. */
export const MADE_PLACES = ["full", "top", "middle", "lower third", "upper half", "lower half", "left half", "right half", "top left", "top right", "bottom left", "bottom right", "region"] as const;
export type MadePlace = (typeof MADE_PLACES)[number];

export const MADE_KIT_SOURCE = String.raw`function makeKit(t, params, size, info) {
  "use strict";
  var W = size.width, H = size.height, u = Math.min(W, H) / 1080, tall = H >= W;
  function num(value, fallback) {
    if (typeof value === "number") return isFinite(value) ? value : fallback;
    var clean = String(value === undefined || value === null ? "" : value).replace(/[\s,]/g, "").replace(/\u2212/g, "-").match(/-?\d*\.?\d+/);
    return clean ? Number(clean[0]) : fallback;
  }
  function clamp(value, low, high) { return Math.max(low, Math.min(high, value)); }
  function r(value) { return Math.round(value * 100) / 100; }
  var speed = clamp(num(params.speed, 1), 0.1, 10);
  var clock = t * speed;
  var duration = info.duration;
  var left = duration - t;
  var color = params.color || "#FFFFFF", accent = params.accent || color;
  // [x, y, w, h, vertical: 0 top, 0.5 middle, 1 bottom, align]
  var PLACES = {
    "full": tall ? [0.08, 0.14, 0.84, 0.62, 0.5, "center"] : [0.1, 0.12, 0.8, 0.66, 0.5, "center"],
    "top": tall ? [0.08, 0.09, 0.84, 0.2, 0, "center"] : [0.08, 0.07, 0.84, 0.26, 0, "center"],
    "middle": tall ? [0.08, 0.36, 0.84, 0.28, 0.5, "center"] : [0.14, 0.32, 0.72, 0.36, 0.5, "center"],
    "lower third": tall ? [0.07, 0.57, 0.86, 0.2, 1, "left"] : [0.05, 0.56, 0.6, 0.24, 1, "left"],
    "upper half": tall ? [0.06, 0.09, 0.88, 0.38, 0.5, "center"] : [0.06, 0.06, 0.88, 0.42, 0.5, "center"],
    "lower half": tall ? [0.06, 0.45, 0.88, 0.33, 1, "center"] : [0.06, 0.4, 0.88, 0.4, 1, "center"],
    "left half": [0.05, 0.12, 0.42, 0.64, 0.5, "center"],
    "right half": [0.53, 0.12, 0.42, 0.64, 0.5, "center"],
    "top left": [0.06, 0.09, tall ? 0.46 : 0.34, tall ? 0.15 : 0.26, 0, "left"],
    "top right": [tall ? 0.48 : 0.6, 0.09, tall ? 0.46 : 0.34, tall ? 0.15 : 0.26, 0, "right"],
    "bottom left": [0.06, tall ? 0.62 : 0.54, tall ? 0.46 : 0.34, tall ? 0.15 : 0.26, 1, "left"],
    "bottom right": [tall ? 0.48 : 0.6, tall ? 0.62 : 0.54, tall ? 0.46 : 0.34, tall ? 0.15 : 0.26, 1, "right"]
  };
  var place = params.place === "region"
    ? [clamp(num(params.x, 0.1), 0, 0.98), clamp(num(params.y, 0.1), 0, 0.98), clamp(num(params.w, 0.8), 0.02, 1), clamp(num(params.h, 0.3), 0.02, 1), 0.5, "center"]
    : (PLACES[params.place] || PLACES.full);
  var box = { x: place[0] * W, y: place[1] * H, w: Math.min(place[2], 1 - place[0]) * W, h: Math.min(place[3], 1 - place[1]) * H };
  var align = params.align === "left" || params.align === "center" || params.align === "right" ? params.align : place[5];
  var background = params.background || "none";
  var pad = background === "card" ? 36 * u : 0;
  var inner = { x: box.x + pad, y: box.y + pad, w: Math.max(1, box.w - 2 * pad), h: Math.max(1, box.h - 2 * pad) };

  function esc(text) { return String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function linear(start, length) { return clamp((clock - start) / Math.max(1e-6, length), 0, 1); }
  function ease(start, length) { return 1 - Math.pow(1 - linear(start, length), 3); }
  /** Half a second to come in and settle, and nothing after it. */
  function arrive(start) { return ease(start || 0, 0.5); }
  function charWidth(c) {
    var known = info.widths[c];
    if (known !== undefined) return known;
    return c.codePointAt(0) >= 0x2e80 ? 1 : 0.6;
  }
  function width(text, px) { var sum = 0; Array.from(String(text)).forEach(function (c) { sum += charWidth(c); }); return sum * px; }
  /** Lines no wider than max. A word longer than a line is broken. */
  function wrap(text, px, max) {
    var lines = [];
    String(text === undefined || text === null ? "" : text).split(/\n/).forEach(function (paragraph) {
      var line = "";
      paragraph.split(/\s+/).filter(Boolean).forEach(function (word) {
        var next = line ? line + " " + word : word;
        if (width(next, px) <= max) { line = next; return; }
        if (line) { lines.push(line); line = ""; }
        Array.from(word).forEach(function (c) {
          if (line && width(line + c, px) > max) { lines.push(line); line = ""; }
          line += c;
        });
      });
      if (line) lines.push(line);
    });
    return lines;
  }
  /** The largest size, from most down to least, at which the text fits w by h. At the least size, what does not fit ends in an ellipsis. */
  function fit(text, w, h, most, least, leading) {
    var gap = leading || 1.12, px = most, lines;
    for (;;) {
      lines = wrap(text, px, w);
      var broken = String(text).split(/\s+/).some(function (word) { return width(word, px) > w; });
      if (lines.length * px * gap <= h + 0.5 && !(broken && px > least)) break;
      if (px <= least) {
        var room = Math.max(1, Math.floor((h + 0.5) / (px * gap)));
        if (lines.length > room) {
          lines = lines.slice(0, room);
          var last = lines[room - 1];
          while (last && width(last + "…", px) > w) last = last.slice(0, -1);
          lines[room - 1] = last.replace(/[\s.,;:]+$/, "") + "…";
        }
        break;
      }
      px = Math.max(least, px * 0.94);
    }
    var wide = 0;
    lines.forEach(function (line) { wide = Math.max(wide, width(line, px)); });
    return { px: px, lines: lines, step: px * gap, height: lines.length * px * gap, width: wide };
  }
  function text(x, y, px, body, options) {
    var o = options || {};
    var alpha = o.opacity === undefined ? 1 : clamp(o.opacity, 0, 1);
    if (alpha <= 0 || body === "") return "";
    return '<text x="' + r(x) + '" y="' + r(y) + '" fill="' + esc(o.color || color) + '"' + (alpha < 1 ? ' fill-opacity="' + r(alpha) + '"' : "") + ' font-family="' + esc(info.font) + '" font-size="' + r(px) + '" font-weight="' + (o.light ? info.normal : info.heavy) + '" text-anchor="' + (o.anchor || "start") + '"' + (o.tabular ? ' style="font-variant-numeric:tabular-nums"' : "") + ' xml:space="preserve">' + esc(body) + "</text>";
  }
  /** Fitted lines drawn from the top of area, lined up by the clip's own alignment. */
  function lines(fitted, area, y, options) {
    var o = options || {}, side = o.align || align;
    var x = side === "left" ? area.x : side === "right" ? area.x + area.w : area.x + area.w / 2;
    return fitted.lines.map(function (line, i) {
      var each = o.each ? o.each(i) : {};
      return text(x, y + i * fitted.step + fitted.px * 0.86 + (each.dy || 0), fitted.px, line, { color: o.color, light: o.light, opacity: each.opacity === undefined ? o.opacity : each.opacity, anchor: side === "left" ? "start" : side === "right" ? "end" : "middle" });
    }).join("");
  }
  function rect(x, y, w, h, options) {
    var o = options || {};
    if (!(w > 0) || !(h > 0)) return "";
    return '<rect x="' + r(x) + '" y="' + r(y) + '" width="' + r(w) + '" height="' + r(h) + '"' + (o.radius ? ' rx="' + r(Math.min(o.radius, w / 2, h / 2)) + '"' : "") + ' fill="' + esc(o.fill === undefined ? color : o.fill) + '"' + (o.opacity === undefined ? "" : ' fill-opacity="' + r(clamp(o.opacity, 0, 1)) + '"') + (o.stroke ? ' stroke="' + esc(o.stroke) + '" stroke-width="' + r(o.strokeWidth || 4 * u) + '"' : "") + "/>";
  }
  function format(value, decimals) {
    var fixed = Math.abs(value).toFixed(decimals || 0).split(".");
    var body = fixed[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fixed[1] ? "." + fixed[1] : "");
    return (value < 0 && Number(fixed.join(".")) !== 0 ? "−" : "") + body;
  }
  function decimalsOf(value) { var part = String(value).split(".")[1]; return part && !/e/.test(part) ? Math.min(3, part.length) : 0; }
  /** "Jan: 200" lines as { label, value }. A line with no number is left out. */
  function points(list) {
    var rows = Array.isArray(list) ? list : String(list || "").split(/\n|;/);
    return rows.map(function (row) {
      var at = String(row).lastIndexOf(":");
      var value = num(at >= 0 ? String(row).slice(at + 1) : row, NaN);
      return { label: at >= 0 ? String(row).slice(0, at).trim() : "", value: value };
    }).filter(function (point) { return isFinite(point.value); });
  }
  /** The top of something this tall in area, by where the clip sits. */
  function topOf(height, area) { var a = area || inner; return a.y + (a.h - Math.min(height, a.h)) * place[4]; }
  /** The finished frame. bounds is what was drawn, so a card fits it; a clip over footage fades out at its end. */
  function svg(body, bounds, options) {
    var o = options || {};
    var last = background === "solid" || o.stay ? 1 : clamp(left / 0.35, 0, 1);
    var alpha = clamp(num(params.opacity, 1), 0, 1);
    var back = "", shown = o.enter === undefined ? arrive(0) : o.enter;
    var backColor = params.backgroundColor || "#101010";
    if (background === "solid") back = rect(0, 0, W, H, { fill: backColor });
    else if (background === "card" && bounds) back = rect(bounds.x - pad, bounds.y - pad, bounds.w + 2 * pad, bounds.h + 2 * pad, { fill: backColor, opacity: 0.86 * shown, radius: 28 * u });
    var lift = background === "none" && !o.flat;
    var defs = lift ? '<defs><filter id="lift" x="0" y="0" width="' + W + '" height="' + H + '" filterUnits="userSpaceOnUse"><feDropShadow dx="0" dy="' + r(2 * u) + '" stdDeviation="' + r(7 * u) + '" flood-color="#000" flood-opacity="0.7"/></filter></defs>' : "";
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '">' + defs + '<g opacity="' + r(alpha * last) + '">' + back + (lift ? '<g filter="url(#lift)">' + body + "</g>" : body) + "</g></svg>";
  }
  return {
    W: W, H: H, u: u, tall: tall, t: clock, duration: duration, left: left, color: color, accent: accent, align: align, background: background, box: box, inner: inner,
    num: num, clamp: clamp, esc: esc, linear: linear, ease: ease, arrive: arrive, width: width, wrap: wrap, fit: fit, text: text, lines: lines, rect: rect, format: format, decimalsOf: decimalsOf, points: points, topOf: topOf, svg: svg
  };
}`;

/** Said to an agent that writes its own made clip. Kept beside the source so the two change together. */
export const MADE_KIT_GUIDE = `function (t, params, size, kit) returns kit.svg(body, bounds, options), an SVG the size of the frame.
kit: W, H, u (1/1080 of the frame's short side: multiply sizes by it), tall (true for vertical), t (seconds times the speed setting), duration, left (seconds to the end), color, accent, align, inner { x, y, w, h } (where to draw, from the place setting).
kit.arrive(start): 0 to 1 in half a second, how everything comes in. kit.linear(start, seconds) and kit.ease(start, seconds): 0 to 1, for something that really grows or moves. kit.fit(text, w, h, mostPx, leastPx) → { px, lines, step, height, width }: the largest size that fits. kit.lines(fitted, area, y, { color, light, opacity, align, each: function (i) { return { opacity, dy } } }). kit.text(x, y, px, body, { color, opacity, anchor: "start"|"middle"|"end", light }). kit.rect(x, y, w, h, { fill, opacity, radius, stroke, strokeWidth }). kit.format(number, decimals). kit.num(value, fallback). kit.points(["Jan: 200"]) → [{ label, value }]. kit.width(text, px). kit.topOf(height) → the y to start from, by where the clip sits. kit.esc(text) for text in SVG you write by hand.
Calm and quiet: one thing moves at a time, nothing bounces, spins, shakes or flies in, no box behind it, no icons or emoji. Any SVG shape works as body. Every setting the person may change must be read from params and named in fields. Nothing else reaches the code: no network, no page, no project, no real clock.`;
