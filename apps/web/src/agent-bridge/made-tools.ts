/**
 * make_templates, make_clip, edit_made_clip and look_at_frame (prompt 27): the piece a video is missing, drawn by code
 * and put on the timeline as a clip. The rules are kept here in code, whatever the agent was told: every setting is
 * named so Edit works, figures come from the person or from Cobble's own measurements, a clip that does not draw is
 * never added, and Claude's own code is shown as a 1-second preview before it is.
 */
import {
  coversFace, isGraphicShot, lineLabels, madeFindings, madeTemplate, MADE_FONTS, MADE_KIT_GUIDE, MADE_LOOK_FIELDS, MADE_PLACES, MADE_TEMPLATES, secondsToReadTwice,
  type Action, type CodeOverlay, type MadeField, type OverlayParam, type Project, stillFor, TASTE,
} from "@openreel/core";
import { runAsOneUndoStep } from "@openreel/agent-bridge";
import { currentPlaceholderTimeline } from "../video-plan/preview";
import { usePanel } from "./agent-panel";
import {
  aloneFrames, changesFigures, drawnBox, givenFigures, lookOne, madeById, madeClips, measuredFacts, placeOfLine, readable, readMade, settingsFor, settledAt, shotsUnder, startParams, unprovenFigures, videoLook, TYPED,
} from "./made-clips";
import { choosePlace, clearNear, placeKeys, placeWords, withRegion, type Chosen } from "./made-place";
import { dimsFace, freeStretches, roomNotes, standStill, stillNote } from "./made-room";
import { useMadePreviews } from "./made-previews";
import { MADE_TOOLS } from "./made-tool-names";
import { tasteForNow } from "../services/style/taste-lines";
import { action, captureFrames, fail, isRecord, num, projectNow, secs, str, type AgentResult } from "./session";
import { offScreen, rememberVersion, theCut } from "./version-timeline";

export { MADE_TOOLS };

const CODE_LIMIT = 20_000;
const FIELD_TYPES = new Set(["text", "lines", "number", "color", "choice", "switch"]);

export async function handleMadeTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (!theCut().hasOpenProject) return fail("Not done. Open a project in Cobble first.");
  if (tool === "make_templates") return templates(input);
  if (tool === "make_clip") return makeClip(input);
  if (tool === "edit_made_clip") return editClip(input);
  if (tool === "look_at_frame") return lookAt(input);
  return fail(`Not done. Unknown tool ${tool}.`);
}

/* ---- Reading ---- */

const fieldLine = (field: MadeField, value: OverlayParam | undefined) => `${field.key} (${field.label.toLowerCase()}${field.options ? `: ${field.options.join(" | ")}` : ""}${field.min !== undefined ? `, ${field.min} to ${field.max}` : ""}) = ${JSON.stringify(value)}`;

function templates(input: Record<string, unknown>): AgentResult {
  const source = madeTemplate(str(input.source));
  if (str(input.source)) return source ? { text: `The code of ${source.name}, to start your own from:\n${source.code}\n\n${MADE_KIT_GUIDE}` } : fail(`Not done. No template ${String(input.source)}. They are ${MADE_TEMPLATES.map((item) => item.id).join(", ")}.`);
  const project = projectNow();
  const look = new Set(MADE_LOOK_FIELDS.map((field) => field.key));
  const made = madeClips(project);
  const lines = project.videoPlan?.plan.lines ?? [];
  const labels = lineLabels(lines);
  const graphics = lines.flatMap((line, i) => (isGraphicShot(line.shotNote) ? [`${line.id} (${labels[i]}): “${line.shotNote}”${project.videoPlan?.made?.[line.id] ? ", made" : ""}`] : []));
  return {
    text: [
      "First ask whether it should be drawn at all: their own footage of the thing, a screen recording, or their face says it better (shot_log). Templates for make_clip:",
      ...MADE_TEMPLATES.filter((item) => !item.asked).map((item) => `- ${item.id}: ${item.description} ${item.seconds} s, place ${item.params.place}. Settings: ${item.fields.filter((field) => !look.has(field.key)).map((field) => fieldLine(field, item.params[field.key])).join("; ")}.${item.numbers ? " Needs numbersFrom." : ""}`),
      "Only when the person asks for one, never by yourself:",
      ...MADE_TEMPLATES.filter((item) => item.asked).map((item) => `- ${item.id}: ${item.description} ${item.seconds} s, place ${item.params.place}. Settings: ${item.fields.filter((field) => !look.has(field.key)).map((field) => fieldLine(field, item.params[field.key])).join("; ")}.${item.numbers ? " Needs numbersFrom." : ""}`),
      `Every made clip also has: color, accent (bars, lines, big numbers and boxes), background (none | card | solid), backgroundColor, font (${MADE_FONTS.join(", ")}), speed (0.5 is half as fast), opacity, align, place (${MADE_PLACES.join(" | ")}; region with x, y, w, h, each 0 to 1).`,
      `This video's own look, used unless you pass something else: ${JSON.stringify(videoLook(project))}. ${project.settings.width}×${project.settings.height}, ${project.settings.frameRate} frames a second.`,
      "Where to put it: leave place out unless the person asks for one. Cobble finds the faces in the footage, all the time the clip is on screen, and picks a place clear of them and of the captions. Pass a place that is on a face and the reply says so, with the nearest clear one.",
      `When to put it: ${roomToday(project)}`,
      `Measured by Cobble, for numbers: ${measuredFacts(project).join("; ") || "nothing yet"}.`,
      made.length ? `Made clips in this cut: ${made.map((item) => `${item.id} (${item.made!.name}) at ${secs(item.start)} for ${secs(item.duration)}, settings ${JSON.stringify(item.params ?? {})}`).join("; ")}.` : "No made clips in this cut yet.",
      graphics.length ? `Graphic shots in the plan (pass lineId to make_clip): ${graphics.join("; ")}.` : "",
      "No template fits? Write your own: pass code, name and fields to make_clip. make_templates with source returns a template's code and the drawing kit.",
      MADE_KIT_GUIDE,
    ].filter(Boolean).join("\n"),
  };
}

/** The stretches to use for a graphic that is about no moment in particular. */
function roomToday(project: Project): string {
  const gaps = freeStretches(project);
  return `when its words are said; one that belongs to no words goes where it hides nothing. ${gaps.length ? `Clear of other graphics and of screen recordings now: ${gaps.map((gap) => `${secs(gap.start)} to ${secs(gap.end)}`).join(", ")}.` : "No stretch is clear of other graphics and of screen recordings: keep it short, and never two at once."}`;
}

/* ---- Making ---- */

function cleanSettings(value: unknown): Record<string, OverlayParam> | string {
  if (value === undefined) return {};
  if (!isRecord(value)) return "settings must be an object of names to values.";
  const out: Record<string, OverlayParam> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" || typeof entry === "boolean" || (typeof entry === "number" && Number.isFinite(entry))) out[key] = entry;
    else if (Array.isArray(entry) && entry.every((item) => typeof item === "string" || typeof item === "number")) out[key] = entry.map(String);
    else return `settings.${key} must be text, a number, true or false, or a list of lines.`;
  }
  return JSON.stringify(out).length > 8_000 ? "The settings are too long." : out;
}

/** The fields Claude names for its own clip, with a starting value each, plus the ones every made clip has. */
function ownFields(value: unknown): { fields: MadeField[]; params: Record<string, OverlayParam> } | string {
  if (!Array.isArray(value) || !value.length) return "Pass fields: every setting the person may change, each with key, label, type and value, so the Edit panel works.";
  const fields: MadeField[] = [];
  const params: Record<string, OverlayParam> = {};
  const look = new Map(MADE_LOOK_FIELDS.map((field) => [field.key, field]));
  for (const item of value.slice(0, 24)) {
    if (!isRecord(item)) return "Each field needs key, label, type and value.";
    const key = str(item.key);
    const type = str(item.type);
    if (!key || !/^[a-z][A-Za-z0-9]{0,30}$/.test(key)) return "Each field's key is one plain word, such as value or barColor.";
    const given = item.value as OverlayParam;
    if (look.has(key)) { if (given !== undefined) params[key] = given; continue; }
    if (!type || !FIELD_TYPES.has(type)) return `${key}: type is one of ${[...FIELD_TYPES].join(", ")}.`;
    if (!str(item.label)) return `${key} needs a label in plain words: the person sees it.`;
    if (given === undefined) return `${key} needs a value to start with.`;
    if (type === "choice" && !(Array.isArray(item.options) && item.options.every((option) => typeof option === "string"))) return `${key} is a choice, so pass its options.`;
    if (fields.some((field) => field.key === key)) return `There are two fields named ${key}.`;
    fields.push({ key, label: str(item.label)!.slice(0, 40), type: type as MadeField["type"], ...(type === "choice" ? { options: item.options as string[] } : {}), ...(num(item.min) !== undefined ? { min: num(item.min) } : {}), ...(num(item.max) !== undefined ? { max: num(item.max) } : {}), ...(num(item.step) ? { step: num(item.step) } : {}) });
    params[key] = given;
  }
  if (!fields.length) return "Name at least one setting of its own, such as its text.";
  return { fields: [...fields, ...MADE_LOOK_FIELDS], params };
}

/** place given as { x, y, w, h } is a region; as a word it is that place. */
function placeSettings(value: unknown): Record<string, OverlayParam> | string {
  if (value === undefined) return {};
  if (typeof value === "string") return (MADE_PLACES as readonly string[]).includes(value) ? { place: value } : `place is one of ${MADE_PLACES.join(", ")}, or { x, y, w, h }.`;
  if (!isRecord(value)) return "place is a word, or { x, y, w, h }.";
  const region = [num(value.x), num(value.y), num(value.w), num(value.h)];
  if (region.some((part) => part === undefined || part < 0 || part > 1)) return "A region is x, y, w and h, each 0 to 1 of the frame.";
  return { place: "region", x: region[0]!, y: region[1]!, w: region[2]!, h: region[3]! };
}

/** The first figure problem, in words for the agent; undefined when every figure shown was given or measured. */
function figureProblem(overlay: CodeOverlay, texts: Array<{ text: string; px: number }>, project: Project): string | undefined {
  const { figures, checkable } = givenFigures(project);
  const bad = unprovenFigures(overlay, texts, figures);
  if (!bad.length || !checkable) return undefined;
  return `${bad.join(", ")} ${bad.length === 1 ? "is not a number" : "are not numbers"} the person gave or Cobble measured. Use only their figures (no points in between, no totals of your own), or ask with ask_tiny_question. Measured by Cobble: ${measuredFacts(project).join("; ") || "nothing yet"}.`;
}

async function run(description: string, actions: Action[]): Promise<string | undefined> {
  let error: string | undefined;
  await runAsOneUndoStep(theCut(), description, async () => {
    for (const step of actions) {
      const result = await theCut().executeAction(step);
      if (!result.success) { error = result.error?.message ?? `${step.type} was rejected.`; return; }
    }
  });
  return error;
}

let count = 0;
const newId = () => `made-${Date.now().toString(36)}-${(count += 1)}`;

const wordCount = (texts: ReadonlyArray<{ text: string }>) => texts.flatMap((item) => item.text.trim().split(/\s+/)).filter(Boolean).length;

/** What is on screen now, with what a viewer would trip over: a preview frame of the cut, or of the clip alone. */
async function shown(overlay: CodeOverlay, project: Project, onTimeline: boolean, chosen: Chosen | null = null): Promise<{ images: Array<{ mimeType: string; data: string }>; notes: string[] }> {
  const reading = await readMade(overlay, project);
  const look = await lookOne(overlay, project, reading);
  const box = drawnBox(reading);
  // When Cobble chose the place, every other one was tried already: placeNote says how that went.
  const onFace = onTimeline && !chosen && box && coversFace(look);
  const clear = onFace ? await clearNear(overlay, project, box) : undefined;
  const notes = madeFindings([look]).map((finding) => `${finding.text}${finding.detail ? ` (${finding.detail}${finding.kind === "made-face" && look.faceAt !== undefined ? `, worst at ${secs(look.faceAt)}` : ""})` : ""}`);
  if (onFace) notes.push(clear ? `The nearest clear place is ${placeWords(clear.place)}: pass it as place, unless the person asked for it to be there.` : "No place is clear of the face all that time: make it shorter, smaller, or start it at another moment.");
  if (onTimeline) {
    notes.push(...await roomNotes(overlay, project, reading));
    const still = overlay.made?.lineId ? "" : stillNote(overlay, wordCount(reading.texts), tasteForNow(project).pace ?? 1, project);
    if (still) notes.push(still);
    // The finished picture, and one frame of each other shot it runs over.
    const settled = overlay.start + settledAt(overlay.duration);
    const at = [settled, ...shotsUnder(project, overlay).filter((time) => Math.abs(time - settled) > 0.4)].slice(0, 3).sort((a, b) => a - b);
    const { frames, error } = await captureFrames(at);
    const images = error ? [] : frames.map(({ canvas }) => ({ mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.76).split(",")[1] ?? "" })).filter((image) => image.data);
    if (images.length) return { images, notes: [at.length > 1 ? `The frames at ${at.map(secs).join(", ")} are below, one for each shot it runs over.` : `The frame at ${secs(settled)} is below.`, ...notes] };
  }
  return { images: await aloneFrames(overlay, project, [settledAt(overlay.duration)]), notes: ["The clip alone, on grey, is below.", ...notes] };
}

const problems = (notes: string[]) => (notes.length > 1 ? `Fix before you say it is done: ${notes.slice(1).join(" ")}` : "Look at it before you say it is done: is the text readable, is anything covered?");

/** How the place was chosen, for the reply: nothing to say when it is simply clear of a face that was found. */
function placeNote(chosen: Chosen | null): string {
  if (!chosen) return "";
  if (!chosen.clear) return ` No place is clear of the ${chosen.guess ? "place a face usually is" : "face"} all that time, so it is where it covers least, about ${Math.max(1, Math.round(chosen.spot.cover * 100))}%, at ${placeWords(chosen.spot.place)}. Make it shorter or smaller, or start it at another moment.`;
  return chosen.guess ? ` It is at ${placeWords(chosen.spot.place)}, but that is a guess: no face was found in the footage there, so it was taken to be where a face usually is. Look at the frame.` : ` It is at ${placeWords(chosen.spot.place)}, clear of the face for as long as it is on screen (measured).`;
}

async function add(overlay: CodeOverlay, project: Project, line?: { id: string; label: string }, chosen: Chosen | null = null): Promise<AgentResult> {
  const actions: Action[] = [];
  const others = project.codeOverlays ?? [];
  let placed: CodeOverlay | null = overlay;
  let where = "";
  if (line) {
    const { start: _s, duration: _d, ...spec } = overlay;
    actions.push(action("plan/setState", { patch: { made: { ...(project.videoPlan?.made ?? {}), [line.id]: spec } } }));
    const spot = placeOfLine(project, line.id, line.label);
    placed = spot ? { ...overlay, start: spot.start, duration: spot.duration } : null;
    if (spot?.markerId) actions.push(action("marker/remove", { markerId: spot.markerId }));
    where = spot ? ` It fills ${line.label === "Hook" ? "the hook" : line.label === "End" ? "the end" : `line ${line.label}`}'s place in the cut.` : ` It fills ${line.label === "Hook" ? "the hook" : line.label === "End" ? "the end" : `line ${line.label}`}'s card on the placeholder timeline; the cut places it when it is built.`;
  }
  if (placed) actions.push(action("codeOverlay/setAll", { overlays: [...others.filter((item) => !line || item.made?.lineId !== line.id), placed] }));
  const error = await run(`Make ${overlay.made!.name.toLowerCase()}`, actions);
  if (error) return fail(`Not done. ${error}`);
  rememberVersion();
  const at = placed ?? overlay;
  const { images, notes } = await shown(at, projectNow(), Boolean(placed), chosen);
  const need = secondsToReadTwice((await readMade(at, projectNow())).texts);
  return { text: `Done. Made ${at.id} (${at.made!.name})${placed ? ` at ${secs(at.start)} for ${secs(at.duration)}` : ""}.${where}${need > at.duration ? ` Its words need about ${need} s.` : ""} ${notes[0]} ${problems(notes)}${placeNote(chosen)} Change it with edit_made_clip.`, images };
}

async function makeClip(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const previewId = str(input.previewId);
  if (previewId) {
    const preview = useMadePreviews.getState().previews.find((item) => item.id === previewId && item.projectId === project.id);
    if (!preview) return fail("Not done. There is no preview with that id. Call make_clip with the code again.");
    if (preview.state === "added") return { text: "That one is on the timeline already." };
    if (preview.state === "left-out") return fail("Not done. The person pressed Leave it out, so it is not added. Ask what they would like instead.");
    return addPreview(preview.id);
  }
  const templateId = str(input.template);
  const code = str(input.code);
  if (Boolean(templateId) === Boolean(code)) return fail("Not done. Pass template (from make_templates), or your own code with name and fields. One of the two.");
  const template = madeTemplate(templateId);
  if (templateId && !template) return fail(`Not done. No template named ${templateId}. They are ${MADE_TEMPLATES.map((item) => item.id).join(", ")}.`);
  if (code && code.length > CODE_LIMIT) return fail(`Not done. The code is ${code.length} characters; the limit is ${CODE_LIMIT}.`);
  const own = code ? ownFields(input.fields) : null;
  if (typeof own === "string") return fail(`Not done. ${own}`);
  if (code && !str(input.name)) return fail("Not done. Name it in a few plain words: the person sees the name on the timeline.");

  const given = cleanSettings(input.settings);
  if (typeof given === "string") return fail(`Not done. ${given}`);
  const place = placeSettings(input.place);
  if (typeof place === "string") return fail(`Not done. ${place}`);
  const asked = { ...given, ...place };
  const fields = withRegion(template?.fields ?? own!.fields, asked);
  const checked = settingsFor(fields, { ...(own?.params ?? {}), ...asked });
  if ("error" in checked) return fail(`Not done. ${checked.error}`);
  // They like things slow: it comes in slower and stays longer.
  const pace = tasteForNow(project).pace ?? 1;
  const params = startParams(templateId, project, { ...(pace > 1 && templateId ? { speed: Math.round((1 / pace) * 100) / 100 } : {}), ...checked.params });

  const lineId = str(input.lineId);
  const lines = project.videoPlan?.plan.lines ?? [];
  const index = lines.findIndex((line) => line.id === lineId);
  if (lineId && index < 0) return fail(`Not done. No plan line ${lineId}. Call plan_read for the ids.`);
  const cutEnd = Math.max(0, ...project.timeline.tracks.filter((track) => !track.hidden).flatMap((track) => track.clips.map((clip) => clip.startTime + clip.duration)));
  const start = num(input.start) ?? (template?.atEnd ? cutEnd : lineId ? 0 : undefined);
  const card = lineId ? currentPlaceholderTimeline().cards.find((item) => item.lineId === lineId) : undefined;
  const duration = num(input.duration) ?? card?.seconds ?? template?.seconds ?? 3;
  if (start === undefined) return fail("Not done. Pass start, in timeline seconds (read_transcript says when a word is said), or lineId for a graphic shot in the plan.");
  if (start < 0 || duration < 0.3 || duration > 120) return fail("Not done. The start must be 0 or more, and the length 0.3 to 120 seconds.");

  const numbersFrom = str(input.numbersFrom)?.slice(0, 200);
  const overlay: CodeOverlay = {
    id: newId(), start, duration, code: template?.code ?? code!, params, ...(template ? { template: template.id } : {}),
    made: { ...(input.asked === true ? { asked: true } : {}), name: (str(input.name) ?? template!.name).slice(0, 60), by: template ? "template" : "claude", fields, ...(numbersFrom ? { numbersFrom } : {}), ...(lineId ? { lineId } : {}) },
  };
  const reading = await readMade(overlay, project);
  if (reading.error) return fail(`Not done. It does not draw: ${reading.error}`);
  // Nobody chose a length: long enough to read twice, then.
  const count = wordCount(reading.texts);
  if (num(input.duration) === undefined && !card) overlay.duration = Math.min(10, Math.max(duration, secondsToReadTwice(reading.texts), stillFor(count, pace) + TASTE.arrive * pace + TASTE.leave));
  // They chose one: the words still stand long enough to be read, unless they chose the speed too.
  else if (template && !lineId && !("speed" in checked.params)) Object.assign(overlay, standStill(overlay, count, pace, project));
  // Nobody chose a place either: one that is clear of every face, all the time it is on screen. A line's graphic is
  // judged where the line is in the cut; before it is there, there is nothing to be clear of.
  let read = reading;
  let chosen: Chosen | null = null;
  const spot = lineId ? placeOfLine(project, lineId, lineLabels(lines)[index]) : { start: overlay.start, duration: overlay.duration };
  if (spot && !placeKeys.some((key) => key in checked.params)) {
    chosen = await choosePlace({ ...overlay, start: spot.start, duration: spot.duration }, project);
    if (chosen) {
      overlay.params = { ...overlay.params, ...chosen.spot.place };
      overlay.made = { ...overlay.made!, fields: withRegion(fields, overlay.params) };
      read = chosen.spot.reading;
    }
  }
  if (!("dim" in checked.params) && !lineId && await dimsFace(overlay, project)) overlay.params = { ...overlay.params, dim: 0 };
  const wrong = figureProblem(overlay, read.texts, project);
  if (wrong) return fail(`Not done. ${wrong}`);
  const hasFigures = template ? template.numbers : reading.texts.some((item) => /\d/.test(item.text));
  if (hasFigures && !numbersFrom) return fail("Not done. Pass numbersFrom: where the figures came from, in plain words for the person, such as “You said: from 200 to 1,000 over 3 months” or “Measured by Cobble: the cut's length”. If nobody gave them, ask with ask_tiny_question.");
  if (template?.numbers && (Array.isArray(params.points) ? !params.points.length : params.value === undefined)) return fail("Not done. There are no numbers in it yet. Pass the person's figures, or ask with ask_tiny_question.");
  if (code) {
    const runId = usePanel.getState().running()?.id;
    useMadePreviews.getState().show({ id: overlay.id, projectId: project.id, overlay, state: "shown", ...(runId ? { runId } : {}) });
    const images = await aloneFrames(overlay, project, [0.2, 0.5, 1].map((at) => Math.min(at, duration - 0.05)).concat(settledAt(duration)));
    const notes = madeFindings([await lookOne(overlay, project, read)]).map((finding) => finding.text);
    return { text: `Not on the timeline yet. The person sees a 1-second preview in the chat. Below: the clip alone on grey at 0.2 s, 0.5 s, 1 s and settled. ${notes.length ? `Fix first: ${notes.join(" ")} ` : ""}If it is right, call make_clip with previewId ${overlay.id} to add it; if not, call make_clip with better code.${placeNote(chosen)}`, images };
  }
  return add(overlay, project, lineId ? { id: lineId, label: lineLabels(lines)[index] } : undefined, chosen);
}

/** The preview goes on the timeline: Claude's next call, or the person's Add it. */
export async function addPreview(id: string): Promise<AgentResult> {
  const project = projectNow();
  const preview = useMadePreviews.getState().previews.find((item) => item.id === id && item.projectId === project.id);
  if (!preview) return fail("Not done. That preview is gone.");
  const lines = project.videoPlan?.plan.lines ?? [];
  const index = lines.findIndex((line) => line.id === preview.overlay.made?.lineId);
  const result = await add(preview.overlay, project, index >= 0 ? { id: lines[index].id, label: lineLabels(lines)[index] } : undefined);
  if (!result.isError) useMadePreviews.getState().mark(id, "added");
  return result;
}

/* ---- Changing ---- */

async function editClip(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const id = str(input.id);
  const planned = Object.entries(project.videoPlan?.made ?? {}).find(([, spec]) => spec.id === id);
  const live = madeById(project, id);
  const card = planned && currentPlaceholderTimeline().cards.find((item) => item.lineId === planned[0]);
  const current: CodeOverlay | undefined = live ?? (planned ? { ...planned[1], start: 0, duration: card?.seconds ?? 3 } : undefined);
  if (!current?.made) return fail(`Not done. No made clip with that id. ${madeClips(project).map((item) => `${item.id} (${item.made!.name})`).join(", ") || "There are none in this cut"}.`);
  const overlays = project.codeOverlays ?? [];
  const planPatch = (spec: CodeOverlay | null): Action[] => {
    if (!planned) return [];
    const { [planned[0]]: _old, ...rest } = project.videoPlan!.made!;
    if (!spec) return [action("plan/setState", { patch: { made: rest } })];
    const { start: _s, duration: _d, ...kept } = spec;
    return [action("plan/setState", { patch: { made: { ...rest, [planned[0]]: kept } } })];
  };
  if (input.remove === true) {
    const error = await run(`Remove ${current.made.name.toLowerCase()}`, [...planPatch(null), ...(live ? [action("codeOverlay/setAll", { overlays: overlays.filter((item) => item.id !== id) })] : [])]);
    if (error) return fail(`Not done. ${error}`);
    rememberVersion();
    return { text: `Done. Removed ${current.made.name}.` };
  }
  const given = cleanSettings(input.settings);
  if (typeof given === "string") return fail(`Not done. ${given}`);
  const place = placeSettings(input.place);
  if (typeof place === "string") return fail(`Not done. ${place}`);
  const code = str(input.code);
  if (code && code.length > CODE_LIMIT) return fail(`Not done. The code is ${code.length} characters; the limit is ${CODE_LIMIT}.`);
  const own = input.fields !== undefined ? ownFields(input.fields) : null;
  if (typeof own === "string") return fail(`Not done. ${own}`);
  if (own && !code) return fail("Not done. New fields need the code that reads them.");
  const fields = withRegion(own?.fields ?? current.made.fields, { ...given, ...place });
  const checked = settingsFor(fields, { ...(own?.params ?? {}), ...given, ...place });
  if ("error" in checked) return fail(`Not done. ${checked.error}`);
  const start = num(input.start) ?? current.start;
  const duration = num(input.duration) ?? current.duration;
  if (start < 0 || duration < 0.1 || duration > 600) return fail("Not done. The start must be 0 or more, and the length above 0.");
  const params = readable({ ...(current.params ?? {}), ...checked.params });
  const byHand = input.byHand === true;
  const newFigures = changesFigures(current.params, params, fields, code ? undefined : current.template) || Boolean(code);
  const numbersFrom = str(input.numbersFrom)?.slice(0, 200) ?? (byHand && newFigures ? `${TYPED} it here.` : current.made.numbersFrom);
  const next: CodeOverlay = {
    ...current, start, duration, params, code: code ?? current.code,
    ...(code ? { template: undefined } : {}),
    made: { ...current.made, name: str(input.name)?.slice(0, 60) ?? current.made.name, by: code ? "claude" : current.made.by, fields, ...(numbersFrom ? { numbersFrom } : {}) },
  };
  const reading = await readMade(next, project);
  if (reading.error) return fail(`Not done. With that change it does not draw: ${reading.error} Nothing was changed.`);
  if (!byHand && newFigures) {
    const wrong = figureProblem(next, reading.texts, project);
    if (wrong) return fail(`Not done. ${wrong}`);
    if (!str(input.numbersFrom) && current.made.numbersFrom && changesFigures(current.params, params, fields, code ? undefined : current.template)) return fail("Not done. The figures change, so say where the new ones came from in numbersFrom, such as “You said: 1,200 instead”.");
  }
  const actions = [...planPatch(next), ...(live ? [action("codeOverlay/setAll", { overlays: overlays.map((item) => (item.id === id ? next : item)) })] : [])];
  const error = await run(`Change ${current.made.name.toLowerCase()}`, actions);
  if (error) return fail(`Not done. ${error}`);
  rememberVersion();
  if (byHand) return { text: "Done." };
  const { images, notes } = await shown(next, projectNow(), Boolean(live));
  return { text: `Done. Changed ${next.id} (${next.made!.name})${live ? `, at ${secs(start)} for ${secs(duration)}` : ""}. One undo step. ${notes[0]} ${problems(notes)}`, images };
}

/* ---- Looking ---- */

async function lookAt(input: Record<string, unknown>): Promise<AgentResult> {
  const project = projectNow();
  const id = str(input.id);
  const times = Array.isArray(input.times) ? input.times.filter((time): time is number => typeof time === "number" && time >= 0).slice(0, 6) : [];
  const clip = madeById(project, id);
  if (id && !clip) {
    const planned = Object.entries(project.videoPlan?.made ?? {}).find(([, spec]) => spec.id === id);
    if (!planned) return fail("Not done. No made clip with that id. Call make_templates to list them.");
    const seconds = currentPlaceholderTimeline().cards.find((item) => item.lineId === planned[0])?.seconds ?? 3;
    return { text: "The clip alone, on grey. Its line is not in the cut yet.", images: await aloneFrames({ ...planned[1], start: 0, duration: seconds }, project, times.length ? times : [settledAt(seconds)]) };
  }
  // With an id the times are the clip's own seconds; without, the timeline's.
  const at = clip ? (times.length ? times : [settledAt(clip.duration)]).map((time) => clip.start + Math.min(time, Math.max(0, clip.duration - 0.02))) : times;
  if (!at.length) return fail("Not done. Pass times in timeline seconds, or the id of a made clip.");
  const { frames, error, notes } = await captureFrames(at);
  if (error || !frames.length) return fail(`Not done. ${error ?? "The frames could not be read."}`);
  const under = madeClips(project).filter((item) => at.some((time) => time >= item.start && time < item.start + item.duration));
  const said: string[] = [];
  let guess = false;
  for (const item of under) {
    const look = await lookOne(item, project);
    guess ||= Boolean(look.faceGuess);
    said.push(...madeFindings([look]).map((finding) => `${item.id}: ${finding.text}${finding.detail ? ` (${finding.detail})` : ""}`));
  }
  return {
    text: [`The cut at ${at.map(secs).join(", ")}.`, ...notes, under.length ? `Made clips on screen: ${under.map((item) => `${item.id} (${item.made!.name})`).join(", ")}. ${said.length ? `Measured problems: ${said.join(" ")}` : `Measured: the text is large enough, on long enough, and off every face for as long as it is on screen.${guess ? " No face was found in some of the footage, so there it was taken to be where a face usually is: look for yourself." : ""}`}` : "No made clip is on screen there.", offScreen() ? `This is ${theCut().versionId}, which is not on screen.` : ""].filter(Boolean).join(" "),
    images: frames.map(({ canvas }) => ({ mimeType: "image/jpeg", data: canvas.toDataURL("image/jpeg", 0.8).split(",")[1] ?? "" })),
  };
}
