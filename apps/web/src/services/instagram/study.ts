/**
 * Studying a reel (prompt 19, part 3): download it through the bridge, transcribe it with the in-browser Whisper,
 * find its cuts with the editor's own frame reader, pull a few frames (every 0.5 s for the first 3 s, then one per
 * shot, at most 24) and save it as an inspiration card that remembers the profile it came from. With an agent
 * connected, Claude then writes the breakdown with study_reel; with none, the card keeps the transcript and numbers
 * and says "Connect Claude Code to get the full breakdown".
 *
 * The video stays in the bridge's data folder (never the project, never uploaded). Frames are kept in memory for the
 * session only; study_reel makes them again from the downloaded copy when needed.
 */
import { readVideo, type AnalysisOptions } from "../style/style-analysis";
import { cardFromReading } from "../inspiration/inspiration";
import { useInspirationStore, type InspirationItem, type ReelSource } from "../../stores/inspiration-store";
import { useInstagramStore } from "../../stores/instagram-store";
import { igCacheList, igDownload, igReel, igVideo, IgApiError, type IgReel } from "./ig-api";
import type { TimedWord } from "../style/style-profile";

export const MAX_FRAMES = 24;
export const NO_AGENT_NOTE = "Connect Claude Code to get the full breakdown";

export interface StudyFrame {
  time: number;
  /** base64 JPEG, no data: prefix. */
  data: string;
}

const frames = new Map<string, StudyFrame[]>();
const words = new Map<string, TimedWord[]>();

/** When to take frames: every 0.5 s for the first 3 s, then the middle of each shot after that, at most 24. */
export function frameTimes(seconds: number, cutTimes: readonly number[], max = MAX_FRAMES): number[] {
  const times: number[] = [];
  for (let t = 0; t < Math.min(3, seconds); t += 0.5) times.push(Math.round(t * 100) / 100);
  const edges = [3, ...cutTimes.filter((c) => c > 3 && c < seconds), seconds].sort((a, b) => a - b);
  for (let i = 0; i + 1 < edges.length; i++) {
    if (edges[i + 1] - edges[i] < 0.2) continue;
    times.push(Math.round(((edges[i] + edges[i + 1]) / 2) * 100) / 100);
  }
  if (times.length <= max) return times;
  // Keep the opening; spread the rest evenly.
  const opening = times.filter((t) => t < 3);
  const rest = times.filter((t) => t >= 3);
  const room = Math.max(0, max - opening.length);
  const picked = room ? Array.from({ length: room }, (_, i) => rest[Math.floor((i * rest.length) / room)]) : [];
  return [...opening, ...picked].slice(0, max);
}

/** Frames of a video file at the given times, as small JPEGs (360 px wide). */
export async function grabFrames(file: File, times: readonly number[], width = 360): Promise<StudyFrame[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = url;
  try {
    await new Promise<void>((done, fail) => {
      video.onloadeddata = () => done();
      video.onerror = () => fail(new Error("the video could not be opened"));
    });
    const scale = width / Math.max(1, video.videoWidth);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) return [];
    const out: StudyFrame[] = [];
    for (const time of times) {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, 3000);
        video.onseeked = () => {
          clearTimeout(timer);
          done();
        };
        video.currentTime = Math.min(time, Math.max(0, video.duration - 0.05));
      });
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", 0.7).split(",")[1] ?? "";
      if (data) out.push({ time, data });
    }
    return out;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export function sourceFrom(reel: IgReel, fromProfile?: string): ReelSource {
  return {
    platform: "instagram",
    code: reel.code,
    url: reel.url,
    handle: reel.handle,
    name: reel.name,
    views: reel.views,
    likes: reel.likes,
    comments: reel.comments,
    postedAt: reel.postedAt,
    thumb: reel.thumb,
    ...(fromProfile ? { fromProfile } : {}),
  };
}

/** The transcript with times, one line per sentence-ish chunk: "0.4 s: …". */
export function timedTranscript(list: readonly TimedWord[]): string {
  const lines: string[] = [];
  let chunk: TimedWord[] = [];
  const flush = () => {
    if (!chunk.length) return;
    lines.push(`${chunk[0].start.toFixed(1)} s: ${chunk.map((w) => w.text.trim()).join(" ")}`);
    chunk = [];
  };
  for (const word of list) {
    chunk.push(word);
    if (/[.?!]$/.test(word.text.trim()) || chunk.length >= 14) flush();
  }
  flush();
  return lines.join("\n");
}

export interface StudyDeps {
  read?: typeof readVideo;
  grab?: typeof grabFrames;
  options?: AnalysisOptions;
  /** True when an agent can write the breakdown now. */
  agentReady?: () => boolean;
  /** Ask the agent to write the breakdowns. Returns false when it couldn't. */
  askAgent?: (items: InspirationItem[]) => boolean;
}

/** Study one reel that is (or will be) in the bridge's data folder. Returns the board item. */
export async function studyOne(code: string, fromProfile: string | undefined, report: (step: string) => void, deps: StudyDeps = {}): Promise<InspirationItem> {
  const ig = useInstagramStore.getState();
  const input = `https://www.instagram.com/reel/${code}/`;
  report("Downloading");
  const cached = (await igCacheList().catch(() => [])).find((entry) => entry.id === code && entry.hasVideo);
  const entry = cached ?? (await igDownload(input));
  const reel = ig.reels[code]?.reel ?? entry.reel ?? (await igReel(input));
  const file = await igVideo(code);
  const item = useInspirationStore.getState().addStudied(sourceFrom(reel, fromProfile));
  return studyVideo(item, file, report, deps);
}

/**
 * A reel the buddy found (prompt 26): read from the copy the bridge already has. Never asks Instagram for anything, so
 * the day's limits hold; without the copy there is nothing to read.
 */
export async function studyFound(found: Pick<IgReel, "code" | "handle" | "url" | "likes" | "comments" | "views" | "postedAt">, deps: StudyDeps = {}): Promise<InspirationItem | null> {
  const entry = (await igCacheList()).find((item) => item.id === found.code && item.hasVideo);
  if (!entry) return null;
  const file = await igVideo(found.code);
  const reel = entry.reel;
  const item = useInspirationStore.getState().addStudied({
    platform: "instagram", code: found.code, url: found.url, handle: found.handle, name: reel?.name ?? `@${found.handle}`,
    views: found.views, likes: found.likes, comments: found.comments, postedAt: found.postedAt, thumb: reel?.thumb ?? "", fromProfile: found.handle,
  });
  return studyVideo(item, file, () => undefined, deps);
}

/** The steps every studied video goes through: words, cuts, the card, frames. The video file itself is not kept. */
async function studyVideo(item: InspirationItem, file: File, report: (step: string) => void, deps: StudyDeps): Promise<InspirationItem> {
  const source = item.source!;
  const timing = stepTimer();
  try {
    const reading = await (deps.read ?? readVideo)(file, deps.options ?? {}, (step) => {
      const plain = step === "Listening to what you said" ? "Listening" : step;
      timing.step(plain);
      report(plain);
    });
    timing.step("Picking frames");
    const said = reading.words ?? [];
    words.set(source.code, said);
    useInspirationStore.getState().setReading(item.id, cardFromReading(reading), reading.notes);
    report("Picking frames");
    const shots = await (deps.grab ?? grabFrames)(file, frameTimes(reading.seconds, reading.cutTimes ?? []));
    frames.set(source.code, shots);
    timing.done(file.name, reading.seconds);
    useInspirationStore.getState().setStudied(item.id, { transcript: said.length ? timedTranscript(said) : "", source: { ...source, cutTimes: reading.cutTimes ?? [] } });
  } catch (error) {
    useInspirationStore.getState().setFailed(item.id, `${source.platform === "file" ? source.name : `@${source.handle}'s reel`} could not be studied: ${error instanceof Error ? error.message : "unknown error"}.`);
  }
  return useInspirationStore.getState().items.find((i) => i.id === item.id) ?? item;
}

/**
 * Where the time goes (prompt 20, part 8): one console line per studied video, e.g.
 * "[study-timing] reel.mp4 30.0 s · start 180 ms · Listening 9100 ms · Looking at the picture 6200 ms · Picking frames 700 ms · total 16180 ms".
 * "start" is reading the length and the sound before the transcriber begins.
 */
function stepTimer() {
  const began = performance.now();
  let current = "start";
  let since = began;
  const spent = new Map<string, number>();
  const close = (now: number) => spent.set(current, (spent.get(current) ?? 0) + (now - since));
  return {
    step(name: string) {
      if (name === current) return;
      const now = performance.now();
      close(now);
      current = name;
      since = now;
    },
    done(name: string, seconds: number) {
      const now = performance.now();
      close(now);
      const parts = [...spent].map(([step, ms]) => `${step} ${Math.round(ms)} ms`);
      console.info(`[study-timing] ${name} ${seconds.toFixed(1)} s · ${parts.join(" · ")} · total ${Math.round(now - began)} ms`);
    },
  };
}

/**
 * A reel the person dropped in as a file (the fallback that always works, bridge or not): studied the same way, with
 * no numbers (a file has none). The file is read in the browser and let go.
 */
export async function studyFile(file: File, deps: StudyDeps = {}): Promise<InspirationItem> {
  const code = `file-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const item = useInspirationStore.getState().addStudied({ platform: "file", code, url: "", handle: "", name: file.name.slice(0, 120), views: null, likes: null, comments: null, postedAt: null, thumb: "" });
  const set = (step: string, active = true) => useInstagramStore.getState().setStudy({ codes: [code], done: active ? 0 : 1, step, active, problems: [] });
  set("Listening");
  const done = await studyVideo({ ...item, videoKept: false }, file, (step) => set(step), deps);
  useInspirationStore.getState().setStudied(item.id, { videoKept: false });
  const agent = deps.agentReady?.() ?? false;
  if (done.status === "ready" && agent && deps.askAgent?.([done])) set("Writing the breakdown", false);
  else set(done.status === "ready" && !agent ? NO_AGENT_NOTE : "", false);
  return done;
}

/** "Study 3 reels": one at a time, with the progress line. */
export async function studyReels(codes: readonly string[], deps: StudyDeps = {}): Promise<InspirationItem[]> {
  const ig = useInstagramStore.getState();
  if (ig.study?.active) return [];
  const list = [...new Set(codes)];
  const view = ig.view;
  const fromProfile = view?.kind === "profile" ? view.handle : view?.kind === "reel" ? view.from : undefined;
  const problems: string[] = [];
  const done: InspirationItem[] = [];
  const set = (index: number, step: string, active = true) => useInstagramStore.getState().setStudy({ codes: list, done: index, step, active, problems: [...problems] });
  for (const [index, code] of list.entries()) {
    try {
      done.push(await studyOne(code, fromProfile, (step) => set(index, step), deps));
    } catch (error) {
      problems.push(error instanceof IgApiError || error instanceof Error ? error.message : "Something went wrong.");
      if (error instanceof IgApiError && (error.kind === "rate_limited" || error.kind === "no_bridge")) break;
    }
    set(index + 1, "");
  }
  useInstagramStore.getState().clearTicks();
  const ready = done.filter((item) => item.status === "ready");
  const agent = deps.agentReady?.() ?? false;
  if (ready.length && agent && deps.askAgent?.(ready)) {
    set(list.length, "Writing the breakdown", false);
  } else {
    set(list.length, ready.length ? (agent ? "" : NO_AGENT_NOTE) : "", false);
  }
  return done;
}

/** Frames for study_reel: from this session, or made again from the downloaded copy. */
export async function framesFor(code: string, cutTimes: readonly number[], seconds: number, grab: typeof grabFrames = grabFrames): Promise<StudyFrame[]> {
  const kept = frames.get(code);
  if (kept?.length) return kept;
  if (code.startsWith("file-")) throw new Error("A dropped file is not kept; its frames are gone after a reload.");
  const file = await igVideo(code);
  const made = await grab(file, frameTimes(seconds, cutTimes));
  frames.set(code, made);
  return made;
}

/** For tests. */
export function forgetStudy(): void {
  frames.clear();
  words.clear();
}

/** The prompt that asks the connected agent to write breakdowns. */
export function breakdownPrompt(items: readonly InspirationItem[]): string {
  const named = items.map((item) => `${item.id} (${item.name})`).join(", ");
  return [
    `I picked ${items.length === 1 ? "a reel" : `${items.length} reels`} to study: ${named}.`,
    "For each one, call study_reel with its id to see its frames, transcript and real numbers, then call study_reel again with the id and a breakdown: hook, format, pace, captions, roll (what is shown besides the speaker), length and where the payoff lands, numbers (only the real ones you were given), and whyItWorked as a guess, said as a guess. Pass beats with it: how it goes in exactly three, each with the second it starts and at most three plain words (“Their problem”, “You build it”, “Their face”).",
    "Take the structure, not the words. Never say a reel did well unless its numbers show it.",
    "Then go to Format & hook: call offer_formats with formats built on them, each with source \"inspiration\" and sourceName the studied item's name exactly as listed (if no angle is picked yet, offer angles first, as usual). Don't change my script.",
    `End with two or three short sentences, as your last message: what ${items.length === 1 ? "this reel does that is worth taking" : "they have in common"} and how it fits the story I told you (if I told one).`,
  ].join(" ");
}
