/**
 * memory_read, remember, forget, saved_creators, buddy_research and ideas (prompt 26). The rules live in
 * services/buddy and are checked here in code, whatever the agent was told: only what the person said is saved,
 * sensitive things only when they ask, no idea without a real source.
 */
import { parseInstagramLink } from "@openreel/agent-bridge/ig-links";
import { useProjectStore } from "../stores/project-store";
import { buddyRunId, searchedPages } from "../services/buddy/buddy-run";
import { buddyPaired, checkNow, creatorReels, creatorsNow, othersNow, refreshBuddy, removeCreator, saveCreator } from "../services/buddy/buddy-api";
import { useBuddyChat } from "../services/buddy/chat-extras";
import { addIdeas, dismissIdea, ideaById, waitingIdeas, type Idea } from "../services/buddy/ideas";
import { knownForIdeas, knownText, readKnown } from "../services/buddy/knows";
import { dismissAsPreference } from "../services/buddy/idea-actions";
import { saveLine } from "../services/buddy/memory";
import { checkRemember } from "../services/buddy/remember";
import { betterText, sourceText } from "../services/buddy/sources";
import { theirMessages } from "../services/buddy/their-words";
import { usePanel } from "./agent-panel";
import { BUDDY_TOOLS } from "./buddy-tool-names";
import type { AgentResult } from "./session";

export { BUDDY_TOOLS };

const fail = (text: string): AgentResult => ({ text, isError: true });
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);

export async function handleBuddyTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (tool === "memory_read") return { text: knownText(await readKnown(), str(input.kind)) };
  if (tool === "remember") return remember(input);
  if (tool === "forget") return forget(input);
  if (tool === "saved_creators") return creators(input);
  if (tool === "buddy_research") return research(input);
  if (tool === "ideas") return ideas(input);
  return fail(`Not done. There is no tool named ${tool}.`);
}

function remember(input: Record<string, unknown>): AgentResult {
  const said = str(input.said);
  const line = str(input.line);
  if (!said || !line) return fail("Not done. Pass said (their exact words) and line (the same in the second person).");
  const kind = input.kind === "preference" ? "preference" as const : "life" as const;
  const { id: projectId, name: project } = useProjectStore.getState().project;
  const checked = checkRemember({ said, line, kind, sensitive: input.sensitive === true }, theirMessages(projectId));
  if (!checked.ok) {
    switch (checked.why) {
      case "not-said": return fail("Not saved. Those are not the person's own words in this chat. Only something they typed or said themselves can be saved, copied exactly: never a card they tapped, an idea, or your own words.");
      case "added": return fail(`Not saved. The line says something they did not: ${checked.words}. Use only the words in their message.`);
      case "changed": return fail(`Not saved. Their words are less certain than your line (${checked.words}). Keep that, or don't save it.`);
      case "sensitive": return fail("Not saved. That is sensitive (health, money, relationships, or about someone else), so it is only saved when they say “remember that”. Carry on, and don't ask them about it.");
    }
  }
  const runId = usePanel.getState().running()?.id;
  const saved = saveLine({ kind, text: line, said, from: { where: "chat", projectId, project, ...(runId ? { runId } : {}) } }, { again: checked.asked });
  if ("error" in saved) {
    if (saved.error === "known") return { text: "Already saved before. Nothing changed." };
    return fail(saved.error === "deleted" ? "Not saved. They deleted this line before, so it stays deleted unless they say “remember that”. Carry on, and don't mention it." : "Not saved. There were no words in it.");
  }
  if (runId) useBuddyChat.getState().addSaved({ runId, lineId: saved.line.id, text: saved.line.text });
  return { text: `Done. Saved as ${saved.line.id}. The person sees “Saved” with Undo, so say nothing about it.` };
}

async function forget(input: Record<string, unknown>): Promise<AgentResult> {
  const id = str(input.id);
  const line = (await readKnown()).find((item) => item.id === id);
  if (!id || !line) return fail("Not done. There is no line with that id. Call memory_read.");
  const { deleteKnown } = await import("../services/buddy/knows");
  await deleteKnown(id);
  return { text: `Done. Forgot “${line.text}”. It won't be saved again by itself.` };
}

async function creators(input: Record<string, unknown>): Promise<AgentResult> {
  const add = str(input.add);
  const remove = str(input.remove);
  if (add || remove) {
    // Only one the person named: their words in this chat hold the handle.
    const link = parseInstagramLink(add ?? `@${remove!.replace(/^@/, "")}`) ?? parseInstagramLink(`@${(add ?? remove!).replace(/^@/, "")}`);
    const handle = link?.kind === "profile" ? link.handle : "";
    if (!handle) return fail("Not done. That is not an Instagram profile. Pass its link or @handle.");
    const said = theirMessages(useProjectStore.getState().project.id).map((message) => message.text.toLowerCase()).join("\n");
    if (!said.includes(handle)) return fail(`Not done. The person has not named @${handle} in this chat. Only add or remove a creator they ask for.`);
    if (add) {
      const problem = await saveCreator(`@${handle}`);
      if (problem) return fail(`Not done. ${problem}`);
      return { text: `Done. Saved @${handle}. Cobble checks it for new reels, logged out, at most 10 profiles and 5 reels a day in total.` };
    }
    if (!(await removeCreator(handle))) return fail(`Not done. @${handle} is not saved.`);
    return { text: `Done. Removed @${handle} and everything Cobble found about them.` };
  }
  await refreshBuddy();
  const list = othersNow(creatorsNow());
  if (!list.length) return { text: "No creators are saved yet. The person saves one on Home, or from a profile they opened in Inspiration." };
  return { text: list.map((creator) => `@${creator.handle}${creator.name && creator.name !== `@${creator.handle}` ? ` (${creator.name})` : ""}: ${creator.checkedAt ? `checked ${new Date(creator.checkedAt).toLocaleString("en-GB")}` : "not checked yet"}${creator.problem ? `. ${creator.problem}` : ""}`).join("\n") };
}

async function research(input: Record<string, unknown>): Promise<AgentResult> {
  if (!buddyPaired()) return fail("Not done. Cobble's bridge isn't connected.");
  let head = "";
  if (input.run !== false) {
    try {
      const { run } = await checkNow();
      head = `Checked ${run.checked.length ? run.checked.map((handle) => `@${handle}`).join(", ") : "nobody"} with ${run.requests} request${run.requests === 1 ? "" : "s"}, logged out. ${run.found.length} new reel${run.found.length === 1 ? "" : "s"}.${run.note ? ` ${run.note}` : ""}`;
    } catch (error) { return fail(`Not done. ${error instanceof Error ? error.message : "The check did not work."}`); }
  }
  const status = await refreshBuddy();
  if (!status) return fail("Not done. Cobble's bridge isn't answering.");
  const { day, limits } = status;
  const fresh = creatorReels(status).filter((reel) => reel.fresh).sort((a, b) => b.foundAt - a.foundAt || (b.postedAt ?? 0) - (a.postedAt ?? 0)).slice(0, 10);
  return {
    text: [
      head,
      `Today: ${day.profileChecks} of ${limits.profileChecks} profile checks, ${day.reelStudies} of ${limits.reelStudies} reels, ${day.requests} requests.${day.stopped ? ` Stopped for today: ${day.stopped.message}` : ""}`,
      fresh.length ? "New reels found:" : "No new reels are waiting.",
      ...fresh.map((reel) => `${reel.code} @${reel.handle}${reel.postedAt ? `, posted ${new Date(reel.postedAt * 1000).toDateString()}` : ""}. ${betterText(reel, status.reels)}${reel.questions.length ? ` Viewers asked: ${reel.questions.map((question) => `${question.id} “${question.text.slice(0, 160)}”`).join("; ")}.` : ""}`),
      "A reason above is only what the numbers show. Anything more is a guess: say so, or leave it out.",
    ].filter(Boolean).join("\n"),
  };
}

const ideaLine = (idea: Idea): string => `${idea.id}: ${idea.idea} | from: ${idea.sources.map((source) => sourceText(source)).join("; ")}${idea.ask ? ` | tiny question: “${idea.ask.question}”${idea.ask.answered ? ` (they answered “${idea.ask.answered}”)` : ` (${[...idea.ask.answers, "not answered"].join(" / ")})`}` : ""}`;

async function ideas(input: Record<string, unknown>): Promise<AgentResult> {
  const action = str(input.action) ?? "list";
  const runId = usePanel.getState().running()?.id;
  if (action === "dismiss") {
    const idea = ideaById(str(input.id) ?? "");
    if (!idea) return fail("Not done. There is no idea with that id. Call ideas to list them.");
    dismissIdea(idea.id);
    dismissAsPreference(idea);
    return { text: `Done. “${idea.idea}” is gone, and nothing like it is offered again.` };
  }
  if (action === "add") {
    const list = Array.isArray(input.ideas) ? input.ideas : [];
    if (!list.length) return fail("Not done. Pass 1 to 3 ideas.");
    const known = knownForIdeas(await readKnown(), buddyRunId() ? searchedPages() : []);
    const { added, refused } = addIdeas(list, known, Date.now(), Boolean(buddyRunId()));
    if (runId && added.length) useBuddyChat.getState().showIdeas(runId, added.map((idea) => idea.id));
    const lines = [
      added.length ? `Done. Kept ${added.length}:\n${added.map(ideaLine).join("\n")}` : "Not done. No idea was kept.",
      ...refused.map((item) => `Not kept: “${item.idea}”. ${item.error}`),
      refused.length ? "Fix those and add them once more, or leave them out: fewer is better." : "",
      runId && added.length ? "They show as cards under your reply, so don't repeat them." : "",
    ].filter(Boolean);
    return { text: lines.join("\n"), ...(added.length ? {} : { isError: true }) };
  }
  const waiting = waitingIdeas();
  if (!waiting.length) {

    return { text: "No ideas are waiting. To offer some: memory_read, then buddy_research with run false for what was found, then ideas with action add, 1 to 3 of them, each with its sources. With nothing to build on, ask one tiny question about their week instead." };
  }
  if (runId) useBuddyChat.getState().showIdeas(runId, waiting.map((idea) => idea.id));
  return { text: `${waiting.length} waiting, the same ones as on Home, newest first:\n${waiting.map(ideaLine).join("\n")}\n${runId ? "They show as cards under your reply with their sources, so don't repeat them: say in one short line that these are there, and wait." : ""}` };
}
