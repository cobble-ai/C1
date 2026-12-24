import { MADE_KIT_SOURCE, PLAIN_MADE_INFO, type MadeInfo } from "@openreel/core";

/**
 * The overlay sandbox. Agent-written animation code runs here and nowhere else.
 *
 * Layers, outside in:
 * 1. A sandboxed iframe (`sandbox="allow-scripts"`, no `allow-same-origin`):
 *    an opaque origin with no storage of its own and no reach into the
 *    editor's. Its Content-Security-Policy allows no network of any kind
 *    (`default-src 'none'`), scripts only inline (this file's boot script) or
 *    by eval, workers only from blob:, and images only from blob:.
 * 2. In it, a dedicated worker, fresh for every job. It inherits that policy.
 *    Before the overlay's code runs, the worker deletes every network,
 *    storage, messaging, timer and worker global from itself and its
 *    prototypes, replaces the clock and randomness with fixed or seeded ones,
 *    and freezes its globals and the built-in objects, so nothing the code
 *    does lasts from one frame to the next.
 * 3. The code is compiled again for each frame and called as
 *    `frame(t, params, size, kit)`. It gets those four things and nothing else;
 *    the kit (core made-kit.ts) is pure drawing helpers over the other three.
 * 4. The SVG it returns is rasterised inside the iframe as an image (an SVG
 *    image cannot run script or load anything), and only the pixels come back
 *    to the editor, as an ImageBitmap.
 * 5. Each frame has a time limit inside the iframe (the worker is
 *    terminated), and each job has one in the editor (the iframe is removed).
 */

export const OVERLAY_FRAME_LIMIT_MS = 400;
export const OVERLAY_LOAD_LIMIT_MS = 4_000;
const SVG_LIMIT = 2 * 1024 * 1024;
const CODE_LIMIT = 40_000;

/** Pixels or an error. The overlay's SVG text never leaves the sandbox. */
export type SandboxFrame = { time: number; bitmap: ImageBitmap; /** Where a cropped picture sits in the frame. */ x?: number; y?: number; /** The words drawn and their sizes, when asked for. */ texts?: Array<{ text: string; px: number }> } | { time: number; error: string };

export interface SandboxJob {
  code: string;
  params: Record<string, unknown>;
  size: { width: number; height: number };
  times: number[];
  /** Seeds Math.random, so the same overlay always draws the same. */
  seed: string;
  /** For made clips: the length, the frame rate and the font's widths, and the bundled font itself as CSS (made-fonts.ts, never the clip's own code). */
  info?: MadeInfo;
  fontCss?: string;
  /** Send each frame's drawn part only, and one picture for frames that are the same. */
  compact?: boolean;
  /** Also say which words each frame draws, as plain text with their sizes. */
  read?: boolean;
  /** Called as each frame arrives, before the whole job is done. */
  onFrame?: (frame: SandboxFrame, index: number) => void;
}

/** Runs in the worker, before and around the overlay's code. */
const WORKER_SOURCE = String.raw`
"use strict";
(function () {
  var post = self.postMessage.bind(self);
  var FunctionCtor = Function;
  var freeze = Object.freeze, getProto = Object.getPrototypeOf, ownNames = Object.getOwnPropertyNames;
  var RealDate = Date;
  var FIXED = RealDate.UTC(2000, 0, 1);
  var clock = 0;
  var state = 1;

  // Determinism: a fixed wall clock, the frame's own time as performance.now, seeded randomness.
  function FixedDate() {
    if (!new.target) return new RealDate(FIXED).toString();
    var args = Array.prototype.slice.call(arguments);
    return args.length ? new (FunctionCtor.prototype.bind.apply(RealDate, [null].concat(args)))() : new RealDate(FIXED);
  }
  FixedDate.prototype = RealDate.prototype;
  FixedDate.now = function () { return FIXED; };
  FixedDate.UTC = RealDate.UTC;
  FixedDate.parse = RealDate.parse;
  Object.defineProperty(RealDate.prototype, "constructor", { value: FixedDate });
  Object.defineProperty(self, "Date", { value: FixedDate, writable: false, configurable: false });
  Math.random = function () {
    state = (state + 0x6D2B79F5) | 0;
    var r = Math.imul(state ^ (state >>> 15), 1 | state);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  try {
    Object.defineProperty(performance, "now", { value: function () { return clock * 1000; } });
    Object.defineProperty(performance, "timeOrigin", { value: 0 });
  } catch (error) { /* performance is removed below anyway */ }

  // Nothing out, nothing stored, nothing left running: remove every way to reach past this worker.
  var REMOVE = [
    "fetch", "XMLHttpRequest", "XMLHttpRequestUpload", "XMLHttpRequestEventTarget", "WebSocket", "WebSocketStream",
    "EventSource", "WebTransport", "WebTransportError", "importScripts", "indexedDB", "IDBFactory", "caches", "CacheStorage", "Cache",
    "BroadcastChannel", "Worker", "SharedWorker", "MessageChannel", "MessagePort", "postMessage", "close",
    "FontFace", "fonts", "FontFaceSet", "setInterval", "setTimeout", "clearInterval", "clearTimeout", "queueMicrotask",
    "requestAnimationFrame", "cancelAnimationFrame", "navigator", "WorkerNavigator", "crypto", "Crypto", "SubtleCrypto", "CryptoKey",
    "Request", "Response", "Headers", "WebAssembly", "Notification", "createImageBitmap", "OffscreenCanvas",
    "Blob", "File", "FileReader", "FileReaderSync", "URL", "URLSearchParams", "Atomics", "SharedArrayBuffer",
    "structuredClone", "reportError", "cookieStore", "CookieStore", "StorageManager", "FileSystemHandle",
    "FileSystemDirectoryHandle", "FileSystemFileHandle", "FileSystemSyncAccessHandle", "LockManager", "locks",
    "performance", "Performance", "PerformanceObserver", "ReadableStream", "WritableStream", "TransformStream",
    "CompressionStream", "DecompressionStream", "VideoDecoder", "VideoEncoder", "AudioDecoder", "AudioEncoder",
    "ImageDecoder", "EncodedVideoChunk", "VideoFrame", "MediaSource", "RTCPeerConnection", "RTCDataChannel",
    "RTCRtpScriptTransformer", "RTCEncodedVideoFrame", "Serial", "USB", "HID", "Bluetooth", "NavigatorUAData",
    "onmessage", "onerror", "onmessageerror", "addEventListener", "removeEventListener", "dispatchEvent",
    "Intl", "TextDecoderStream", "TextEncoderStream", "Scheduler", "scheduler", "TaskController", "WebGLRenderingContext",
    "WebGL2RenderingContext", "GPU", "gpu", "ServiceWorker", "Location", "location", "origin", "isSecureContext",
    "crossOriginIsolated", "trustedTypes", "TrustedTypePolicyFactory", "ReportingObserver", "IdleDetector",
  ];
  var handler = null;
  function onMessage(event) { if (handler) handler(event.data); }
  self.addEventListener("message", onMessage);

  for (var i = 0; i < REMOVE.length; i += 1) {
    for (var target = self; target; target = getProto(target)) {
      var descriptor = Object.getOwnPropertyDescriptor(target, REMOVE[i]);
      if (!descriptor) continue;
      try {
        if (descriptor.configurable) delete target[REMOVE[i]];
        else if (descriptor.writable) target[REMOVE[i]] = undefined;
      } catch (error) { /* left as it was; the CSP and the opaque origin still apply */ }
    }
  }

  // Freeze the global and the built-ins, so the code cannot keep state between frames or change what the next frame sees.
  var seen = new Set();
  function deepFreeze(value, depth) {
    if (value === null || (typeof value !== "object" && typeof value !== "function") || seen.has(value) || depth > 3) return;
    seen.add(value);
    try { freeze(value); } catch (error) { return; }
    var names;
    try { names = ownNames(value); } catch (error) { return; }
    for (var n = 0; n < names.length; n += 1) {
      var d;
      try { d = Object.getOwnPropertyDescriptor(value, names[n]); } catch (error) { continue; }
      if (d && "value" in d) deepFreeze(d.value, depth + 1);
    }
    deepFreeze(getProto(value), depth + 1);
  }
  var intrinsics = [Object, Array, FunctionCtor, String, Number, Boolean, Symbol, Math, JSON, Promise, RegExp, Map, Set, WeakMap, WeakSet,
    FixedDate, RealDate, Error, TypeError, RangeError, SyntaxError, ReferenceError, EvalError, URIError, Reflect, Proxy, ArrayBuffer, DataView,
    Uint8Array, Int8Array, Uint16Array, Int16Array, Uint32Array, Int32Array, Float32Array, Float64Array, Uint8ClampedArray, BigInt,
    getProto(function () {}), getProto(Uint8Array), TextEncoder, TextDecoder];
  for (var k = 0; k < intrinsics.length; k += 1) deepFreeze(intrinsics[k], 0);
  for (var target2 = self; target2; target2 = getProto(target2)) { try { freeze(target2); } catch (error) { /* keep going */ } }

  var makeKit = ${MADE_KIT_SOURCE};
  freeze(makeKit);

  handler = function (job) {
    if (!job || job.type !== "frame") return;
    clock = job.time;
    // Seeded by the overlay and the frame's time: the same frame always draws the same.
    state = (job.seed ^ Math.round(job.time * 1000)) | 0;
    var reply;
    try {
      var make = new FunctionCtor('"use strict"; return (' + job.code + '\n);');
      var frame = make();
      if (typeof frame !== "function") throw new Error("The overlay must be a function of (t, params, size).");
      var svg = frame(job.time, job.params, { width: job.size.width, height: job.size.height }, makeKit(job.time, job.params, job.size, job.info));
      if (typeof svg !== "string" || svg.indexOf("<svg") === -1) throw new Error("The overlay did not return an SVG.");
      if (svg.length > ${SVG_LIMIT}) throw new Error("The overlay returned more than 2 MB of SVG.");
      reply = { type: "svg", id: job.id, svg: svg };
    } catch (error) {
      reply = { type: "error", id: job.id, error: String(error && error.message ? error.message : error).slice(0, 400) };
    }
    post(reply);
  };
  post({ type: "ready" });
})();
`;

/** The iframe's own script: makes the worker, keeps the time limit, rasterises SVG to pixels. */
const BOOT_SOURCE = String.raw`
(function () {
  var port = null;
  var worker = null;
  var workerUrl = URL.createObjectURL(new Blob([${JSON.stringify(WORKER_SOURCE)}], { type: "text/javascript" }));
  // The drawn part of a frame, found on a small copy and given room, so a lower third does not cost a whole frame's memory.
  var STEP = 8, scout = document.createElement("canvas");
  function drawnPart(image, size) {
    var w = Math.ceil(size.width / STEP), h = Math.ceil(size.height / STEP);
    if (scout.width !== w || scout.height !== h) { scout.width = w; scout.height = h; }
    var context = scout.getContext("2d", { willReadFrequently: true });
    context.clearRect(0, 0, w, h);
    context.drawImage(image, 0, 0, size.width / STEP, size.height / STEP);
    var data = context.getImageData(0, 0, w, h).data, x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (var y = 0, i = 3; y < h; y += 1) for (var x = 0; x < w; x += 1, i += 4) if (data[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
    if (x1 < 0) return { x: 0, y: 0, w: 1, h: 1 };
    var left = Math.max(0, (x0 - 3) * STEP), top = Math.max(0, (y0 - 3) * STEP);
    return { x: left, y: top, w: Math.min(size.width, (x1 + 4) * STEP) - left, h: Math.min(size.height, (y1 + 4) * STEP) - top };
  }
  function rasterise(svg, size, fontCss, compact) {
    if (fontCss) svg = svg.replace(/<svg[^>]*>/, function (open) { return open + "<style>" + fontCss + "</style>"; });
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      var image = new Image(size.width, size.height);
      image.onload = function () {
        try {
          var canvas = document.createElement("canvas");
          canvas.width = size.width; canvas.height = size.height;
          canvas.getContext("2d").drawImage(image, 0, 0, size.width, size.height);
          URL.revokeObjectURL(url);
          var part = compact ? drawnPart(image, size) : { x: 0, y: 0, w: size.width, h: size.height };
          createImageBitmap(canvas, part.x, part.y, part.w, part.h).then(function (bitmap) { resolve({ bitmap: bitmap, x: part.x, y: part.y }); }, reject);
        } catch (error) { reject(error); }
      };
      image.onerror = function () { URL.revokeObjectURL(url); reject(new Error("The SVG could not be drawn.")); };
      image.src = url;
    });
  }
  // Words only, as text: at most 60, at most 200 letters each. Never the SVG itself.
  function textsIn(svg) {
    var out = [], find = /<text\b([^>]*)>([\s\S]*?)<\/text>/g, match;
    while (out.length < 60 && (match = find.exec(svg))) {
      var px = /font-size="([\d.]+)/.exec(match[1]), body = match[2].replace(/<[^>]*>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim();
      if (body) out.push({ text: body.slice(0, 200), px: px ? Number(px[1]) : 0 });
    }
    return out;
  }
  function run(job) {
    var index = 0;
    var timer = 0;
    var drawn = new Map();
    function finish() { if (worker) { worker.terminate(); worker = null; } port.postMessage({ type: "done" }); }
    function failRest(message) {
      for (; index < job.times.length; index += 1) port.postMessage({ type: "frame", time: job.times[index], error: message });
      finish();
    }
    function next() {
      if (index >= job.times.length) return finish();
      var time = job.times[index];
      timer = setTimeout(function () {
        worker.terminate(); worker = null;
        failRest("The overlay took too long on this frame (limit " + job.frameMs + " ms).");
      }, job.frameMs);
      worker.postMessage({ type: "frame", id: index, time: time, code: job.code, params: job.params, size: job.size, seed: job.seed, info: job.info });
    }
    worker = new Worker(workerUrl);
    var loadTimer = setTimeout(function () { failRest("The overlay sandbox did not start in time."); }, job.loadMs);
    worker.onerror = function (event) { event.preventDefault(); clearTimeout(timer); clearTimeout(loadTimer); failRest("The overlay sandbox failed: " + (event.message || "unknown error")); };
    worker.onmessage = function (event) {
      var data = event.data || {};
      if (data.type === "ready") { clearTimeout(loadTimer); return next(); }
      if (data.id !== index) return;
      clearTimeout(timer);
      var time = job.times[index];
      if (data.type === "error") {
        port.postMessage({ type: "frame", time: time, error: String(data.error).replace(/[\u0000-\u001f]+/g, " ").slice(0, 300) });
        index += 1;
        return next();
      }
      var svg = String(data.svg);
      if (job.compact && drawn.has(svg)) {
        port.postMessage({ type: "frame", time: time, same: drawn.get(svg) });
        index += 1;
        return next();
      }
      rasterise(svg, job.size, job.fontCss, job.compact).then(function (picture) {
        if (job.compact) drawn.set(svg, index);
        port.postMessage({ type: "frame", time: time, bitmap: picture.bitmap, x: picture.x, y: picture.y, texts: job.read ? textsIn(svg) : undefined }, [picture.bitmap]);
        index += 1;
        next();
      }, function (error) {
        port.postMessage({ type: "frame", time: time, error: String(error && error.message ? error.message : error) });
        index += 1;
        next();
      });
    };
  }
  window.addEventListener("message", function (event) {
    if (event.source !== window.parent || port || !event.ports || !event.ports[0]) return;
    port = event.ports[0];
    port.onmessage = function (message) { if (message.data && message.data.type === "job") run(message.data); };
    port.postMessage({ type: "listening" });
  });
  window.parent.postMessage({ type: "cobble-overlay-sandbox-ready" }, "*");
})();
`;

const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "worker-src blob:",
  "img-src blob:",
  "style-src 'none'",
  "font-src 'none'",
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src blob:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

const BOOT_HTML = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>${BOOT_SOURCE}</script>`;

/** A stable 32-bit seed from text. */
export function seedOf(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash | 0;
}

/**
 * Render frames of one overlay in a fresh sandbox, then throw the sandbox
 * away. Frames come back in the order asked for.
 */
export function renderInSandbox(job: SandboxJob): Promise<SandboxFrame[]> {
  if (typeof document === "undefined" || typeof Worker === "undefined") {
    return Promise.resolve(job.times.map((time) => ({ time, error: "This browser cannot sandbox an overlay." })));
  }
  if (job.code.length > CODE_LIMIT) {
    return Promise.resolve(job.times.map((time) => ({ time, error: `The overlay is ${job.code.length} characters. The limit is ${CODE_LIMIT}.` })));
  }
  return new Promise((resolve) => {
    const frames: SandboxFrame[] = [];
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", "allow-scripts");
    iframe.setAttribute("aria-hidden", "true");
    iframe.setAttribute("tabindex", "-1");
    iframe.setAttribute("data-testid", "overlay-sandbox");
    iframe.style.cssText = "position:fixed;width:1px;height:1px;left:-10px;top:-10px;border:0;opacity:0;pointer-events:none;";
    iframe.srcdoc = BOOT_HTML;
    let settled = false;
    const channel = new MessageChannel();
    const add = (frame: SandboxFrame) => {
      frames.push(frame);
      job.onFrame?.(frame, frames.length - 1);
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(deadline);
      window.removeEventListener("message", onReady);
      channel.port1.close();
      iframe.remove();
      for (const time of job.times.slice(frames.length)) add({ time, error: "The overlay took too long and was stopped." });
      resolve(frames);
    };
    // The whole job, from the editor's side: if the iframe stops answering, it is removed.
    const deadline = window.setTimeout(finish, OVERLAY_LOAD_LIMIT_MS * 2 + job.times.length * (OVERLAY_FRAME_LIMIT_MS + 250));
    channel.port1.onmessage = (event: MessageEvent<{ type: string; time?: number; bitmap?: ImageBitmap; x?: number; y?: number; same?: number; texts?: Array<{ text: string; px: number }>; error?: string }>) => {
      const data = event.data;
      if (data.type === "listening") {
        channel.port1.postMessage({
          type: "job",
          code: job.code,
          params: JSON.parse(JSON.stringify(job.params ?? {})),
          size: { width: Math.round(job.size.width), height: Math.round(job.size.height) },
          times: job.times,
          seed: seedOf(job.seed),
          frameMs: OVERLAY_FRAME_LIMIT_MS,
          loadMs: OVERLAY_LOAD_LIMIT_MS,
          info: job.info ?? PLAIN_MADE_INFO,
          fontCss: job.fontCss ?? "",
          compact: job.compact === true,
          read: job.read === true,
        });
        return;
      }
      if (data.type === "frame" && typeof data.time === "number") {
        const earlier = typeof data.same === "number" ? frames[data.same] : undefined;
        if (earlier && "bitmap" in earlier) add({ ...earlier, time: data.time });
        else if (data.bitmap instanceof ImageBitmap) add({ time: data.time, bitmap: data.bitmap, x: data.x ?? 0, y: data.y ?? 0, ...(Array.isArray(data.texts) ? { texts: data.texts.slice(0, 60).map((item) => ({ text: String(item.text).slice(0, 200), px: Number(item.px) || 0 })) } : {}) });
        else add({ time: data.time, error: String(data.error ?? "The overlay failed.") });
        return;
      }
      if (data.type === "done") finish();
    };
    const onReady = (event: MessageEvent) => {
      if (event.source !== iframe.contentWindow || (event.data as { type?: string })?.type !== "cobble-overlay-sandbox-ready") return;
      window.removeEventListener("message", onReady);
      // The iframe's origin is opaque, so "*" is the only target that reaches it. Only the port is sent.
      iframe.contentWindow?.postMessage({ type: "port" }, "*", [channel.port2]);
    };
    window.addEventListener("message", onReady);
    document.body.appendChild(iframe);
  });
}

/** One frame's pixels, or its error. */
export async function renderOverlayIsolated(code: string, time: number, params: Record<string, unknown> = {}, size = { width: 1920, height: 1080 }): Promise<{ bitmap: ImageBitmap } | { error: string }> {
  const [frame] = await renderInSandbox({ code, params, size, times: [time], seed: code });
  if (!frame) return { error: "The overlay produced nothing." };
  return "error" in frame ? { error: frame.error } : { bitmap: frame.bitmap };
}
