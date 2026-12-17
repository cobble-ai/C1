/**
 * Trial reels for the agent: make a set from a matrix, export it with trial-set.csv, take results the person
 * read out or pasted, say what won, save winners to the style, and suggest the next test.
 */
import { useProjectStore } from "../stores/project-store";
import { activeStyle, useStyleStore } from "../stores/style-store";
import { findTrial, useTrialStore, verdictsOf, type TrialSet } from "../stores/trial-store";
import {
  buildMatrix,
  checkMatrix,
  describeMatrix,
  describePreference,
  parseInsights,
  trialFileName,
  trialSetCsv,
  VARIABLE_HOW,
  VARIABLE_LABEL,
  VARIABLES,
  type TrialFactor,
  type TrialResult,
  type TrialVariable,
} from "../services/trial-reels/trial";
import { addVersions } from "./version-timeline";
import { exportVersionsAsVideo } from "./export-mp4";
import type { AgentResult } from "./session";
import { useInspirationStore } from "../stores/inspiration-store";
import { describeNext, suggestFromBoard } from "../services/inspiration/inspiration";

export const TRIAL_TOOLS = new Set(["create_trial_set", "export_trial_set", "record_trial_results", "read_trial_results", "save_trial_winners", "suggest_next_test"]);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const fail = (text: string): AgentResult => ({ text, isError: true });
const projectId = () => useProjectStore.getState().project.id;

export function factorsFrom(raw: unknown): TrialFactor[] | string {
  if (!Array.isArray(raw)) return "Pass variables: a list of { variable, options }.";
  const factors: TrialFactor[] = [];
  for (const item of raw) {
    if (!isRecord(item)) return "Each variable needs a name and its options.";
    const variable = str(item.variable) as TrialVariable | undefined;
    if (!variable || !VARIABLES.includes(variable)) return `Each variable is one of ${VARIABLES.join(", ")}.`;
    const options = Array.isArray(item.options) ? item.options : [];
    factors.push({
      variable,
      levels: options.map((option) =>
        isRecord(option) ? { label: (str(option.label) ?? "").slice(0, 30), ...(str(option.detail) ? { detail: str(option.detail)!.slice(0, 120) } : {}) } : { label: String(option).slice(0, 30) },
      ),
    });
  }
  return factors;
}

function trialOrFail(input: Record<string, unknown>): TrialSet | AgentResult {
  const trial = findTrial(useTrialStore.getState().sets, str(input.setId), projectId());
  return trial ?? fail(`Not done. ${str(input.setId) ? `No trial set ${str(input.setId)} in this project.` : "This project has no trial set yet. Make one with create_trial_set."}`);
}

const isTrial = (value: TrialSet | AgentResult): value is TrialSet => "cells" in value;

function cellIndex(trial: TrialSet, input: Record<string, unknown>): number | undefined {
  if (typeof input.index === "number") return input.index;
  const versionId = str(input.versionId);
  return trial.cells.find((cell) => cell.versionId === versionId)?.index;
}

/** Results, verdicts and warnings in plain lines. */
export function describeTrial(trial: TrialSet): string {
  const lines = [`${trial.id} “${trial.name}”: ${describeMatrix(trial.factors)}.`];
  for (const cell of trial.cells) {
    const r = trial.results[cell.index];
    lines.push(
      `${cell.index}. ${cell.versionId} “${cell.name}”: ${r ? `${r.views.toLocaleString("en")} views, ${r.avgWatchSeconds} s average watch, ${r.shares} shares, ${r.saves} saves` : "no results yet"}.`,
    );
  }
  for (const verdict of verdictsOf(trial)) {
    lines.push(verdict.sentence + (verdict.warning ? ` Warning: ${verdict.warning}` : ""));
  }
  if (trial.savedAt) lines.push("Its winners are saved in the style.");
  return lines.join("\n");
}

export async function handleTrialTool(tool: string, input: Record<string, unknown>): Promise<AgentResult> {
  if (tool === "create_trial_set") {
    const factors = factorsFrom(input.variables);
    if (typeof factors === "string") return fail(`Not done. ${factors}`);
    const problem = checkMatrix(factors);
    if (problem) return fail(`Not done. ${problem}`);
    const cells = buildMatrix(factors);
    const name = str(input.name) ?? describeMatrix(factors);
    let ids: string[];
    try {
      ids = addVersions(cells.map((cell) => ({ name: cell.name, brief: cell.spec })), str(input.from));
    } catch (error) {
      return fail(`Not done. ${error instanceof Error ? error.message : "The versions could not be made."} Call list_versions.`);
    }
    const trial = useTrialStore.getState().add({ projectId: projectId(), name, factors, versionIds: ids });
    window.dispatchEvent(new Event("cobble:variations-made"));
    const how = factors.map((factor) => `${VARIABLE_LABEL[factor.variable]}: ${VARIABLE_HOW[factor.variable]}.`).join(" ");
    return {
      text: [
        `Done. Trial set ${trial.id} “${trial.name}”: ${describeMatrix(factors)}, ${ids.length} versions. Nothing on screen changed.`,
        ...trial.cells.map((cell) => `${cell.versionId} “${cell.name}”: ${cell.spec}`),
        `Give each version to its own helper, at the same time if you can. Each changes only what its line says, and passes its versionId on every call. ${how}`,
        "Then look at each opening (read_frames at 0.5 and 1.5 with its versionId). They are side by side in Trial reels.",
      ].join("\n"),
    };
  }

  const found = trialOrFail(input);
  if (tool !== "suggest_next_test" && !isTrial(found)) return found;
  const trial = isTrial(found) ? found : undefined;

  if (tool === "export_trial_set" && trial) {
    const names = trial.cells.map((cell) => trialFileName(trial.name, cell));
    const csv = trialSetCsv({ name: trial.name, factors: trial.factors, cells: trial.cells.map((cell, i) => ({ ...cell, file: names[i] })) });
    let files;
    try {
      files = await exportVersionsAsVideo(trial.cells.map((cell) => cell.versionId), { names, notes: { name: "trial-set.csv", text: csv, type: "text/csv" } });
    } catch (error) {
      return fail(`Not done. ${error instanceof Error ? error.message : "The export failed."} No file was saved.`);
    }
    useTrialStore.getState().setFiles(trial.id, Object.fromEntries(trial.cells.map((cell, i) => [cell.index, names[i]])));
    return {
      text: `Done. Saved ${files.map((file) => file.name).join(", ")} as downloads. trial-set.csv lists each file and what differs. Nothing was posted. After posting by hand, the person types or pastes each one's views, average watch time, shares and saves in Trial reels, or tells you and you call record_trial_results.`,
    };
  }

  if (tool === "record_trial_results" && trial) {
    const index = cellIndex(trial, input);
    if (index === undefined) return fail(`Not done. Say which version: pass versionId or index (1 to ${trial.cells.length}).`);
    const pasted = str(input.pasted) ? parseInsights(str(input.pasted)!) : {};
    const pick = (key: keyof TrialResult) => (typeof input[key] === "number" ? (input[key] as number) : pasted[key]);
    const result = { views: pick("views"), avgWatchSeconds: pick("avgWatchSeconds"), shares: pick("shares"), saves: pick("saves") } as TrialResult;
    const saved = useTrialStore.getState().setResult(trial.id, index, result);
    if ("error" in saved) return fail(`Not done. ${saved.error}`);
    return { text: `Done. Saved the results for version ${index}.\n${describeTrial(saved.set)}` };
  }

  if (tool === "read_trial_results" && trial) return { text: describeTrial(trial) };

  if (tool === "save_trial_winners" && trial) {
    const verdicts = verdictsOf(trial);
    const sure = verdicts.filter((verdict) => verdict.conclusive);
    if (!sure.length) {
      return fail(`Not done. No result is clear enough to keep. ${verdicts.map((verdict) => verdict.warning ?? verdict.sentence).join(" ")}`);
    }
    if (trial.savedAt) return fail("Not done. This set's winners are already in the style.");
    const style = activeStyle() ?? useStyleStore.getState().create("My style");
    const saved = useStyleStore.getState().addVerdicts(style.id, sure);
    if ("error" in saved) return fail(`Not done. ${saved.error}`);
    useTrialStore.getState().markSaved(trial.id);
    return { text: `Done. In “${saved.style.name}” now: ${(saved.style.preferences ?? []).map(describePreference).join(" ")}` };
  }

  if (tool === "suggest_next_test") {
    // What the person learned carries across projects, like their style.
    const sets = useTrialStore.getState().sets;
    const past = sets.map((item) => ({ factors: item.factors, verdicts: verdictsOf(item).filter((verdict) => verdict.winner) }));
    const style = activeStyle();
    const cards = useInspirationStore.getState().items.flatMap((item) => (item.card ? [item.card] : []));
    return { text: describeNext(suggestFromBoard(cards, style?.values ?? null, past, style?.preferences ?? [])) };
  }

  return fail(`Not done. There is no tool named ${tool}.`);
}
