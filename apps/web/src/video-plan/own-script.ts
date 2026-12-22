/**
 * "Use it as my script" (prompt 20, part 2): the pasted text through the plan parser into script lines, the person's
 * words kept exactly; the brief gets "Script: yours" and jumps to Script. With an agent connected, Claude hears it and
 * offers only what's missing (format and hook if not clear, then shots); it never rewrites lines unless asked (the
 * brief says so, and plan_set refuses a whole rewrite of the person's own script).
 */
import type { SpeakingRate } from "@openreel/core";
import { usePanel } from "../agent-bridge/agent-panel";
import { saveBrief } from "./brief";
import { planState } from "./plan-commands";
import { agentReady } from "./script-context";
import { setPastedPlan } from "./script-actions";
import { guessScript } from "./script-detect";

export const OWN_SCRIPT_MESSAGE = "I pasted my own script. It's in the script now, line by line.";
export const OWN_SCRIPT_CONTEXT =
  "The person pasted their own script and pressed Use it as my script: it is already in the plan, in their words. Do not rewrite, reorder or shorten their lines unless they ask, and do not offer angles: the script is the angle. In one short sentence, say what you see (how long it is, what format it reads as), then offer only what is missing: a format and hook with offer_formats if they are not clear from the script, then the shots with plan_set_layout.";

export async function useAsMyScript(text: string, rate: SpeakingRate): Promise<boolean> {
  const guess = guessScript(text, rate);
  if (!guess) return false;
  const brief = planState()?.plan.brief;
  await setPastedPlan(brief ? { ...guess.plan, brief } : guess.plan);
  await saveBrief({ stage: "script", yours: true }, "Use my script");
  if (agentReady() && !usePanel.getState().running()) usePanel.getState().send(OWN_SCRIPT_MESSAGE, { context: OWN_SCRIPT_CONTEXT });
  return true;
}
