import { useEffect, useReducer, useRef, useState } from "react";
import { useAgentActivity, type AgentRequest } from "../../stores/agent-activity-store";
import { useTimelineStore } from "../../stores/timeline-store";
import { useProjectStore } from "../../stores/project-store";
import { workOf } from "../../agent-bridge/agent-work";
import { useVersions } from "../../stores/versions-store";
import { Cobble } from "../brand/Cobble";
import { chatVersion, useAtWork } from "./chat-version";

/**
 * Shows the agent's real work: a cursor that glides to what it is changing,
 * clips that slide, and new things that fade in. Every movement starts from a
 * tool call that arrived over the bridge. It is only drawn over the page: it
 * takes no clicks, changes nothing in the project, and no export contains it.
 */

export const SLIDE_MS = 280;
const EASE = "cubic-bezier(0.2, 0, 0, 1)";
const PROGRAM = 'canvas[aria-label^="Program frame"]';

function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return reduced;
}

const find = (id: string) => document.querySelector<HTMLElement>(`[data-timeline-item-id="${CSS.escape(id)}"]`);

/** The middle of what the call is about, kept inside the part of the page that shows it. */
function pointOf(request: AgentRequest): { x: number; y: number } | null {
  const scroll = document.querySelector('[data-testid="timeline-tracks-scroll"]');
  const item = request.item ? find(request.item) : null;
  const area = item ?? {
    timeline: scroll,
    preview: document.querySelector(PROGRAM),
    library: document.querySelector("#editor-panel-media"),
    versions: document.querySelector('[data-testid="open-variations"]') ?? document.querySelector('[data-testid="version-picker"]') ?? document.querySelector(PROGRAM),
  }[request.area];
  const box = area?.getBoundingClientRect();
  if (!box || box.width === 0) return null;
  let x = box.left + Math.min(box.width / 2, 120);
  let y = box.top + box.height / 2;
  if (!item && request.area === "preview") {
    x = box.left + box.width / 2;
    y = box.top + box.height * 0.75;
  }
  const bounds = item ? scroll?.getBoundingClientRect() : undefined;
  if (bounds) {
    x = Math.min(Math.max(x, bounds.left + 12), bounds.right - 12);
    y = Math.min(Math.max(y, bounds.top + 12), bounds.bottom - 12);
  }
  return { x, y };
}

let pointersDown = 0;

/** Slide what moved from where it was, and fade in what is new. */
function showChange(request: AgentRequest): void {
  const { change } = request;
  // A person who is dragging right now is looking at their own hand. Do not move things under it.
  if (!change || pointersDown > 0) return;
  const { pixelsPerSecond } = useTimelineStore.getState();
  const { items: places } = workOf(useProjectStore.getState().project);
  const items = [
    ...change.moved.map(({ id, from }) => ({ id, from: from as number | null })),
    ...change.added.map((id) => ({ id, from: null as number | null })),
  ];
  for (const { id, from } of items) {
    const element = find(id);
    if (!element) continue;
    if (from === null) {
      element.animate([{ opacity: 0 }, { opacity: 1 }], { id: "cobble-agent-fade", duration: SLIDE_MS, easing: "ease-out" });
      continue;
    }
    const start = places.get(id)?.start;
    if (start === undefined) continue;
    // `translate` adds to the item's own transform, which places it on the timeline.
    element.animate([{ translate: `${(from - start) * pixelsPerSecond}px 0` }, { translate: "0 0" }], { id: "cobble-agent-slide", duration: SLIDE_MS, easing: EASE });
  }
}

export function AgentAtWork() {
  const animate = useAgentActivity((state) => state.animate);
  const reduced = useReducedMotion();
  return animate && !reduced ? <Drawn /> : null;
}

function Drawn() {
  const versionId = useVersions((state) => state.set.currentId);
  // One cursor for each version being worked on, shown only for the one on screen.
  const request = useAgentActivity((state) => state.byVersion[versionId]);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [walks] = useState(() => chatVersion() === "2");
  const [, moved] = useReducer((n: number) => n + 1, 0);
  const picture = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const down = (event: PointerEvent) => { if (event.isPrimary) pointersDown = 1; };
    const up = () => { pointersDown = 0; };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", up, true);
    return () => {
      pointersDown = 0;
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", up, true);
    };
  }, []);

  // Acts on calls as they arrive, never on one from before: bringing a version to the front, or turning this back on, replays nothing.
  useEffect(() => {
    let frame = 0;
    const act = (call: AgentRequest) => {
      cancelAnimationFrame(frame);
      if (call.state === "running") keepPicture(picture);
      let tries = 0;
      const show = () => {
        const missing = call.state === "done" && call.change?.added.some((id) => !find(id));
        if (missing && (tries += 1) < 6) {
          frame = requestAnimationFrame(show);
          return;
        }
        const point = pointOf(call);
        if (point) setAt(point);
        if (call.state !== "done") return;
        showChange(call);
        if (call.change?.picture) fadePicture(picture);
      };
      frame = requestAnimationFrame(show);
    };
    setAt(null);
    const stop = useAgentActivity.subscribe((state, before) => {
      const call = state.byVersion[versionId];
      if (call === before.byVersion[versionId]) return;
      if (call) act(call);
      else setAt(null);
    });
    return () => {
      stop();
      cancelAnimationFrame(frame);
    };
  }, [versionId]);

  // The timeline changed size under it (a panel opened, the window): it finds its place again.
  useEffect(() => {
    const head = walks && request ? document.querySelector('[data-testid="timeline-head"]') : null;
    if (!head || typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(moved);
    sizes.observe(head);
    return () => sizes.disconnect();
  }, [walks, Boolean(request)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Version 2: Cobble itself stands on the timeline's bar, above what it is changing; never on the picture.
  // It keeps to the empty middle of the timeline's own bar, so it covers no control and no clip.
  const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
  const bar = walks && at ? rect('[data-testid="timeline-head"]') : undefined;
  const edge = bar && { bottom: bar.bottom, left: (rect(".cb-tl-tools")?.right ?? bar.left) + 32, right: Math.max((rect(".cb-tl-zoom")?.left ?? bar.right) - 32, 0) };
  const walking = Boolean(request && at && edge);
  useEffect(() => { useAtWork.setState({ away: walking }); return () => useAtWork.setState({ away: false }); }, [walking]);
  if (!request || !at) return null;
  if (edge) {
    const x = Math.min(Math.max(at.x, edge.left), edge.right);
    return (
      <div data-testid="agent-cursor" data-version-id={versionId} data-tool={request.tool} className="cb-walk"
        style={{ transform: `translate(${x - 24}px, ${edge.bottom - 38}px)`, transition: `transform 320ms ${EASE}` }}>
        <Cobble size={48} place="timeline" />
        <span style={x > edge.right - 200 ? { order: -1 } : undefined}>{request.summary}</span>
      </div>
    );
  }
  return (
    <div
      data-testid="agent-cursor"
      data-version-id={versionId}
      data-tool={request.tool}
      aria-hidden
      className="pointer-events-none fixed left-0 top-0 z-[52] flex items-start"
      style={{ transform: `translate(${at.x}px, ${at.y}px)`, transition: `transform 320ms ${EASE}`, willChange: "transform" }}
    >
      <svg width="20" height="22" viewBox="0 0 20 22" style={{ filter: "drop-shadow(0 1px 2px color-mix(in srgb, var(--footage-bg) 50%, transparent))" }}>
        <path d="M2 2 L17 10.5 L10 12 L6.5 18.5 Z" fill="var(--text)" stroke="var(--bg)" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
      <span className="mt-4 whitespace-nowrap rounded-full px-2 py-0.5 text-[13px] font-medium" style={{ background: "var(--text)", color: "var(--bg)", boxShadow: "0 1px 4px rgb(0 0 0 / .4)", transform: at.x > window.innerWidth - 200 ? "translateX(calc(-100% - 20px))" : undefined }}>
        {request.summary}
      </span>
    </div>
  );
}

/** Copy the picture as it is before the edit, so what the edit adds can fade in over it. */
function keepPicture(kept: { current: HTMLCanvasElement | null }): void {
  kept.current = null;
  if (useTimelineStore.getState().playbackState === "playing") return;
  const program = document.querySelector<HTMLCanvasElement>(PROGRAM);
  if (!program?.width || !program.height) return;
  const copy = document.createElement("canvas");
  copy.width = Math.min(program.width, 720);
  copy.height = Math.round(program.height * (copy.width / program.width));
  copy.getContext("2d")?.drawImage(program, 0, 0, copy.width, copy.height);
  copy.dataset.playhead = String(useTimelineStore.getState().playheadPosition);
  kept.current = copy;
}

/** Lay the old picture over the new one and fade it out. */
function fadePicture(kept: { current: HTMLCanvasElement | null }): void {
  const old = kept.current;
  kept.current = null;
  const program = document.querySelector<HTMLCanvasElement>(PROGRAM);
  const box = program?.getBoundingClientRect();
  // Over the editor only, never over something opened on top of it.
  if (!old || !box?.width || document.querySelector('[role="dialog"]') || pointersDown > 0 || old.dataset.playhead !== String(useTimelineStore.getState().playheadPosition)) return;
  old.setAttribute("aria-hidden", "true");
  old.dataset.testid = "agent-picture-fade";
  old.style.cssText = `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px;pointer-events:none;z-index:25`;
  document.body.appendChild(old);
  const fade = old.animate([{ opacity: 1 }, { opacity: 0 }], { id: "cobble-agent-picture", duration: 300, easing: "ease-in", fill: "forwards" });
  fade.onfinish = fade.oncancel = () => old.remove();
}
