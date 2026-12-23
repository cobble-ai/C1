/// <reference types="vite/client" />
/**
 * The page a canvas runs as: its own HTML inside a shell that sets the CSP first, the design tokens, and the
 * `window.cobble` runtime (canvas-types.ts lists the calls). The shell is the same for the six templates and for a
 * canvas Claude writes, so a template is only an example of what a custom canvas can do.
 *
 * Nothing here is a safety boundary on its own: the iframe's sandbox (allow-scripts, no same-origin) and the CSP do
 * the blocking, and the editor checks every message it gets (canvas-validate.ts). A canvas's own script can post
 * anything; the runtime only makes the right thing easy.
 */
import tokensCss from "../../../../../docs/design/tokens/tokens.css?raw";

/** No network of any kind; images and media only from blob: and data:; inline script and style only. */
export const CANVAS_CSP = [
  "default-src 'none'",
  "img-src blob: data:",
  "media-src blob: data:",
  "font-src data:",
  "style-src 'unsafe-inline'",
  "script-src 'unsafe-inline'",
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** The sandbox attribute: scripts, and nothing else (no same-origin, no popups, no top navigation, no forms, no modals). */
export const CANVAS_SANDBOX = "allow-scripts";

/** Most a custom canvas's page may be. */
export const MAX_CANVAS_HTML = 300_000;

const BASE_CSS = `
html{background:var(--bg);color:var(--text);font-family:var(--font-ui);font-size:14px;line-height:1.45;-webkit-font-smoothing:antialiased}
body{margin:0;padding:var(--space-3)}
*{box-sizing:border-box}
button,input,textarea,select{font:inherit;color:inherit}
button{min-height:44px;min-width:44px;cursor:pointer}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.mono,time{font-family:var(--font-mono);font-variant-numeric:tabular-nums}
`;

/**
 * The runtime, as plain ES2017 run before the canvas's own script. Kept small: data in, four calls out, and a picture
 * of the page for canvas_look (drawn here, inside the sandbox, and posted back as a PNG data URL).
 */
export const CANVAS_RUNTIME = String.raw`(function(){
"use strict";
var parentWin = window.parent, seq = 0, waiting = {}, listeners = [], urls = [], current = null;
function post(message){ parentWin.postMessage(message, "*"); }
function withUrls(value){
  if (typeof Blob !== "undefined" && value instanceof Blob){ var url = URL.createObjectURL(value); urls.push(url); return url; }
  if (Array.isArray(value)) return value.map(withUrls);
  if (value && typeof value === "object"){ var out = {}; for (var key in value) if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = withUrls(value[key]); return out; }
  return value;
}
function call(type, payload){
  return new Promise(function(resolve){
    var reqId = "r" + (++seq);
    waiting[reqId] = resolve;
    post({ cobble: 1, type: type, reqId: reqId, payload: payload });
  });
}
function tell(fn){ try { fn(current); } catch (error) { post({ cobble: 1, type: "error", payload: { message: String(error && error.message || error).slice(0, 300) } }); } }
var api = {
  onData: function(fn){ if (typeof fn !== "function") return; listeners.push(fn); if (current) tell(fn); },
  updateLine: function(id, patch){ return call("updateLine", { id: id, patch: patch }); },
  setShot: function(lineId, shot){ return call("setShot", { lineId: lineId, shot: shot }); },
  reorder: function(ids){ return call("reorder", { ids: ids }); },
  ask: function(text){ return call("ask", { text: text }); }
};
Object.defineProperty(api, "data", { get: function(){ return current; }, enumerable: true });
Object.freeze(api);
Object.defineProperty(window, "cobble", { value: api, writable: false, configurable: false });

function inlineImages(source, clone){
  var from = source.querySelectorAll("img"), to = clone.querySelectorAll("img");
  for (var i = 0; i < from.length && i < to.length; i++){
    var img = from[i];
    try {
      if (!img.complete || !img.naturalWidth) { to[i].removeAttribute("src"); continue; }
      var c = document.createElement("canvas");
      var scale = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
      c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      to[i].setAttribute("src", c.toDataURL("image/jpeg", 0.8));
    } catch (e) { to[i].removeAttribute("src"); }
  }
  var canvases = source.querySelectorAll("canvas"), cloned = clone.querySelectorAll("canvas");
  for (var j = 0; j < canvases.length && j < cloned.length; j++){
    try { var pic = document.createElement("img"); pic.setAttribute("src", canvases[j].toDataURL("image/png")); pic.setAttribute("style", cloned[j].getAttribute("style") || ""); pic.width = canvases[j].clientWidth; pic.height = canvases[j].clientHeight; cloned[j].parentNode.replaceChild(pic, cloned[j]); } catch (e) {}
  }
}
function keepFormState(source, clone){
  var a = source.querySelectorAll("input,textarea,select"), b = clone.querySelectorAll("input,textarea,select");
  for (var i = 0; i < a.length && i < b.length; i++){
    var el = a[i];
    if (el.type === "checkbox" || el.type === "radio"){ if (el.checked) b[i].setAttribute("checked", ""); else b[i].removeAttribute("checked"); }
    else if (el.tagName === "TEXTAREA") b[i].textContent = el.value;
    else if (el.tagName === "SELECT"){ var opts = b[i].querySelectorAll("option"); for (var k = 0; k < opts.length; k++) if (k === el.selectedIndex) opts[k].setAttribute("selected", ""); else opts[k].removeAttribute("selected"); }
    else b[i].setAttribute("value", el.value);
  }
}
function look(){
  var root = document.documentElement;
  var width = Math.max(1, Math.ceil(root.scrollWidth)), height = Math.max(1, Math.min(4000, Math.ceil(root.scrollHeight)));
  var clone = root.cloneNode(true);
  var scripts = clone.querySelectorAll("script");
  for (var i = 0; i < scripts.length; i++) scripts[i].parentNode.removeChild(scripts[i]);
  inlineImages(document, clone);
  keepFormState(document, clone);
  // In a picture, :root is the picture itself: carry the page's token values on its html element.
  var computed = getComputedStyle(root), vars = [];
  for (var p = 0; p < computed.length; p++){ var name = computed[p]; if (name.indexOf("--") === 0) vars.push(name + ":" + computed.getPropertyValue(name)); }
  vars.push("background:" + getComputedStyle(document.body).backgroundColor || computed.backgroundColor);
  vars.push("color:" + computed.color, "font-family:" + computed.fontFamily, "width:" + width + "px");
  clone.setAttribute("style", vars.join(";") + ";" + (clone.getAttribute("style") || ""));
  clone.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  var xml = new XMLSerializer().serializeToString(clone);
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '"><foreignObject x="0" y="0" width="100%" height="100%">' + xml + "</foreignObject></svg>";
  return new Promise(function(resolve, reject){
    var img = new Image();
    img.onload = function(){
      try {
        var c = document.createElement("canvas"); c.width = width; c.height = height;
        var g = c.getContext("2d"); g.fillStyle = computed.backgroundColor || "#121110"; g.fillRect(0, 0, width, height); g.drawImage(img, 0, 0);
        resolve(c.toDataURL("image/png"));
      } catch (error) { reject(error); }
    };
    img.onerror = function(){ reject(new Error("The page could not be drawn.")); };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  });
}

window.addEventListener("message", function(event){
  if (event.source !== parentWin) return;
  var m = event.data;
  if (!m || m.cobble !== 1) return;
  if (m.type === "data"){
    var old = urls; urls = [];
    current = Object.freeze(withUrls(m.data));
    if (current && current.theme) document.documentElement.setAttribute("data-theme", current.theme);
    for (var i = 0; i < listeners.length; i++) tell(listeners[i]);
    setTimeout(function(){ old.forEach(function(u){ URL.revokeObjectURL(u); }); }, 2000);
  } else if (m.type === "result"){
    var done = waiting[m.reqId]; delete waiting[m.reqId];
    if (done) done(m.result);
  } else if (m.type === "look"){
    var reply = function(payload){ post({ cobble: 1, type: "png", reqId: m.reqId, payload: payload }); };
    var go = function(){ look().then(function(png){ reply({ png: png }); }, function(error){ reply({ error: String(error && error.message || error) }); }); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function(){ requestAnimationFrame(function(){ requestAnimationFrame(go); }); }); else go();
  }
});
// Links never take the canvas away from its page.
document.addEventListener("click", function(event){
  var el = event.target;
  while (el && el.tagName !== "A") el = el.parentElement;
  if (el && el.getAttribute("href") && el.getAttribute("href").charAt(0) !== "#") event.preventDefault();
}, true);
window.addEventListener("error", function(event){ post({ cobble: 1, type: "error", payload: { message: String(event.message || "error").slice(0, 300) } }); });
post({ cobble: 1, type: "ready" });
})();`;

const TAG = /<\/?(?:!doctype|html|head|body)\b[^>]*>/gi;
const META_HTTP = /<meta\b[^>]*http-equiv[^>]*>/gi;
const BASE = /<base\b[^>]*>/gi;

/** The canvas's own page, without the outer document tags (the shell has them) or a <base> or http-equiv. */
export function canvasBody(html: string): string {
  return html.replace(TAG, "").replace(META_HTTP, "").replace(BASE, "");
}

const escapeAttr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** The whole document for the iframe's srcdoc. The CSP comes before anything of the canvas's. */
export function canvasDocument(html: string, theme: "light" | "dark" = "dark"): string {
  return `<!doctype html><html lang="en" data-theme="${theme}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escapeAttr(CANVAS_CSP)}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokensCss}${BASE_CSS}</style><script>${CANVAS_RUNTIME}</script></head><body>${canvasBody(html)}</body></html>`;
}
