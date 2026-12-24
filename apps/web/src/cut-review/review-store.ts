/**
 * Prompt 25, part 2: one review of the cut on screen. Four lenses, their findings, what the person ignored, and what
 * the last rerun fixed. Shared by the Check the cut panel, the markers on the timeline, the top bar's count and the
 * agent's tools. Kept on this computer per project and version; a review never changes the project by itself.
 */
import { create } from "zustand";
import {
  inspirationFindings,
  keepIds,
  openFindings,
  rerunCounts,
  REVIEW_LENSES,
  round1,
  soundFindings,
  soundNumber,
  type CheckItem,
  type Closeness,
  type CutComparison,
  type CutInput,
  type Finding,
  type FirstWatch,
  type Project,
  type ReviewLens,
  type SoundReport,
} from "@openreel/core";
import { useProjectStore } from "../stores/project-store";
import { useVersions } from "../stores/versions-store";
import { usePanel } from "../agent-bridge/agent-panel";
import { getBridgeSnapshot } from "../agent-bridge/client";
import { cutStretch } from "../agent-bridge/session";
import { runPlanActions } from "../video-plan/plan-commands";
import { recheckPlan, usePlanCheck } from "../video-plan/plan-check-store";
import { undoChange, useThePlan } from "../video-plan/plan-check-actions";
import { anchorsOf, cutStamp, placed, type FindingAnchors } from "./anchors";
import { compareWithReel, reelFor } from "./cut-shape";
import { runFirstWatch } from "./first-watch-run";
import { contentSeconds, measureCutSound, planSoundFix } from "./sound";

export type LensStatus = "idle" | "running" | "done" | "error";
export type LensStep = "plan" | "mix" | "voice" | "music" | "peaks" | "compare" | "frames" | "watching" | "comparing";

export interface LensState {
  readonly status: LensStatus;
  readonly step?: LensStep;
  readonly startedAt?: number;
  readonly error?: string;
  readonly findings: readonly Finding[];
  readonly anchors: Readonly<Record<string, FindingAnchors>>;
  /** The cut it looked at. */
  readonly stamp?: string;
  /** What the last rerun said; null before one. */
  readonly counts?: { readonly fixed: number; readonly left: number } | null;
}

/** What a fix did: its number before and after, measured again, and the undo step it made. */
export interface Fixed {
  readonly kind: "changed" | "asked";
  readonly before?: number;
  readonly after?: number;
  readonly unit?: string;
  readonly undoAt?: number;
  readonly undoGroup?: string;
}

interface Saved {
  readonly lenses: Record<ReviewLens, LensState>;
  readonly ignored: Readonly<Record<string, true>>;
  readonly closeness: Closeness;
  readonly reelId: string | null;
  readonly sound: SoundReport | null;
  readonly watch: { readonly watch: FirstWatch; readonly meant?: string; readonly matches: boolean | null } | null;
}

export interface ReviewState extends Saved {
  readonly key: string;
  readonly comparison: { readonly comparison: CutComparison; readonly cut: CutInput; readonly reelId: string } | null;
  readonly fixed: Readonly<Record<string, Fixed>>;
  /** The finding whose fix is being made. */
  readonly fixing: string | null;
  readonly fixError: { readonly id: string; readonly text: string } | null;
  /** The finding clicked last. */
  readonly selected: string | null;
}

const IDLE: LensState = { status: "idle", findings: [], anchors: {} };
const fresh = (): Saved => ({ lenses: { plan: IDLE, inspiration: IDLE, viewer: IDLE, sound: IDLE }, ignored: {}, closeness: "close", reelId: null, sound: null, watch: null });
const PREFIX = "cobble-review:";

const keyNow = () => `${useProjectStore.getState().project.id}:${useVersions.getState().set.currentId}`;

function load(key: string): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFIX + key) ?? "null") as Partial<Saved> | null;
    if (!raw?.lenses) return fresh();
    const base = fresh();
    for (const lens of REVIEW_LENSES) if (raw.lenses[lens]?.status === "done") base.lenses[lens] = raw.lenses[lens];
    return { ...base, ignored: raw.ignored ?? {}, closeness: raw.closeness ?? "close", reelId: raw.reelId ?? null, sound: raw.sound ?? null, watch: raw.watch ?? null };
  } catch {
    return fresh();
  }
}

export const useReview = create<ReviewState>(() => ({ key: "", ...fresh(), comparison: null, fixed: {}, fixing: null, fixError: null, selected: null }));

function save(): void {
  const { key, lenses, ignored, closeness, reelId, sound, watch } = useReview.getState();
  if (!key) return;
  try { localStorage.setItem(PREFIX + key, JSON.stringify({ lenses, ignored, closeness, reelId, sound, watch })); } catch { /* Holds until the page closes. */ }
}

let stopRun: AbortController | null = null;

/** Follow the project and version on screen: each has its own review. Returns the review of the one open now. */
export function openReview(): ReviewState {
  const key = keyNow();
  if (useReview.getState().key !== key) {
    stopRun?.abort();
    stopRun = null;
    useReview.setState({ key, ...load(key), comparison: null, fixed: {}, fixing: null, fixError: null, selected: null });
  }
  return useReview.getState();
}

const setLens = (lens: ReviewLens, change: Partial<LensState>) => useReview.setState((s) => ({ lenses: { ...s.lenses, [lens]: { ...s.lenses[lens], ...change } } }));
const projectNow = (): Project => useProjectStore.getState().project;

/* ---- The plan's items as findings: for the markers, the counts and the agent. The panel shows today's cards. ---- */

/** The open plan items that point at a moment. */
export function planFindings(items: readonly CheckItem[] = usePlanCheck.getState().items, seconds = contentSeconds(projectNow())): Finding[] {
  return items.filter((item) => item.state === "open").map((item): Finding => {
    const at = Math.min(Math.max(0, item.start ?? 0), seconds);
    const oneClick = item.kind === "layout" || item.kind === "text" || item.kind === "clip" || item.kind === "auto-change";
    return {
      id: `plan:${item.id}`, lens: "plan", kind: item.kind, at, ...(item.end === undefined ? {} : { end: Math.min(Math.max(at, item.end), seconds) }),
      text: `Plan: ${item.plan} Cut: ${item.cut}`, params: { ...(item.label ? { label: item.label } : {}) },
      ...(oneClick ? { fix: { kind: "plan", itemId: item.id } as const } : {}),
    };
  });
}

/** What a lens still has open. A fixed one is still listed until the next run, but it no longer counts. */
export function openOf(lens: ReviewLens, state: ReviewState = useReview.getState(), planItems: readonly CheckItem[] = usePlanCheck.getState().items): Finding[] {
  if (lens === "plan") return planFindings(planItems);
  return openFindings(state.lenses[lens].findings, state.ignored).filter((finding) => state.fixed[finding.id]?.kind !== "changed");
}

/** A finding with its times as they are in the cut now; null when its moment is gone. */
export function placedNow(finding: Finding, state: ReviewState = useReview.getState(), project: Project = projectNow()): Finding | null {
  return finding.lens === "plan" ? finding : placed(project, finding, state.lenses[finding.lens].anchors[finding.id]);
}

/** Whether the cut changed since a lens looked at it. */
export const isStale = (state: LensState, lens: ReviewLens, project: Project): boolean => state.status === "done" && !!state.stamp && state.stamp !== cutStamp(project, lens);

/* ---- Running a lens ---- */

async function look(lens: ReviewLens, project: Project, signal: AbortSignal): Promise<Finding[]> {
  const step = (name: LensStep) => setLens(lens, { step: name });
  if (lens === "plan") {
    recheckPlan();
    return planFindings();
  }
  if (lens === "sound") {
    const sound = await measureCutSound(project, { signal, onStep: step });
    useReview.setState({ sound });
    return soundFindings(sound);
  }
  if (lens === "inspiration") {
    const reel = reelFor(useReview.getState().reelId);
    if (!reel) throw new Error(NO_REEL);
    const { comparison, cut } = compareWithReel(project, reel);
    useReview.setState({ comparison: { comparison, cut, reelId: reel.id }, reelId: reel.id });
    return inspirationFindings(comparison, cut, useReview.getState().closeness);
  }
  // The viewer hears what was measured; measure now when it was not, or when the cut changed since.
  const before = useReview.getState();
  let sound = before.lenses.sound.stamp === cutStamp(project, "sound") ? before.sound : null;
  sound ??= await measureCutSound(project, { signal, onStep: step }).catch((error: unknown) => {
    if (signal.aborted) throw error;
    return null;
  });
  const result = await runFirstWatch(project, sound, { signal, onStep: step });
  useReview.setState({ watch: { watch: result.watch, ...(result.meant ? { meant: result.meant } : {}), matches: result.matches } });
  return result.findings;
}

export const NO_REEL = "There is no studied reel to compare with yet.";
const FIRST_STEP: Record<ReviewLens, LensStep> = { plan: "plan", sound: "mix", inspiration: "compare", viewer: "frames" };
/** The order of a run of all four: quick and measured first, the first watch last (it hears the sound's numbers). */
export const RUN_ORDER: readonly ReviewLens[] = ["plan", "sound", "inspiration", "viewer"];

export const reviewRunning = (state: ReviewState = useReview.getState()): boolean => REVIEW_LENSES.some((lens) => state.lenses[lens].status === "running");

/**
 * Runs lenses one after another; each one's findings show as soon as it is done. One lens failing never stops the
 * others. False when a run is already going or there is nothing to look at.
 */
export async function runReview(lenses: readonly ReviewLens[] = RUN_ORDER): Promise<boolean> {
  const { key } = openReview();
  if (reviewRunning() || useReview.getState().fixing || !(contentSeconds(projectNow()) > 0)) return false;
  const run = new AbortController();
  stopRun = run;
  for (const lens of RUN_ORDER.filter((item) => lenses.includes(item))) {
    if (run.signal.aborted) break;
    const old = useReview.getState().lenses[lens];
    const again = old.status === "done" || !!old.stamp;
    const project = projectNow();
    setLens(lens, { status: "running", step: FIRST_STEP[lens], startedAt: Date.now(), error: undefined });
    try {
      const found = keepIds(old.findings, await look(lens, project, run.signal));
      if (run.signal.aborted || useReview.getState().key !== key) throw new DOMException("Stopped", "AbortError");
      const now = projectNow();
      setLens(lens, {
        status: "done", step: undefined, findings: found, stamp: cutStamp(project, lens),
        anchors: Object.fromEntries(found.map((finding) => [finding.id, anchorsOf(now, finding)])),
        counts: again ? rerunCounts(old.findings, found, useReview.getState().ignored) : null,
      });
      // What was fixed is measured now: the cards of the last round go.
      const ids = new Set(old.findings.map((finding) => finding.id));
      useReview.setState((s) => ({ fixed: Object.fromEntries(Object.entries(s.fixed).filter(([id]) => !ids.has(id))) }));
    } catch (error) {
      if (useReview.getState().key !== key) return false;
      if (run.signal.aborted) setLens(lens, { status: old.stamp ? "done" : "idle", step: undefined });
      else setLens(lens, { status: "error", step: undefined, error: error instanceof Error ? error.message : "It stopped. Run it again." });
    }
    save();
  }
  if (stopRun === run) stopRun = null;
  return true;
}

export function stopReview(): void {
  stopRun?.abort();
}

/** "How close?": the same numbers, and which of their differences are worth a finding. */
export function setCloseness(closeness: Closeness): void {
  useReview.setState({ closeness });
  const { comparison, lenses } = useReview.getState();
  if (lenses.inspiration.status === "done") {
    const made = comparison ?? compareNow();
    if (made) {
      const findings = inspirationFindings(made.comparison, made.cut, closeness);
      const project = projectNow();
      setLens("inspiration", { findings, anchors: Object.fromEntries(findings.map((finding) => [finding.id, anchorsOf(project, finding)])), counts: null });
    }
  }
  save();
}

/** The comparison to draw, worked out again after a reload (only findings are kept). */
export function compareNow(): ReviewState["comparison"] {
  const reel = reelFor(useReview.getState().reelId);
  if (!reel || !(contentSeconds(projectNow()) > 0)) return null;
  const made = { ...compareWithReel(projectNow(), reel), reelId: reel.id };
  useReview.setState({ comparison: made });
  return made;
}

export function pickReel(reelId: string): void {
  useReview.setState({ reelId, comparison: null });
  save();
  void runReview(["inspiration"]);
}

/* ---- Ignore, Fix, Undo ---- */

export function ignoreFinding(id: string, ignore = true): void {
  useReview.setState((s) => {
    const { [id]: _gone, ...rest } = s.ignored;
    return { ignored: ignore ? { ...rest, [id]: true } : rest };
  });
  save();
}

export const findingById = (id: string): Finding | undefined =>
  id.startsWith("plan:") ? planFindings().find((finding) => finding.id === id) : REVIEW_LENSES.flatMap((lens) => useReview.getState().lenses[lens].findings).find((finding) => finding.id === id);

const history = () => useProjectStore.getState().actionExecutor.getHistory();
const GONE = "That moment is not in the cut any more. Run it again.";

const FIX_NAMES = { "even-out": "Even out the volume", "stop-clipping": "Stop the clipping", "lower-music": "Lower the music under the voice" } as const;

/**
 * One fix, one undo step, and its number measured again. "ask" fixes need judgement: from the panel the request goes to
 * the chat; `asked` is how the agent's own tool gets the words instead.
 */
export async function fixFinding(id: string, asked?: (request: string) => void): Promise<{ ok: true; fixed: Fixed } | { ok: false; error: string }> {
  openReview();
  const refuse = (error: string) => {
    useReview.setState({ fixing: null, fixError: { id, text: error } });
    return { ok: false as const, error };
  };
  if (useReview.getState().fixing || reviewRunning()) return { ok: false, error: "Something is still running. Wait for it to finish." };
  const kept = findingById(id);
  if (!kept?.fix) return refuse(kept ? "This one has no one-click fix. Change it by hand." : "There is no finding with that id. Run it again.");
  const finding = placedNow(kept);
  if (!finding?.fix) return refuse(GONE);
  const fix = finding.fix;
  useReview.setState({ fixing: id, fixError: null, selected: id });
  const done = (fixed: Fixed) => {
    useReview.setState((s) => ({ fixing: null, fixed: { ...s.fixed, [id]: fixed } }));
    save();
    return { ok: true as const, fixed };
  };
  try {
    if (fix.kind === "ask") {
      if (asked) asked(fix.request);
      else {
        if (getBridgeSnapshot().status !== "paired") return refuse("This fix needs Claude. Connect Claude first, or change it by hand.");
        if (usePanel.getState().running()) return refuse("Claude is busy with something else. Try again when it has finished.");
        if (!usePanel.getState().send(fix.request)) return refuse("The request could not be sent. Try again.");
      }
      return done({ kind: "asked" });
    }
    const size = history().getUndoStackSize();
    const step = () => {
      const entry = history().peekUndo();
      return { undoAt: history().getUndoStackSize(), ...(entry?.groupId ? { undoGroup: entry.groupId } : {}) };
    };
    if (fix.kind === "plan") {
      const item = usePlanCheck.getState().items.find((entry) => entry.id === fix.itemId);
      const outcome = item?.kind === "auto-change" ? await undoChange(item.autoChangeId!) : item?.lineId ? await useThePlan(item.lineId) : { ok: false as const, error: GONE };
      if (!outcome.ok) return refuse(outcome.error);
      return done({ kind: "changed", ...step() });
    }
    if (fix.kind === "trim") {
      const before = contentSeconds(projectNow());
      const error = await cutStretch(finding.kind === "repeated" ? "Cut the part said twice" : "Trim a silence", fix.start, fix.end);
      if (error) {
        console.warn("[cobble] a trim was refused:", error);
        return refuse("That part could not be cut. Nothing changed. Try it by hand on the timeline.");
      }
      const gone = before - contentSeconds(projectNow());
      const silence = finding.lens === "sound" && finding.number;
      return done({ kind: "changed", before: silence ? finding.number.value : round1(before), after: silence ? round1(finding.number.value - gone) : round1(before - gone), unit: "s", ...step() });
    }
    const actions = await planSoundFix(projectNow(), fix);
    if (!actions.length) return refuse("There was nothing to change.");
    const result = await runPlanActions(FIX_NAMES[fix.kind], actions);
    if (!result.success) {
      if (history().getUndoStackSize() > size) await useProjectStore.getState().undo();
      return refuse(result.error?.message ?? "The change was refused. Nothing changed.");
    }
    const made = step();
    const sound = await measureCutSound(projectNow());
    useReview.setState({ sound });
    const after = soundNumber(finding, sound);
    return done({ kind: "changed", ...(finding.number ? { before: finding.number.value, unit: finding.number.unit } : {}), ...(after === null ? {} : { after }), ...made });
  } catch (error) {
    return refuse(error instanceof Error ? error.message : "The fix did not work. Nothing changed.");
  }
}

/** Undo one fix: only while it is the last change, so it never takes something else with it. */
export async function undoFix(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const fixed = useReview.getState().fixed[id];
  if (!fixed) return { ok: false, error: "There is nothing to undo." };
  const top = history().peekUndo();
  if (history().getUndoStackSize() !== fixed.undoAt || (fixed.undoGroup && top?.groupId !== fixed.undoGroup)) {
    const error = "You changed the cut after this fix. Undo those changes first, with Undo in the top bar.";
    useReview.setState({ fixError: { id, text: error } });
    return { ok: false, error };
  }
  await useProjectStore.getState().undo();
  useReview.setState((s) => {
    const { [id]: _gone, ...rest } = s.fixed;
    return { fixed: rest, fixError: null };
  });
  recheckPlan();
  return { ok: true };
}
