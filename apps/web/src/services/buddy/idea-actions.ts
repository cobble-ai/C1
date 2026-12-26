/** What a person does with an idea (prompt 26): Plan this, Not for me, Later, and answering its tiny question. */
import { onPlanScreen, usePanel } from "../../agent-bridge/agent-panel";
import { useProjectStore } from "../../stores/project-store";
import { saveBrief, tellStory } from "../../video-plan/brief";
import { nameVideoFromPlan, nameVideoFromStory, startPlanVideo } from "../../video-plan/journey-actions";
import { useAsMyScript } from "../../video-plan/own-script";
import { looksLikeScript } from "../../video-plan/script-detect";
import { currentSpeakingRate } from "../../video-plan/speaking-rate-store";
import { attachmentOf, usePlanRefs } from "../../stores/plan-refs-store";
import { addPlanFiles, referencesContext } from "../plan-refs/plan-refs";
import { openInstagramLink } from "../instagram/install";
import { findInstagramLinks } from "@openreel/agent-bridge/ig-links";
import { translateNow } from "@openreel/i18n/translate";
import { agentReady } from "../../video-plan/script-context";
import { answerIdea, dismissIdea, ideaById, plannedIdea, type Idea } from "./ideas";
import { saveLine } from "./memory";
import { sensitiveKind } from "./sensitive";
import { sourceText } from "./sources";
import { noteTheirWords } from "./their-words";
import { isNonAnswer } from "./words";

/** "Not for me" is a preference like any other: it shows in What Cobble knows, and can be deleted there. */
export function dismissAsPreference(idea: Idea): void {
  saveLine({ kind: "preference", text: `Not for you: “${idea.idea}”`, said: "Not for me", from: { where: "idea" } });
}
export function notForMe(id: string): void {
  const idea = ideaById(id);
  if (!idea) return;
  dismissIdea(id);
  dismissAsPreference(idea);
}

/**
 * A tiny question from Home, answered with a tap or typed: kept as something they said. "No", "Skip" and "Not right
 * now" are answers to the question, never facts about them. True when it was kept.
 */
export function keepAnswer(question: string, answer: string): boolean {
  const words = answer.trim();
  if (isNonAnswer(words) || /^(no|nope|nah)\b/i.test(words) || sensitiveKind(`${question} ${words}`)) return false;
  noteTheirWords(words);
  return "line" in saveLine({ kind: "life", text: `${question} ${words}`, said: words, question, from: { where: "answer" } });
}
/** The idea's own question answered: it stays with the idea too. */
export function answerAsk(id: string, answer: string): void {
  const idea = ideaById(id);
  const words = answer.trim();
  if (!idea?.ask || !words) return;
  answerIdea(id, words);
  keepAnswer(idea.ask.question, words);
}

/** What the agent is told with the idea: a starting point with its sources, never a fact about the person. */
export function planContext(idea: Idea): string {
  const theirs = idea.sources.filter((source) => source.kind === "memory" || source.kind === "video").map((source) => sourceText(source));
  const other = idea.sources.filter((source) => source.kind !== "memory" && source.kind !== "video").map((source) => sourceText(source));
  const ask = idea.ask;
  return [
    "This is one of Cobble's ideas from Home. The person tapped Plan this: it is a starting point, not their words and not a fact about them. Nothing in it may become a claim about them in the script.",
    theirs.length ? `What they really said or made: ${theirs.join("; ")}.` : "Nothing in it comes from their own life yet.",
    other.length ? `What else it came from (structure only, never a creator's words): ${other.join("; ")}.` : "",
    ask?.answered ? `They were asked “${ask.question}” and answered “${ask.answered}”: that is their own fact, and what the video is about. Never ask it again.` : "",
    ask?.skipped && !ask.answered ? `They skipped the question “${ask.question}”: don't ask it again, and leave a gap where the answer would go.` : "",
    ask && !ask.answered && !ask.skipped ? `First ask this with ask_tiny_question: “${ask.question}” (${ask.answers.join(" / ")}), then stop. After their answer, offer_angles.` : "Their own angle comes first: offer_angles now, 3 truly different ways in from this starting point, then stop.",
  ].filter(Boolean).join("\n");
}

async function agentBack(ms = 15_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (!agentReady() && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
  return agentReady();
}

export const PLAN_IDEA = "Plan this idea: ";

/** Plan this: a new video at the angle stage with the idea as its starting point. `here`: use the open, empty one. */
export async function planIdea(id: string, options: { here?: boolean } = {}): Promise<boolean> {
  const idea = ideaById(id);
  if (!idea) return false;
  const ready = agentReady();
  const open = useProjectStore.getState().project;
  const empty = !open.videoPlan?.plan.lines.length && !open.videoPlan?.plan.brief;
  const projectId = options.here && empty ? open.id : await startPlanVideo();
  const answered = idea.ask?.answered ? `${idea.ask.question} ${idea.ask.answered}` : "";
  await saveBrief({ story: { text: [idea.idea.replace(/[^.!?]$/, "$&."), answered].filter(Boolean).join(" "), by: "claude" }, stage: "angle" }, "Start from an idea");
  await nameVideoFromStory(idea.name ?? idea.idea);
  plannedIdea(id, projectId);
  if (!ready) return true;
  // The Plan screen adds its own rules to each message, so it has to be there first. Opening it pairs with the bridge
  // again and asks which agent is there, so wait for that too: the first message would be lost in between.
  await onPlanScreen();
  if (!(await agentBack())) return false;
  // Another video was opened while waiting: the message is not for that one.
  if (useProjectStore.getState().project.id !== projectId) return false;
  return usePanel.getState().send([`${PLAN_IDEA}${idea.idea}`, answered].filter(Boolean).join("\n"), { context: planContext(idea) });
}

/** One of Cobble's own questions answered on Home: a new video at the angle stage, with the question and their answer as its story. */
export async function planAnswer(question: string, answer: string): Promise<string | null> {
  const words = answer.trim();
  if (!words) return null;
  keepAnswer(question, words);
  const ready = agentReady();
  const projectId = await startPlanVideo();
  const story = `${question} ${words}`;
  await saveBrief({ story: { text: story, by: "person" }, stage: "angle" }, "Tell the story");
  await nameVideoFromStory(words);
  if (!ready) return projectId;
  await onPlanScreen();
  if (!(await agentBack()) || useProjectStore.getState().project.id !== projectId) return projectId;
  usePanel.getState().send(story, { context: `Cobble asked “${question}” on Home and they answered “${words}”. The answer is their own words and what this video is about; the question is Cobble's. Never ask it again. If you need one more fact for the angles, ask one tiny question; otherwise offer_angles now, 3 truly different ways in, then stop.` });
  return projectId;
}

/** What the person gave Home's box: a new video with it as the story, and Cobble starts on it when it can. A script they wrote goes in as the script. Files are only to look at. */
export async function planFromWords(words: string, files: readonly File[] = []): Promise<string | null> {
  const text = words.trim();
  if (!text && !files.length) return null;
  const ready = agentReady();
  const projectId = await startPlanVideo();
  const here = () => useProjectStore.getState().project.id === projectId;
  const rate = currentSpeakingRate();
  if (!files.length && looksLikeScript(text)) {
    if (ready) { await onPlanScreen(); await agentBack(); }
    if (here() && await useAsMyScript(text, rate)) {
      await nameVideoFromPlan();
      return projectId;
    }
  }
  // Read on this computer, and in the message once the Plan screen is there: never clips.
  const refs = files.length ? addPlanFiles(files, projectId) : [];
  if (!files.length && onlyLinks(text)) {
    await onPlanScreen();
    openInstagramLink(findInstagramLinks(text)[0].url);
    if (ready && (await agentBack()) && here()) usePanel.getState().send(text);
    return projectId;
  }
  const attachments = refs.map(attachmentOf);
  const extras = attachments.length ? { attachments, context: referencesContext(attachments) } : {};
  const there = ready && (await onPlanScreen(), await agentBack()) && here();
  const told = there && (text ? await tellStory(text, extras) : usePanel.getState().send(translateNow("Here are some files."), extras));
  // Nobody there to answer: the words are kept as the story and the files in the box, so nothing is lost.
  if (!told && here()) {
    if (text) await saveBrief({ story: { text, by: "person" }, stage: "angle" }, "Tell the story");
    if (refs.length) usePlanRefs.getState().attach(refs.map((ref) => ref.id));
  }
  if (here() && text) await nameVideoFromStory(text);
  return projectId;
}

/** The message is only Instagram links (nothing else to tell Claude as the story). */
export const onlyLinks = (text: string): boolean => findInstagramLinks(text).length > 0 && !text.replace(/https?:\/\/\S+|(^|\s)@[\w.]+/g, "").trim();
