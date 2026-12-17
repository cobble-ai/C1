/** The inspiration board for the agent: list it, read one card, fix a card, keep a link, and open a version like one. */
import { findInspiration, useInspirationStore, type InspirationItem } from "../stores/inspiration-store";
import { cardLine, hookStructure, INSPIRATION_HOOK_LABEL } from "../services/inspiration/inspiration";
import { addVersions } from "./version-timeline";
import type { AgentResult } from "./session";

export const INSPIRATION_TOOLS = new Set(["list_inspiration", "read_inspiration", "edit_inspiration", "add_inspiration_link", "apply_inspiration"]);

const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const fail = (text: string): AgentResult => ({ text, isError: true });

function line(item: InspirationItem): string {
  if (item.kind === "link") return `${item.id} link ${item.url}${item.note ? `, note: ${item.note}` : ""}. Kept as a reference only; Cobble never opens it.`;
  if (item.status === "reading") return `${item.id} ${item.name}: still being read.`;
  if (item.status === "failed" || !item.card) return `${item.id} ${item.name}: could not be read. ${item.notes.join(" ")}`;
  return `${item.id} ${cardLine(item.name, item.card)}${item.note ? ` Note: ${item.note}` : ""}${item.edited.length ? ` Changed by hand: ${item.edited.join(", ")}.` : ""}`;
}

export async function handleInspirationTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  const { items } = useInspirationStore.getState();
  if (tool === "list_inspiration") {
    if (!items.length) return { text: "The inspiration board is empty. The person adds reels they saved, or links with a note, in Inspiration." };
    return { text: items.map(line).join("\n") };
  }
  if (tool === "add_inspiration_link") {
    const added = useInspirationStore.getState().addLink(str(input.url) ?? "", str(input.note));
    if ("error" in added) return fail(`Not done. ${added.error}`);
    return { text: `Done. Kept ${added.item.url} as ${added.item.id}. Cobble will not open or download it; for a card, the person adds the video file.` };
  }
  const item = findInspiration(items, str(input.id));
  if (!item) return fail(`Not done. ${str(input.id) ? `No reference ${str(input.id)} on the board.` : "Pass the id of a reference."} Call list_inspiration.`);
  if (tool === "read_inspiration") {
    const notes = item.notes.length ? `\nWhat could not be read: ${item.notes.join(" ")}` : "";
    return { text: `${line(item)}${item.card ? `\nTo open like it: ${hookStructure(item.card)}` : ""}${notes}` };
  }
  if (tool === "edit_inspiration") {
    const fields = typeof input.fields === "object" && input.fields !== null ? (input.fields as Record<string, unknown>) : {};
    if (!Object.keys(fields).length) return fail("Not done. Pass fields to change, such as { hook: \"story\" }.");
    const edited = useInspirationStore.getState().editCard(item.id, fields);
    if ("error" in edited) return fail(`Not done. ${edited.error}`);
    return { text: `Done. ${line(edited.item)}` };
  }
  if (tool === "apply_inspiration") {
    if (!item.card) return fail(`Not done. ${item.kind === "link" ? "A link has no card; Cobble does not open links." : "That reference has no card yet."}`);
    const structure = hookStructure(item.card);
    const kind = INSPIRATION_HOOK_LABEL[item.card.hook];
    const versionId = str(input.versionId);
    let target = versionId;
    if (!target) {
      try {
        [target] = addVersions([{ name: `${kind} hook, like ${item.name}`.slice(0, 40), brief: `Hook structure from ${item.name}: ${structure}`.slice(0, 160) }], str(input.from));
      } catch (error) {
        return fail(`Not done. ${error instanceof Error ? error.message : "The version could not be made."} Call list_versions.`);
      }
      window.dispatchEvent(new Event("cobble:variations-made"));
    }
    return {
      text: [
        versionId ? `Use ${target} for this.` : `Done. Made ${target} for this; nothing on screen changed.`,
        `${structure}`,
        `Now, with versionId ${target}: write an opening line in the person's own words that is ${kind === "Bold claim" ? "a bold claim" : `a ${kind.toLowerCase()}`} about their video, not the reference's words, and call edit_opening.${item.card.cutsInFirst3 ? " Cuts in the first seconds come from edit_trim or edit_reorder on their own footage." : ""} Then look at frames 0.5 and 1.5.`,
      ].join("\n"),
    };
  }
  return fail(`Not done. There is no tool named ${tool}.`);
}
