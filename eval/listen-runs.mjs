#!/usr/bin/env node
/** Listens to every exported main cut of an eval round, at its real cut points (from states.json). */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { listen, decode, againstSource } from "./listen.mjs";
const shoots = new URL("./runs/p8/shoots/", import.meta.url).pathname;

const round = process.argv[2] ?? "p6";
const base = new URL(`./runs/${round}/`, import.meta.url).pathname;
const out = {};
for (const shoot of readdirSync(base)) {
  const dir = join(base, shoot);
  const states = join(dir, "states.json");
  const exported = join(dir, "exported");
  if (!existsSync(states) || !existsSync(exported)) continue;
  const all = JSON.parse(readFileSync(states, "utf8"));
  const last = Object.values(all).at(-1);
  // Cuts: where one speech clip meets the next on the same track, plus the program's start.
  const speech = last.clips.filter((clip) => clip.trackType === "audio" || /talking-head/.test(clip.media)).sort((a, b) => a.start - b.start);
  const cuts = [...new Set(speech.slice(1).map((clip) => +clip.start.toFixed(3)))];
  for (const name of readdirSync(exported).filter((n) => n.endsWith("-main.mp4"))) {
    const r = listen(join(exported, name), { cuts });
    const sourceFile = join(shoots, shoot, "talking-head.wav");
    r.clips = existsSync(sourceFile) ? againstSource(decode(join(exported, name)), decode(sourceFile), speech) : [];
    r.offSync = r.clips.filter((c) => Math.abs(c.lagMs) > 20);
    r.wrong = r.clips.filter((c) => c.corr < 0.8);
    r.doubledClips = r.clips.filter((c) => c.gain > 1.6);
    r.ok = !r.clicks.length && !r.offSync.length && !r.wrong.length && !r.doubledClips.length && r.sync.ok;
    out[`${shoot}/${name}`] = { cuts, ...r };
    console.log(`${r.ok ? "OK  " : "FAIL"} ${shoot}/${name}  cuts ${cuts.length}  clicks at cuts ${r.clicks.length}  gaps at cuts ${r.gaps.length}  echo ${r.echo.value}@${r.echo.lag}ms  sync ${r.sync.ok ? "ok" : JSON.stringify(r.sync)}`);
    for (const c of r.clips) console.log(`      clip at ${c.start}s: lag ${c.lagMs} ms, corr ${c.corr}, gain ${c.gain}`);
    for (const c of r.clicks) console.log(`      click ${c.at}s step ${c.step} (typical ${c.typical})`);
    for (const g of r.gaps) console.log(`      gap ${g.start}-${g.end}s`);
  }
}
if (process.argv.includes("--json")) console.log(JSON.stringify(out, null, 2));
