/**
 * Runs one canvas in an iframe: sandbox="allow-scripts" (no same-origin, so no storage, no cookies, no reach into the
 * editor; no popups, forms, modals or top navigation) and the CSP from canvas-runtime.ts (no network at all). Sends
 * it the plan, again after every change, and answers its four calls through canvas-changes.ts. Plain DOM, so the dock
 * and canvas_look (which may need a canvas that is not on screen) share it.
 */
import type { PlanCanvas } from "@openreel/core";
import { autoSaveManager } from "../../services/auto-save";
import { listProjects } from "../../services/projects";
import { useInspirationStore } from "../../stores/inspiration-store";
import { useInstagramStore } from "../../stores/instagram-store";
import { useProjectStore } from "../../stores/project-store";
import { useStyleStore } from "../../stores/style-store";
import { currentSpeakingRate } from "../speaking-rate-store";
import { handleCanvasCall } from "./canvas-changes";
import { buildCanvasData, canvasLines, reelShots, styleForCanvas, type CanvasExtras } from "./canvas-data";
import { CANVAS_SANDBOX, HOLDER_DOCUMENT, canvasDocument } from "./canvas-runtime";
import { canvasHtml } from "./canvas-store";
import type { CanvasReel } from "./canvas-types";

export const themeNow = (): "light" | "dark" => {
  const set = document.documentElement.dataset.theme;
  if (set === "light" || set === "dark") return set;
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
};

const blobs = new Map<string, Promise<Blob | null>>();
function blobOf(url: string | undefined | null): Promise<Blob | null> {
  if (!url) return Promise.resolve(null);
  let pending = blobs.get(url);
  if (!pending) {
    pending = fetch(url).then((r) => (r.ok ? r.blob() : null), () => null);
    blobs.set(url, pending);
  }
  return pending;
}

let lastVideoCache: { forId: string; at: number; value: CanvasExtras["lastVideo"] } | null = null;
async function lastVideo(): Promise<CanvasExtras["lastVideo"]> {
  const openId = useProjectStore.getState().project.id;
  if (lastVideoCache && lastVideoCache.forId === openId && Date.now() - lastVideoCache.at < 60_000) return lastVideoCache.value;
  let value: CanvasExtras["lastVideo"];
  try {
    for (const saved of (await listProjects()).filter((p) => p.id !== openId).slice(0, 5)) {
      const record = await autoSaveManager.latestRecord(saved.id);
      const data = record ? (JSON.parse(record.data) as { videoPlan?: Parameters<typeof canvasLines>[0] }) : null;
      if (!data?.videoPlan?.plan?.lines?.length) continue;
      value = { name: saved.name, lines: canvasLines(data.videoPlan, currentSpeakingRate()).map(({ label, text, seconds, start }) => ({ label, text, seconds, start })) };
      break;
    }
  } catch {
    value = undefined;
  }
  lastVideoCache = { forId: openId, at: Date.now(), value };
  return value;
}

/** Studied reels and their frames (fetched through the bridge, as the Inspiration tab does), newest first, at most 4. */
async function reels(): Promise<CanvasReel[]> {
  const items = useInspirationStore.getState().items.filter((i) => i.status !== "failed" && (i.breakdown || i.source)).slice(-4).reverse();
  if (!items.length) return [];
  // Lazy: the Instagram client reaches the bridge client, which reaches the agent tools, which reach this file.
  const { igThumb } = await import("../../services/instagram/ig-api");
  return Promise.all(items.map(async (item) => {
    const thumb = item.source?.thumb ? await igThumb(item.source.thumb).then(blobOf, () => null) : null;
    const b = item.breakdown;
    const breakdown = b ? [`Hook: ${b.hook}`, `Format: ${b.format}`, `Pace: ${b.pace}`, `Captions: ${b.captions}`, `Length: ${b.length}`, `Payoff: ${b.payoff}`].join(" ") : undefined;
    const seconds = Number.parseFloat(b?.length ?? "") || undefined;
    return {
      id: item.id,
      name: item.source?.handle ? `@${item.source.handle} · ${item.name}` : item.name,
      ...(item.source?.url ? { url: item.source.url } : {}),
      ...(breakdown ? { breakdown } : {}),
      ...(seconds ? { seconds } : {}),
      shots: reelShots(item.transcript, seconds),
      frames: thumb ? [thumb as unknown as string] : [],
    };
  }));
}

/** Everything besides the plan, best effort: a canvas still draws when any of it is missing. */
/** Whether Check the cut was run on this video on this computer (review-store.ts keeps it under this name). */
function hasReview(): boolean {
  try {
    const mine = `cobble-review:${useProjectStore.getState().project.id}:`;
    return Object.keys(localStorage).some((key) => key.startsWith(mine));
  } catch {
    return false;
  }
}

async function besideNumbers(): Promise<CanvasExtras["beside"]> {
  const [{ lastVideoBefore }, { readCut }, { shapeRows }, { cutShape }, { translateNow }] = await Promise.all([import("../../services/last-video"), import("../../cut-review/cut-shape"), import("../../components/video-plan/check/BesideLast"), import("@openreel/core"), import("@openreel/i18n/translate")]);
  const { project } = useProjectStore.getState();
  const last = await lastVideoBefore(project.id);
  return last?.shape ? { name: last.name, rows: shapeRows(translateNow, cutShape(readCut(project)), last.shape) } : undefined;
}

export async function canvasExtras(): Promise<CanvasExtras> {
  const { project } = useProjectStore.getState();
  const style = useStyleStore.getState();
  const active = style.styles.find((s) => s.id === style.activeId);
  const thumbs: Record<string, Blob> = {};
  for (const match of project.videoPlan?.matches ?? []) {
    const media = match.speech ? project.mediaLibrary.items.find((m) => m.id === match.speech!.mediaId) : undefined;
    const blob = await blobOf(media?.thumbnailUrl);
    if (blob) thumbs[match.lineId] = blob;
  }
  const [reelList, last] = await Promise.all([reels().catch(() => []), lastVideo()]);
  const username = useInstagramStore.getState().myHandle?.trim();
  // Lazy: the review reaches the bridge client, which reaches the agent tools, which reach this file.
  // Only for a video that has one: waiting for that code would redraw every other view a moment after it opens.
  const review = hasReview() ? await import("../../cut-review/review-page").then(({ reviewForPage }) => reviewForPage(), () => undefined) : undefined;
  // This cut's numbers beside the last finished video's, once there is a cut and a kept video.
  const beside = project.timeline.tracks.some((track) => track.clips.length > 0) ? await besideNumbers().catch(() => undefined) : undefined;
  return { ...(beside ? { beside } : {}), ...(review ? { review } : {}), style: styleForCanvas(active), reels: reelList, lastVideo: last, ...(username ? { username } : {}), thumbs: thumbs as unknown as Record<string, string> };
}

export interface CanvasFrameHandle {
  /** The canvas's own frame (sandboxed), inside the holder. */
  readonly iframe: HTMLIFrameElement;
  /** The editor's own frame the canvas sits in: its CSP stops the canvas navigating itself away (canvas-runtime.ts). */
  readonly holder: HTMLIFrameElement;
  /** The canvas's own PNG of itself (data: URL), drawn inside the sandbox. */
  look: (timeoutMs?: number) => Promise<string>;
  /** Errors the canvas's script reported, newest last. */
  errors: () => readonly string[];
  /** Ask for the canvas's page again (after its page changed). */
  reload: (canvas: PlanCanvas) => void;
  destroy: () => void;
}

/** Live frames by canvas id, so canvas_look can use the one on screen. */
export const liveFrames = new Map<string, CanvasFrameHandle>();

export function mountCanvasFrame(container: HTMLElement, canvas: PlanCanvas, options: { onBlocked?: (why: string) => void; register?: boolean } = {}): CanvasFrameHandle {
  // Prompt 23: the holder, same-origin with the editor and without scripts. A frame's navigation is checked against
  // the CSP of the page that holds it before any request goes out, so frame-src 'none' here stops the canvas leaving.
  const holder = document.createElement("iframe");
  holder.setAttribute("title", canvas.title);
  holder.dataset.testid = "canvas-holder";
  holder.className = "cb-canvas-frame";
  holder.srcdoc = HOLDER_DOCUMENT;
  const iframe = document.createElement("iframe");
  iframe.setAttribute("sandbox", CANVAS_SANDBOX);
  iframe.setAttribute("referrerpolicy", "no-referrer");
  iframe.setAttribute("allow", "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'");
  iframe.setAttribute("title", canvas.title);
  iframe.dataset.testid = "canvas-frame";
  iframe.dataset.canvasId = canvas.id;

  let current = canvas;
  let loads = 0;
  let ready = false;
  let stopped = false;
  const errors: string[] = [];
  const looks = new Map<string, { resolve: (png: string) => void; reject: (error: Error) => void }>();
  let lookSeq = 0;

  const post = (message: unknown) => { if (!stopped) iframe.contentWindow?.postMessage(message, "*"); };
  let sending = 0;
  const send = async () => {
    const mine = ++sending;
    const extras = await canvasExtras().catch(() => ({}) as CanvasExtras);
    // What Cobble knows goes to its own built-in page only: a page Claude wrote never gets it.
    const memory = current.template === "knows" && !current.html ? await import("../../services/buddy/knows").then(({ memoryForPage }) => memoryForPage(), () => []) : undefined;
    if (mine !== sending || !ready) return;
    const { project } = useProjectStore.getState();
    sentFor = signature();
    post({ cobble: 1, type: "data", data: buildCanvasData({ canvas: { id: current.id, title: current.title }, project, rate: currentSpeakingRate(), theme: themeNow(), extras: memory ? { ...extras, memory } : extras }) });
  };
  const block = (why: string) => {
    stopped = true;
    iframe.remove();
    options.onBlocked?.(why);
  };

  const onMessage = (event: MessageEvent) => {
    if (event.source !== iframe.contentWindow || stopped) return;
    const m = event.data as { cobble?: unknown; type?: unknown; reqId?: unknown; payload?: unknown } | null;
    if (!m || typeof m !== "object" || m.cobble !== 1) return;
    if (m.type === "ready") { ready = true; void send(); return; }
    if (m.type === "error") {
      const message = (m.payload as { message?: unknown } | undefined)?.message;
      errors.push(String(message ?? "error").slice(0, 300));
      if (errors.length > 20) errors.shift();
      return;
    }
    if (typeof m.reqId !== "string" || m.reqId.length > 64) return;
    if (m.type === "png") {
      const waiting = looks.get(m.reqId);
      looks.delete(m.reqId);
      const payload = m.payload as { png?: unknown; error?: unknown } | undefined;
      if (!waiting) return;
      if (typeof payload?.png === "string" && payload.png.startsWith("data:image/png;base64,")) waiting.resolve(payload.png);
      else waiting.reject(new Error(typeof payload?.error === "string" ? payload.error.slice(0, 200) : "The view sent no picture."));
      return;
    }
    // A click or key in the canvas gives this page the browser's user activation too; a script alone never does.
    const gesture = Boolean((navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive);
    void handleCanvasCall(m.type, m.payload, gesture).then((result) => post({ cobble: 1, type: "result", reqId: m.reqId, result }));
  };
  window.addEventListener("message", onMessage);
  iframe.addEventListener("load", () => {
    loads += 1;
    // The first load is our page. Any other means the canvas navigated its frame away: stop it.
    if (loads > 1 && !stopped) block("This view tried to leave its page, so Cobble stopped it.");
  });

  // What the canvas was last sent about: the plan's content and the video's name. A store change is not always a new
  // plan object, so the content decides.
  const signature = () => { const { project } = useProjectStore.getState(); return `${project.name}\u0000${JSON.stringify(project.videoPlan ?? null)}`; };
  let sentFor = signature();
  const unsubscribe = useProjectStore.subscribe(() => {
    const now = signature();
    if (now !== sentFor) { sentFor = now; void send(); }
    const state = useProjectStore.getState();
    const mine = state.project.planCanvases?.find((c) => c.id === current.id);
    if (mine && mine.title !== current.title) { current = mine; void send(); }
  });
  const themeWatch = new MutationObserver(() => void send());
  themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  let held = false;
  let pending: PlanCanvas | null = canvas;
  const load = (canvas: PlanCanvas) => {
    current = canvas;
    if (!held) { pending = canvas; return; }
    loads = 0;
    ready = false;
    stopped = false;
    // The page first, then into the holder: one load only (a second means the canvas navigated away).
    iframe.srcdoc = canvasDocument(canvasHtml(canvas), themeNow());
    const body = holder.contentDocument?.body;
    if (body && !iframe.isConnected) body.appendChild(iframe);
  };
  holder.addEventListener("load", () => {
    // Chrome may first fire load for the frame's initial about:blank; the holder is ready once its own page is in.
    if (held || holder.contentDocument?.URL !== "about:srcdoc") return;
    held = true;
    const next = pending;
    pending = null;
    if (next) load(next);
  });
  container.appendChild(holder);

  const handle: CanvasFrameHandle = {
    iframe,
    holder,
    errors: () => [...errors],
    reload: (next) => load(next),
    look: (timeoutMs = 8000) => new Promise<string>((resolve, reject) => {
      const reqId = `look-${++lookSeq}`;
      const timer = window.setTimeout(() => { looks.delete(reqId); reject(new Error("The view did not draw itself in time.")); }, timeoutMs);
      looks.set(reqId, { resolve: (png) => { window.clearTimeout(timer); resolve(png); }, reject: (error) => { window.clearTimeout(timer); reject(error); } });
      const ask = () => post({ cobble: 1, type: "look", reqId });
      if (ready) ask();
      else {
        const wait = window.setInterval(() => { if (ready) { window.clearInterval(wait); window.setTimeout(ask, 300); } }, 50);
        window.setTimeout(() => window.clearInterval(wait), timeoutMs);
      }
    }),
    destroy: () => {
      stopped = true;
      window.removeEventListener("message", onMessage);
      unsubscribe();
      themeWatch.disconnect();
      holder.remove();
      if (liveFrames.get(canvas.id) === handle) liveFrames.delete(canvas.id);
    },
  };
  if (options.register !== false) liveFrames.set(canvas.id, handle);
  return handle;
}

/** A picture of a canvas: from the one on screen, or from one drawn off screen at that width. */
export async function lookAtCanvas(canvas: PlanCanvas, width = 720, height = 1000): Promise<{ png: string; errors: readonly string[] }> {
  const live = liveFrames.get(canvas.id);
  if (live && live.holder.isConnected && live.holder.clientWidth > 0) return { png: await live.look(), errors: live.errors() };
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  Object.assign(box.style, { position: "fixed", left: "-10000px", top: "0", width: `${width}px`, height: `${height}px`, pointerEvents: "none" });
  document.body.appendChild(box);
  const frame = mountCanvasFrame(box, canvas, { register: false });
  Object.assign(frame.holder.style, { width: `${width}px`, height: `${height}px`, border: "0" });
  try {
    // Give its data (frames, thumbnails) a moment to arrive and draw.
    await new Promise((r) => window.setTimeout(r, 600));
    return { png: await frame.look(), errors: frame.errors() };
  } finally {
    frame.destroy();
    box.remove();
  }
}
