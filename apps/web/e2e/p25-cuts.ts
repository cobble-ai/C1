import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { buildCut, RATE, wavHeader } from "./plan-shoot";

/**
 * Prompt 25's planted-flaws test: two cuts of the plan shoot's script (eval/plan-shoot/key.json, prompt 21's generator:
 * macOS `say`, flat colour pictures, the phone-app screen recording and the coffee B-roll from make-plan-shoot.mjs).
 *
 *   good    every line said once, level, at -14 LUFS, a picture change on nearly every line
 *   flawed  the same script with exactly seven things wrong (FLAWS)
 *
 * What the app would tidy up while building a cut (long pauses, room before the first word) is planted by telling the
 * builder there was no pause, then giving the app the true word times, so the lenses see what is really there.
 */
export interface Flaw { id: number; name: string }
export const FLAWS: Flaw[] = [
  { id: 1, name: "the hook starts 2 s late" },
  { id: 2, name: "a 2 s silence in the middle of a line" },
  { id: 3, name: "one clip 9 dB quieter" },
  { id: 4, name: "a clipped section" },
  { id: 5, name: "a sentence said twice" },
  { id: 6, name: "the payoff cut off" },
  { id: 7, name: "shots twice as long as the reel's" },
];

type Word = { text: string; start: number; end: number };
export interface CutShoot { dir: string; talking: string; screen: string; broll: string; plan: Array<{ id: string; role: string; text: string; layout: string; shotNote?: string }>; spans: Record<string, { start: number; end: number }>; words: Word[]; told: Word[]; hookLate: number }

const KEY = JSON.parse(readFileSync(fileURLToPath(new URL("../../../eval/plan-shoot/key.json", import.meta.url)), "utf8")) as { plan: CutShoot["plan"] };
const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const GOOD: Record<string, string> = { hook: "face-close", one: "broll-over-voice", two: "face-full", three: "face-top-screen-bottom", four: "broll-over-voice", end: "face-close" };
// Four shots instead of six, over a longer cut.
const FLAWED: Record<string, string> = { hook: "face-close", one: "face-close", two: "face-top-screen-bottom", three: "face-full", four: "face-full", end: "face-close" };

/** One piece of speech at about -14 LUFS as samples, its own silence trimmed. */
function speak(dir: string, name: string, text: string): Buffer {
  const aiff = join(dir, `${name}.aiff`);
  execFileSync("say", ["-v", "Daniel", "-o", aiff, text]);
  const trim = "silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse";
  const measured = spawnSync("ffmpeg", ["-v", "info", "-i", aiff, "-af", `${trim},ebur128`, "-f", "null", "-"], { encoding: "utf8" }).stderr;
  const lufs = Number(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/.exec(measured)?.[1]);
  if (!Number.isFinite(lufs)) throw new Error(`could not measure ${name}`);
  return execFileSync("ffmpeg", ["-v", "error", "-i", aiff, "-af", `${trim},volume=${(-13.5 - lufs).toFixed(2)}dB,alimiter=limit=0.8:level=false`, "-ac", "1", "-ar", String(RATE), "-f", "s16le", "-"], { maxBuffer: 1 << 28 });
}

/** The middle second, 24 dB too loud and cut flat at full scale: what a recording that clipped sounds like. */
function clip(pcm: Buffer): Buffer {
  const out = Buffer.from(pcm);
  const middle = pcm.length / 4;
  const [from, to] = [Math.round(middle - RATE * 0.5), Math.round(middle + RATE * 0.5)];
  for (let i = Math.max(0, from); i < Math.min(pcm.length / 2, to); i += 1) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(pcm.readInt16LE(i * 2) * 16))), i * 2);
  return out;
}

/**
 * Pictures that show what the words say, drawn here: a person talking, the app, a long sign-up form, a tap beside a
 * coffee. The generator's flat colours and test pattern show nothing, which a first-time viewer rightly says.
 */
export async function drawPictures(page: Page, shoot: CutShoot): Promise<void> {
  const art = await page.context().newPage();
  const still = async (name: string, width: number, height: number, body: string) => {
    await art.setViewportSize({ width, height });
    await art.setContent(`<body style="margin:0;font-family:-apple-system,sans-serif;overflow:hidden">${body}</body>`);
    const file = join(shoot.dir, `${name}.png`);
    await art.screenshot({ path: file });
    return file;
  };
  const phone = (inside: string) => `<div style="position:absolute;left:420px;top:30px;width:330px;height:660px;border-radius:44px;background:#fff;border:12px solid #1c1c1e;box-sizing:border-box;padding:34px 22px;font-size:22px">${inside}</div>`;
  const face = await still("face", 540, 960, `<svg width="540" height="960"><rect width="540" height="960" fill="#d9e2dc"/><rect x="360" y="120" width="150" height="250" fill="#8fb3d9"/><rect x="30" y="300" width="120" height="16" fill="#8a6a4a"/><rect x="45" y="220" width="22" height="80" fill="#b5533c"/><rect x="70" y="235" width="18" height="65" fill="#3c6eb5"/><path d="M60 960 Q80 660 270 650 Q460 660 480 960Z" fill="#2f4a6d"/><rect x="225" y="560" width="90" height="120" fill="#e0ac86"/><ellipse cx="270" cy="450" rx="118" ry="150" fill="#eebd97"/><path d="M150 430 Q150 280 270 275 Q390 280 390 430 Q360 350 270 350 Q180 350 150 430Z" fill="#4a3020"/><circle cx="225" cy="440" r="11" fill="#222"/><circle cx="315" cy="440" r="11" fill="#222"/><path d="M225 520 Q270 560 315 520 Q270 545 225 520Z" fill="#8c2f2f"/></svg>`);
  const app = await still("app", 720, 1280, `<div style="background:#f2f2f7;height:1280px"><div style="background:#2f6fde;color:#fff;padding:60px 40px 30px;font-size:44px;font-weight:700">My habits</div><div style="background:#fff;margin:40px;padding:50px;border-radius:28px;font-size:42px">Good morning.<br><b>Did you do your habit yesterday?</b><div style="display:flex;gap:24px;margin-top:40px"><span style="background:#34c759;color:#fff;padding:26px 60px;border-radius:20px">Yes</span><span style="background:#e5e5ea;padding:26px 60px;border-radius:20px">No</span></div></div><div style="background:#fff;margin:40px;padding:50px;border-radius:28px;font-size:36px">Streak: 16 days<br><br>M T W T F S S<br>✓ ✓ ✓ ✓ ✓ ✓ ✓</div></div>`);
  const field = (label: string) => `<div style="border:2px solid #bbb;border-radius:8px;padding:8px;margin:9px 0;color:#777">${label}</div>`;
  const form = await still("form", 1280, 720, `<div style="background:#b9c4cf;height:720px">${phone(`<b>Set up your habits</b><br>Step 1 of 9${["Name", "Email", "Password", "Your 10 goals", "Wake-up time", "Weekly plan", "Invite 3 friends"].map(field).join("")}`)}</div>`);
  const tap = await still("tap", 1280, 720, `<div style="background:#cdb89c;height:720px">${phone(`<div style="margin-top:120px;font-size:30px"><b>Did you do your habit yesterday?</b><div style="background:#34c759;color:#fff;border-radius:18px;padding:24px;margin-top:40px;text-align:center">Yes ✓</div></div>`)}<svg style="position:absolute;left:820px;top:200px" width="340" height="360"><rect x="40" y="110" width="190" height="210" rx="20" fill="#fff"/><path d="M230 160 q80 0 80 60 t-80 60" fill="none" stroke="#fff" stroke-width="22"/><ellipse cx="135" cy="118" rx="88" ry="18" fill="#5a3820"/><path d="M100 80 q-20 -30 0 -60 M150 80 q-20 -30 0 -60" stroke="#fff" stroke-width="8" fill="none"/></svg><svg style="position:absolute;left:590px;top:420px" width="200" height="300"><path d="M60 300 L60 40 Q75 10 95 40 L95 160 L170 180 L180 300Z" fill="#e0ac86"/></svg></div>`);
  await art.close();
  const seconds = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", shoot.talking]).toString());
  const film = (image: string, length: number, out: string, extra: string[] = []) => execFileSync("ffmpeg", ["-y", "-v", "error", "-loop", "1", "-framerate", "30", "-t", length.toFixed(2), "-i", image, ...extra, "-c:v", "libx264", "-pix_fmt", "yuv420p", out]);
  const spoken = join(shoot.dir, "drawn-talking.mp4");
  film(face, seconds, spoken, ["-i", shoot.talking, "-map", "0:v", "-map", "1:a", "-c:a", "copy"]);
  film(app, 12, shoot.screen);
  const [a, b] = [join(shoot.dir, "form.mp4"), join(shoot.dir, "tap.mp4")];
  film(form, 4.8, a);
  film(tap, 5, b);
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", a, "-i", b, "-filter_complex", "[0:v][1:v]concat=n=2:v=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", shoot.broll]);
  execFileSync("mv", [spoken, shoot.talking]);
}

export function makeCutShoot(flawed: boolean): CutShoot {
  const dir = mkdtempSync(join(tmpdir(), "cobble-p25-cut-"));
  const parts: Buffer[] = [];
  const words: Word[] = [];
  const told: Word[] = [];
  const spans: CutShoot["spans"] = {};
  let at = 0;
  const rest = (seconds: number) => { parts.push(Buffer.alloc(Math.round(seconds * RATE) * 2)); at += seconds; };
  const say = (name: string, text: string, change: (pcm: Buffer) => Buffer = (pcm) => pcm) => {
    const pcm = change(speak(dir, name, text));
    const seconds = pcm.length / 2 / RATE;
    const tokens = text.split(" ");
    const total = tokens.reduce((sum, token) => sum + token.length + 1, 0);
    let t = at;
    for (const token of tokens) {
      const length = (seconds * (token.length + 1)) / total;
      words.push({ text: token, start: t + 0.01, end: t + length - 0.02 });
      told.push({ ...words[words.length - 1] });
      t += length;
    }
    parts.push(pcm);
    at += seconds;
  };
  const line = (id: string) => KEY.plan.find((entry) => entry.id === id)!.text;
  const hookLate = flawed ? 2 : 0;
  rest(0.4 + hookLate);
  for (const { id } of KEY.plan) {
    const from = at;
    if (flawed && id === "one") {
      // Flaw 2: "Most habit apps ask for | far too much on day one."
      const [before, after] = ["Most habit apps ask for", "far too much on day one."];
      say("one-a", before);
      told[told.length - 1].end = at + 2 - 0.02;
      rest(2);
      say("one-b", after);
    } else if (flawed && id === "two") {
      // Flaw 5: the whole sentence again.
      say("two-a", line(id));
      rest(0.3);
      say("two-b", line(id));
    } else say(id, line(id), flawed && id === "three" ? clip : undefined);
    spans[id] = { start: from, end: at };
    rest(0.3);
  }
  // Flaw 1: the builder is told the first word starts 2 s before it does.
  if (hookLate) { told[0].start -= hookLate; spans.hook.start -= hookLate; }
  // Flaw 6: "Follow along and I'll share |the code next week."
  if (flawed) spans.end.end = words.filter((word) => word.start >= spans.end.start)[4].end;
  rest(0.4);

  const audio = Buffer.concat(parts);
  const wav = join(dir, "talking.wav");
  writeFileSync(wav, Buffer.concat([wavHeader(audio.length), audio]));
  // The pictures are the generator's own; the voice is on the same flat colour as its talking clips.
  const made = join(dir, "shoot");
  execFileSync("node", [join(ROOT, "eval/make-plan-shoot.mjs"), made], { stdio: "ignore" });
  const talking = join(dir, "talking.mp4");
  // 128k: at 192k this ffmpeg's AAC encoder never finishes on this voice.
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", `color=c=0x3a4a5a:s=540x960:r=30:d=${at.toFixed(2)}`, "-i", wav, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", talking]);
  const screen = join(dir, "screen.mp4");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-i", join(made, "Screen Recording 2026-12-18 habit app.mov"), "-c:v", "libx264", "-pix_fmt", "yuv420p", screen]);
  const layouts = flawed ? FLAWED : GOOD;
  return { dir, talking, screen, broll: join(made, "coffee-brewing-broll.mp4"), plan: KEY.plan.map((entry) => ({ ...entry, layout: layouts[entry.id] })), spans, words, told, hookLate };
}

/** The editor with the cut built on its timeline. `secret` goes where only someone who has read the project would see it. */
export async function openCut(page: Page, shoot: CutShoot, entry: string, options: { flawed: boolean; angle: string; secret: string }): Promise<void> {
  const { importInput, openEditor } = await import("./helpers");
  await openEditor(page, shoot.talking, entry);
  await importInput(page).setInputFiles([shoot.screen, shoot.broll]);
  await page.getByLabel("Select media screen.mp4").waitFor({ timeout: 90_000 });
  await page.getByLabel("Select media coffee-brewing-broll.mp4").waitFor({ timeout: 90_000 });
  const transcript = (words: Word[]) => page.evaluate(async (list) => {
    const { getSourceTranscriptStore } = await import("/src/stores/source-transcript-store.ts" as string);
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const media = useProjectStore.getState().project.mediaLibrary.items.find((item: { name: string }) => item.name === "talking.mp4");
    getSourceTranscriptStore().setState({ entries: { [media.id]: { status: "ready", mediaHash: "test", transcript: { words: list } } } });
  }, words);
  await transcript(shoot.told);
  await page.evaluate(async ({ shoot, options }) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const { runPlanActions, planAction } = await import("/src/video-plan/plan-commands.ts" as string);
    const project = useProjectStore.getState().project;
    const id = (name: string) => project.mediaLibrary.items.find((item: { name: string }) => item.name === name).id;
    const [talking, screen, broll] = [id("talking.mp4"), id("screen.mp4"), id("coffee-brewing-broll.mp4")];
    const plan = { id: "plan-p25", version: 1, source: "pasted", updatedAt: 1, lines: shoot.plan.map((line: { shotNote?: string }) => ({ ...line, editedByPerson: false, shotNote: `${line.shotNote ?? "talk to camera"} (${options.secret})` })) };
    const from: Record<string, number> = { one: 0, four: 4.9, two: 4.8, three: 1 };
    const matches = shoot.plan.map((line: { id: string; layout: string }) => {
      const span = shoot.spans[line.id];
      const speech = { mediaId: talking, sourceIn: span.start - 0.1, sourceOut: span.end + 0.02 };
      const media = /screen/.test(line.layout) ? screen : /broll/.test(line.layout) ? broll : null;
      const picture = media ? { mediaId: media, sourceIn: from[line.id] ?? 0, sourceOut: (from[line.id] ?? 0) + span.end - span.start + 0.2 } : null;
      return { lineId: line.id, status: "matched", speech, candidates: [speech], confidence: 0.95, chosenBy: "cobble", ...(picture ? { picture, pictureStatus: "matched" } : {}) };
    });
    const result = await runPlanActions("Plan for the test", [
      planAction("plan/set", { plan, matches }),
      planAction("plan/setBrief", { patch: { angle: { text: options.angle, by: "person" } } }),
      planAction("plan/setState", { patch: { mediaKinds: { [talking]: { kind: "talking", chosenBy: "person" }, [screen]: { kind: "screen", chosenBy: "person" }, [broll]: { kind: "broll", chosenBy: "person" } } } }),
    ]);
    if (!result.success) throw new Error(JSON.stringify(result.error));
  }, { shoot, options });
  await buildCut(page);
  await transcript(shoot.words);
  await page.evaluate(async ({ flawed, hookLate }) => {
    const { useProjectStore } = await import("/src/stores/project-store.ts" as string);
    const { runPlanActions, planAction } = await import("/src/video-plan/plan-commands.ts" as string);
    // The plan's own questions are the person's to answer, not a lens's to find: take what Cobble recommends.
    const { recheckPlan } = await import("/src/video-plan/plan-check-store.ts" as string);
    const { markFine } = await import("/src/video-plan/plan-check-actions.ts" as string);
    const { answerDecision } = await import("/src/video-plan/plan-build-apply.ts" as string);
    for (let i = 0; i < 12; i += 1) {
      const item = recheckPlan().items.find((entry: { state: string; kind: string }) => entry.state === "open" && (entry.kind === "decision" || entry.kind === "auto-change"));
      if (!item) break;
      if (item.kind === "decision") await answerDecision(item.decisionId, item.options.find((o: { recommended?: boolean }) => o.recommended).id);
      else await markFine(item.autoChangeId);
    }
    if (!flawed) return;
    const state = useProjectStore.getState();
    // The first caption comes with the first word, not 2 s before it.
    const cues = state.project.timeline.subtitles.map((cue: { startTime: number }, i: number) => (i ? cue : { ...cue, startTime: cue.startTime + hookLate }));
    useProjectStore.setState({ project: { ...state.project, timeline: { ...state.project.timeline, subtitles: cues } } });
    // Flaw 3: line four, 9 dB quieter than it was recorded.
    const clips = useProjectStore.getState().project.timeline.tracks.flatMap((t: { clips: unknown[] }) => t.clips).filter((c: { metadata?: Record<string, unknown> }) => c.metadata?.planLineId === "four" && c.metadata?.planPart === "speech") as Array<{ id: string; volume: number }>;
    await runPlanActions("Turn one down", clips.map((clip) => planAction("audio/setVolume", { clipId: clip.id, volume: clip.volume * 10 ** (-9 / 20) })));
  }, { flawed: options.flawed, hookLate: shoot.hookLate });
}

/** A studied reel the good cut follows: 20 s, a picture change about every 3.2 s. Its words are made up here. */
export async function studyReel(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { useInspirationStore } = await import("/src/stores/inspiration-store.ts" as string);
    useInspirationStore.setState({ items: [{
      id: "insp-p25-cut", kind: "video", name: "The hire nobody warns you about", note: "", addedAt: 1, status: "ready", notes: [], edited: [],
      url: "https://www.instagram.com/reel/P25CUT/",
      card: { hook: "bold-claim", hookLine: "Nobody tells you how hard the first hire is on you", lengthSeconds: 20, wordsPerMinute: 180, speechStart: 0.1, broll: 0.45, captions: "Bold white with a shadow, at the bottom, 4 words at a time" },
      source: { platform: "instagram", code: "P25CUT", url: "https://www.instagram.com/reel/P25CUT/", handle: "someone", name: "The hire", views: null, likes: null, comments: null, postedAt: null, thumb: "", cutTimes: [3.3, 6.4, 9.5, 12.9, 16.6] },
      transcript: "Nobody tells you how hard the first hire is on you.",
      breakdown: { hook: "a bold claim", format: "talking head", pace: "a cut every 3 s", captions: "big words", roll: "screens", length: "20 s", payoff: "Lands at 0:17 with the rule.", numbers: "", whyItWorked: "a guess" },
    }] });
  });
}
