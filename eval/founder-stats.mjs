#!/usr/bin/env node
/**
 * Prompt 21: the founder run's numbers, from eval/founder-drive.mjs's steps.jsonl.
 *
 *   node eval/founder-stats.mjs <out>/steps.jsonl
 *
 * Waiting is measured: the agent working (idle steps), transcribing, making the cut and exporting (from the click to
 * the next screen or the file). Person-time is a fixed model, because the driver is not a person (it clicks in
 * milliseconds): 3 s per click, 8 s to read a set of choices and pick one (an angle, a format, a tiny question, a
 * clip), 1 s per 4 characters typed (about 48 words a minute), 6 s to read each agent reply, 10 s to read each new
 * screen (Ready to edit, the match, the editor, the check, the export dialog, the end screen).
 */
import { readFileSync } from "node:fs";

const steps = readFileSync(process.argv[2], "utf8").trim().split("\n").map((line) => JSON.parse(line));
const PICKS = new Set(["angle", "format", "script-q", "match-fix"]);
const SCREENS = new Set(["ready", "continue", "open-cut", "check", "export", "make-cut"]);
const byVideo = new Map();
let current = null;
for (const step of steps) {
  if (step.v) current = step.v;
  if (step.op === "download" && current) step.v = current;
  if (!step.v) continue;
  if (!byVideo.has(step.v)) byVideo.set(step.v, []);
  byVideo.get(step.v).push(step);
}

for (const [video, list] of byVideo) {
  const ok = list.filter((step) => step.result?.ok !== false);
  const clicks = ok.filter((step) => step.op === "click" || step.op === "files" || (step.op === "eval" && step.scroll)).length;
  const chats = ok.filter((step) => step.chat).length;
  const typed = ok.filter((step) => step.op === "fill").reduce((n, step) => n + step.value.length, 0);
  const picks = ok.filter((step) => step.op === "click" && PICKS.has(step.s)).length;
  const replies = ok.filter((step) => step.op === "idle").length;
  const screens = new Set(ok.filter((step) => SCREENS.has(step.s)).map((step) => step.s)).size;
  const idle = ok.filter((step) => step.op === "idle").reduce((n, step) => n + step.took, 0);
  const waitsOther = ok.filter((step) => step.op === "wait").reduce((n, step) => n + step.took, 0);
  const exportClick = ok.find((step) => step.op === "click" && step.s === "export" && /Export Video/.test(step.name ?? ""));
  // The export's file: the first download after the click (the hosted run also downloads cobble-bridge.mjs first).
  const download = exportClick ? list.find((step) => step.op === "download" && step.at >= exportClick.at) : undefined;
  const exportWait = exportClick && download ? download.at - exportClick.at : 0;
  const person = clicks * 3 + picks * 8 + typed / 4 + replies * 6 + screens * 10;
  const waiting = (idle + waitsOther + exportWait) / 1000;
  const fmt = (s) => `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
  console.log(JSON.stringify({ video, clicks, chats, typedChars: typed, picks, agentReplies: replies, person: fmt(person), personS: Math.round(person), waiting: fmt(waiting), waitingS: Math.round(waiting), agentS: Math.round(idle / 1000), exportS: Math.round(exportWait / 1000) }));
}
