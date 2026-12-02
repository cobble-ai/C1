/**
 * Overlay code runs in a worker, not on the page. Nothing from the project is
 * sent in. fetch, document, and window are local undefined bindings, and the
 * worker is replaced if a frame does not finish.
 */

const SOURCE = `
self.fetch = undefined;
self.onmessage = (event) => {
  try {
    const math = Object.create(Math);
    math.random = () => { throw new Error("unseeded randomness is blocked"); };
    const run = new Function("math", "time", "code", [
      '"use strict";',
      "const Math = math;",
      "const fetch = undefined;",
      "const document = undefined;",
      "const window = undefined;",
      "const localStorage = undefined;",
      "const XMLHttpRequest = undefined;",
      "const WebSocket = undefined;",
      "const frame = eval('(' + code + ')');",
      "if (typeof frame !== 'function') throw new Error('The overlay must be a function of time.');",
      "return frame(time);",
    ].join("\\n"));
    const svg = run(math, event.data.time, event.data.code);
    self.postMessage(typeof svg === "string" && svg.includes("<svg") ? { svg } : { error: "The overlay did not return an SVG." });
  } catch (error) {
    self.postMessage({ error: error && error.message ? error.message : String(error) });
  }
};
`;

let worker: Worker | null = null;

function overlayWorker(): Worker {
  if (worker) return worker;
  const url = URL.createObjectURL(new Blob([SOURCE], { type: "text/javascript" }));
  worker = new Worker(url);
  return worker;
}

export function renderOverlayIsolated(code: string, time: number): Promise<{ svg: string } | { error: string }> {
  if (typeof Worker === "undefined") return Promise.resolve({ error: "This browser cannot sandbox an overlay." });
  const current = overlayWorker();
  return new Promise((resolve) => {
    const finish = (value: { svg: string } | { error: string }) => {
      clearTimeout(timer);
      current.removeEventListener("message", onMessage);
      resolve(value);
    };
    const onMessage = (event: MessageEvent<{ svg?: string; error?: string }>) => {
      if (event.data.error) finish({ error: event.data.error });
      else if (event.data.svg) finish({ svg: event.data.svg });
      else finish({ error: "The overlay did not return an SVG." });
    };
    const timer = setTimeout(() => {
      current.terminate();
      worker = null;
      finish({ error: "The overlay took too long on this frame." });
    }, 1_000);
    current.addEventListener("message", onMessage);
    current.postMessage({ code, time });
  });
}
