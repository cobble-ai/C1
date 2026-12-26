/**
 * shot_log, visual_plan, frame_shot, measure_look, ask_for_footage and ask_to_keep: what is seen on every word, for the
 * agent (prompt 31). The rules and the numbers are core's (packages/core/src/taste); nothing here has its own.
 */
import {
  buildableVisuals, checkVisuals, fewer, fitted, frameHead, frameSubject, insideVideo, isPush, logText, momentAt, momentText, pushRoom, sizeOf, slowPush, TASTE, unseen, visualsKey,
  type Action, type Finding, type LineVisual, type PicturePart, type ShotSize, type Transform,
} from "@openreel/core";
import { runAsOneUndoStep } from "@openreel/agent-bridge";
import { measureLook } from "../cut-review/look";
import { noteMeasured } from "../cut-review/auto-look";
import { contentSeconds } from "../cut-review/sound";
import { headsOver, isTalking, readyShots, shotLogs } from "../services/shots/shot-log";
import { visualFacts } from "../services/shots/visual-plan";
import { isTasteKey, tasteAlways, TASTE_LINES, tasteWords } from "../services/style/taste-lines";
import { useProjectStore } from "../stores/project-store";
import { offerSmallAsk, wasAsked, type SmallAsk } from "../stores/small-ask-store";
import { planAction, runPlanActions } from "../video-plan/plan-commands";
import { action, fail, isRecord, num, projectNow, secs, str, type AgentResult } from "./session";
import { offScreen, rememberVersion, syncSpeeds, theCut } from "./version-timeline";

const SIZES: readonly ShotSize[] = ["wide", "medium", "close"];

export async function handleLookTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (!useProjectStore.getState().hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  if (offScreen()) return fail("Not done. These look at the version on screen. Bring that version to the front with switch_version, or leave versionId out.");
  if (tool === "shot_log") return shotLog(str(input.mediaId));
  if (tool === "visual_plan") return visualPlan(input);
  if (tool === "frame_shot") return frameShot(input);
  if (tool === "measure_look") return measured();
  if (tool === "ask_for_footage") return askForFootage(input);
  if (tool === "ask_to_keep") return askToKeep(input);
  return fail(`Not done. Unknown tool ${tool}.`);
}

async function shotLog(mediaId: string | undefined): Promise<AgentResult> {
  const project = projectNow();
  const logs = await readyShots(project, { describe: true, waitMs: 150_000 });
  const wanted = Object.values(logs).filter((log) => !mediaId || log.mediaId === mediaId);
  if (!wanted.length) return fail(mediaId ? `Not done. There is no clip ${mediaId} with a picture that could be read.` : "Not done. There are no clips with a picture yet.");
  const kinds = new Set(project.mediaLibrary.items.filter((item) => isTalking(item, project)).map((item) => item.id));
  const unread = project.mediaLibrary.items.filter((item) => item.type !== "audio" && !item.isPlaceholder && !logs[item.id]).length;
  return { text: [
    ...wanted.map((log) => logText(kinds.has(log.mediaId) ? log : fitted(log, project.settings), kinds.has(log.mediaId) ? "(talking to the camera)" : "", !mediaId && kinds.has(log.mediaId))),
    ...(unread && !mediaId ? [`${unread} more could not be read here.`] : []),
    "Choose by what a moment shows. Leave TROUBLE out unless it is the only one.",
  ].join("\n") };
}

function lineText(visual: LineVisual | undefined, names: ReadonlyMap<string, string>): string {
  const parts = (visual?.pictures ?? []).map((part) => `“${part.words}”: ${names.get(part.mediaId) ?? part.mediaId} from ${secs(part.at)}${part.why ? ` (${part.why})` : ""}`);
  return [parts.length ? parts.join("; ") : "the speaker", visual?.framing ? `framed ${visual.framing}` : "", visual?.push ? "a slow push in" : "", visual?.held ? "held still" : ""].filter(Boolean).join("; ");
}

async function visualPlan(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const state = project.videoPlan;
  if (!state?.plan.lines.length) return fail("Not done. This video has no plan, so there are no lines to show things on. Put a picture over the speaker with edit_add_clip on the B-roll track, muted, on its words, and frame it with frame_shot.");
  const logs = await readyShots(project, { describe: true, waitMs: 150_000 });
  const facts = visualFacts(projectNow(), logs);
  if (!facts) return fail("Not done. The plan has no lines yet.");
  const names = new Map(project.mediaLibrary.items.map((item) => [item.id, item.name]));
  const now = state.visuals?.lines ?? {};
  const report = (plan: Readonly<Record<string, LineVisual>>) => facts.lines.map((line, i) => `Line ${i + 1} (${line.id}) “${line.text}”: ${lineText(plan[line.id], names)}`);
  if (!Array.isArray(input.lines) || !input.lines.length) {
    const problems = checkVisuals(now, facts);
    return { text: [...(state.visuals ? [] : ["Nothing is decided yet. build_cut_from_plan decides it, or pass lines."]), ...report(now), ...problems.map((problem) => `- ${problem.text}`), ...(state.visuals?.missing?.length ? [`No clip shows: ${state.visuals.missing.map((item) => item.what).join("; ")}.`] : [])].join("\n") };
  }
  const next: Record<string, LineVisual> = { ...now };
  for (const raw of input.lines as unknown[]) {
    if (!isRecord(raw)) return fail("Not done. Each line needs a lineId and its pictures.");
    const lineId = str(raw.lineId);
    if (!lineId || !facts.lines.some((line) => line.id === lineId)) return fail(`Not done. There is no line ${lineId ?? ""}. Lines: ${facts.lines.map((line) => line.id).join(", ")}.`);
    const pictures = (Array.isArray(raw.pictures) ? raw.pictures : []).flatMap((part): PicturePart[] => (isRecord(part) && str(part.words) && str(part.mediaId) ? [{ words: str(part.words)!, mediaId: str(part.mediaId)!, at: Math.max(0, num(part.at) ?? 0), ...(str(part.why) ? { why: str(part.why) } : {}), ...(part.asked === true ? { asked: true } : {}) }] : []));
    next[lineId] = { pictures, by: "claude", ...(SIZES.includes(raw.framing as ShotSize) ? { framing: raw.framing as ShotSize } : {}), ...(raw.push === true ? { push: true } : {}), ...(raw.held === true ? { held: true } : {}) };
  }
  const changed = (input.lines as Array<{ lineId: string }>).map((line) => line.lineId);
  const problems = checkVisuals(next, facts);
  const stops = problems.filter((problem) => problem.stops && changed.includes(problem.lineId ?? ""));
  if (stops.length) return fail(`Not done. Nothing was saved.\n${stops.map((problem) => `- ${problem.text}`).join("\n")}`);
  const outcome = await runPlanActions("Decide what is seen", [planAction("plan/setState", { patch: { visuals: { key: visualsKey(facts), lines: buildableVisuals(next, facts), ...(state.visuals?.missing ? { missing: state.visuals.missing } : {}) } } })]);
  if (!outcome.success) return fail(`Not done. ${outcome.error?.message ?? "The plan refused it."}`);
  return { text: [
    `Done. Decided for ${changed.length === 1 ? "one line" : `${changed.length} lines`}.`, ...report(next).filter((_, i) => changed.includes(facts.lines[i].id)), ...problems.filter((problem) => !problem.stops).map((problem) => `- ${problem.text}`),
    state.built ? `It is not in the video yet: build_cut_for_line for ${changed.join(", ")}.` : "It goes in when the cut is made.",
  ].join("\n") };
}

async function frameShot(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const clipId = str(input.clipId);
  const found = project.timeline.tracks.flatMap((track) => track.clips.map((clip) => ({ clip, track }))).find((item) => item.clip.id === clipId);
  const media = found && project.mediaLibrary.items.find((item) => item.id === found.clip.mediaId);
  if (!found || !media || media.type === "audio") return fail("Not done. Pass clipId of a video or a photo on the timeline (read_timeline).");
  if (found.track.locked) return fail(`Not done. ${found.track.name} is locked. Unlock it with manage_tracks first.`);
  const { clip } = found;
  const canvas = { width: project.settings.width, height: project.settings.height }, source = { width: media.metadata.width, height: media.metadata.height };
  const push = str(input.push), size = str(input.size) as ShotSize | undefined;
  const own = clip.keyframes ?? [];
  const theirs = own.filter((key) => !isPush([key]) && /^(scale|position)/.test(key.property));
  if (theirs.length && push !== "none") return fail("Not done. This clip has its own zoom or move, made by hand. Take that away with set_keyframes first, if they want it gone.");
  const from = clip.startTime, end = clip.startTime + clip.duration;
  const still = media.type === "image";
  const range = still ? { from: 0, to: 0 } : { from: clip.inPoint, to: clip.outPoint };
  const seen = await headsOver(project, [{ mediaId: media.id, ...range }]);
  const talking = isTalking(media, project);
  const head = seen(media.id, range.from, range.to);
  const moment = momentAt((await readyShots(project, { waitMs: 20_000 }))[media.id] ?? shotLogs(project)[media.id], range.from);
  const wantsPush = push === "in" || push === "out";
  const by = Math.min(0.5, num(input.by) ?? TASTE.push.by);
  let transform: Transform = clip.transform;
  let towards = { x: 0.5, y: 0.42 }, says = "";
  if (size || (wantsPush && !clip.metadata?.planFramed && head?.head)) {
    if (head?.head && (talking || head.head.h > 0.1)) {
      const framed = frameHead(head.head, source, canvas, sizeOf(size ?? "medium", canvas), wantsPush ? { push: Math.min(by, TASTE.push.most) } : {});
      transform = framed.transform;
      says = `The head is ${Math.round(framed.head.h * 100)}% of the height, its middle ${Math.round((framed.head.y + framed.head.h / 2) * 100)}% down.`;
      towards = { x: Math.min(0.8, Math.max(0.2, framed.head.x + framed.head.w / 2)), y: Math.min(0.6, Math.max(0.2, framed.head.y + framed.head.h / 2)) };
    } else {
      const zoom = size === "close" ? 0.36 : size === "wide" ? 1 : 0.6;
      transform = frameSubject(source, canvas, moment?.focus, size === "wide" ? undefined : moment?.part ?? zoom * 0.6);
      says = moment?.focus ? `Framed on what the shot is about${moment.shows ? `: ${moment.shows}` : ""}.` : "No face was found in it, so it is framed on the middle.";
    }
  } else if (head?.head) {
    const crop = transform.crop ?? { x: 0, y: 0, width: 1, height: 1 };
    towards = { x: Math.min(0.8, Math.max(0.2, (head.head.x + head.head.w / 2 - crop.x) / crop.width)), y: Math.min(0.6, Math.max(0.2, (head.head.y + head.head.h / 2 - crop.y) / crop.height)) };
  }
  if (!size && !push) return fail("Not done. Say size (wide, medium or close), push (in, out or none), or both.");
  let keyframes = own.filter((key) => !isPush([key]));
  if (wantsPush) {
    const a = Math.max(from, num(input.from) ?? from), b = Math.min(end, num(input.to) ?? end);
    if (b - a < TASTE.push.seconds - 0.02) return fail(`Not done. A push needs at least ${secs(TASTE.push.seconds)}, or it jumps. This one would last ${secs(Math.max(0, b - a))}.`);
    const room = pushRoom(transform, source, canvas, by);
    if (room < 0.03) return fail("Not done. The clip has no spare pixels left to go closer: it would look soft. Frame it wide first, or leave it still.");
    keyframes = [...keyframes, ...slowPush(transform, canvas, { by: room, from: a - from, seconds: b - a, towards, out: push === "out", newId: (hint) => `push-${hint}-${crypto.randomUUID().slice(0, 8)}` })];
    says += `${says ? " " : ""}A slow push ${push} of ${Math.round(room * 100)}% from ${momentText(a)} over ${secs(b - a)}${room < by - 0.01 ? ", as far as the clip stays sharp" : ""}.`;
  } else if (push === "none") says += `${says ? " " : ""}${own.some((key) => isPush([key])) ? "The push is gone." : "There was no push on it."}`;
  const actions: Action[] = [
    ...(transform !== clip.transform ? [action("transform/update", { clipId: clip.id, transform, replace: true })] : []),
    ...(push ? [action("keyframe/setAll", { clipId: clip.id, keyframes })] : []),
  ];
  let error: string | undefined;
  await runAsOneUndoStep(theCut(), wantsPush ? "Push in slowly" : "Frame a shot", async () => {
    for (const step of actions) { const result = await theCut().executeAction(step); if (!result.success) { error = result.error?.message ?? `${step.type} was refused.`; return; } }
  });
  if (error) return fail(`Not done. ${error}`);
  syncSpeeds(theCut().project);
  rememberVersion();
  const trouble = head && talking ? unseen(head) : null;
  return { text: `Done. ${says}${trouble === "cut-off" ? " The head is cut off in the footage itself, so no framing brings it back: use another clip, or cover it." : trouble === "dark" ? " The face is dark in this clip." : ""}` };
}

const row = (finding: Finding) => `- ${momentText(finding.at)}${finding.end === undefined || momentText(finding.end) === momentText(finding.at) ? "" : `–${momentText(finding.end)}`}: ${finding.text}${finding.detail ? ` (${finding.detail})` : ""}`;

/** The measured check in words. */
export function measuredText(findings: readonly Finding[], numbers: Awaited<ReturnType<typeof measureLook>>["numbers"]): string {
  return [
    `Longest still shot ${secs(numbers.longestStill)}. B-roll ${Math.round(numbers.broll * 100)}%. Most words on screen at once ${numbers.mostWords}. Faces in the right place in ${numbers.faces.good} of ${numbers.faces.of} shots.`,
    ...(findings.length ? findings.map(row) : ["Nothing to put right."]),
  ].join("\n");
}

async function measured(): Promise<AgentResult> {
  const project = projectNow();
  const seconds = contentSeconds(project);
  if (!(seconds > 0)) return fail("Not done. There is no cut on the timeline yet.");
  const look = await measureLook(project);
  const findings = fewer([...look.findings, ...look.made].filter((finding) => insideVideo(finding, seconds)));
  noteMeasured(project, findings);
  const taste = tasteWords(project.id);
  return { text: `${measuredText(findings, look.numbers)}${findings.length ? "\nPut right what you can, one at a time, then measure once more; two rounds at most. What the person asked for stays." : ""}${taste ? `\nTheir taste: ${taste}` : ""}` };
}

function askForFootage(input: Record<string, unknown>): AgentResult {
  const project = projectNow();
  const line = project.videoPlan?.plan.lines.find((item) => item.id === str(input.lineId));
  if (!line) return fail(`Not done. Pass lineId, one of: ${project.videoPlan?.plan.lines.map((item) => item.id).join(", ") || "none: this video has no plan"}.`);
  const what = (str(input.what) ?? "").replace(/^got\s+/i, "").replace(/[?.!]+$/, "").trim();
  if (!what || what.split(/\s+/).length > 9) return fail("Not done. what is a few words that go in \"Got …?\", such as \"a screen recording of the app\".");
  const ask: SmallAsk = { projectId: project.id, kind: "footage", lineId: line.id, what, ...(str(input.words) ? { words: str(input.words) } : {}) };
  if (wasAsked(ask)) return fail("Not done. They were asked for that already. Go on without it.");
  if (!offerSmallAsk(ask)) return fail("Not done. A small question is already waiting for them. Ask one at a time.");
  return { text: `Done. “Got ${what}?” is on screen with Add it and Skip. If they add it, it goes on the line by itself. Don't ask it again in words.` };
}

function askToKeep(input: Record<string, unknown>): AgentResult {
  const { id } = projectNow();
  const about = input.about;
  if (!isTasteKey(about)) return fail(`Not done. about is one of ${Object.keys(TASTE_LINES).join(", ")}.`);
  if (tasteAlways().includes(about)) return { text: `They keep that for every video already: “${TASTE_LINES[about].text}” Nothing to ask.` };
  const ask: SmallAsk = { projectId: id, kind: "taste", about };
  if (wasAsked(ask)) return { text: "They answered that for this video already. Nothing to ask." };
  if (!offerSmallAsk(ask)) return fail("Not done. A small question is already waiting for them. Ask one at a time.");
  return { text: `Done. Just this video and Always are on screen. “Always” keeps “${TASTE_LINES[about].text}” in their style. Don't ask it again in words.` };
}

