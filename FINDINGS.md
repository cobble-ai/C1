# Findings

## What works

A founder can open Cobble Desktop in the browser, drop a clip on the timeline, and let their own already-signed-in agent edit it. The companion speaks MCP on stdio and on `http://127.0.0.1:47321/mcp`. The editor tab pairs over a localhost WebSocket with a token shown in the status bar. A wrong token is refused. A second editor is refused while one is paired. A second MCP client with the same token is accepted. Edits go through the editor's own action history, one request per undo step, and the reply is Done, Not done, or Can't tell only after the new state is read.

**PASS**, measured here:

| Check | Result |
| --- | --- |
| Core unit tests | 7,125 passed, 33 skipped |
| Web unit tests, before takes | 3,587 passed, 7 skipped |
| Takes, grouping, and transcript tests after the merge | 41 + 29 passed |
| Agent bridge unit tests | 20 passed |
| Headless Chrome: import, timeline markers, MP4 export | 15.6 s, file had video, audio, and the right chapters |
| Headless Chrome: scripted MCP client, every tool, undo, wrong token, second editor, tab closed mid-call | 8.6 s |
| Transcription of a five-minute clip to takes on screen | 156.6 s, 1.9× real time, Apple M5, WebGPU, model already cached. 15 lines, 75 takes |

The production web build succeeds. The GPL FFmpeg wasm and the AGPL background-removal library are not installed.

## Where an agent would edit badly

A real model was **NOT TESTED** on a first cut. `scripts/first-cut.mjs` is the command that would run it. From the tools and the playbook, the likely misses are:

- The tools can trim, cut, and caption, but they cannot yet choose a speech take. The Takes panel can, by hand, and that choice is locked. An agent that only has the bridge will cut the timeline instead of picking the keeper, which is the Cobble edit.
- `read_takes` is empty until someone presses Transcribe. The playbook does not start that job.
- Captions are styled from words already on the timeline. A fresh import has none, so the caption step has nothing to restyle until a transcript is placed.
- B-roll is `edit_add_clip` of media already imported. The agent cannot import the file itself, so the street clip never arrives unless the person dropped it in.
- Frame look is one preview canvas. If the playhead does not settle, the picture is Can't tell and the playbook says to leave the line empty. That is the safe failure, and it will happen on a slow machine.

Those are tool gaps, not playbook wording. The playbook already says empty is better than wrong, and not to drop a line said only once.

## What is still missing by hand

Import, bins, recording, colour, effects, transitions, keyframes, masks, the mixer, markers, multicam, and the export encode itself are still the person's job. The bridge opens the export dialog and does not write the file. Take choices do not travel in an exported project. Speech splitting is by loudness, so noise can glue two attempts together. Only the macOS `say` voice was transcribed. Other languages, noisy rooms, machines without WebGPU, and the desktop app are **NOT TESTED**.

## Three risks

1. The useful edit depends on Claude Code, Codex, or Cursor keeping a local MCP server in their subscription. If a vendor charges per tool call, or stops local MCP, Cobble pays nothing only while that door stays open.
2. The first transcription downloads about 1.6 GB from Hugging Face. After that the model is cached and no audio leaves the machine. A blocked download means no takes.
3. The editor underneath is a large upstream project. The browser path no longer bundles GPL FFmpeg, but the desktop pack scripts still know how to fetch it. Shipping a desktop build without a licence review would put GPL back in the product.

## Recommendation

Keep going, on a narrow cut. Wire "choose this take" and "transcribe this clip" into the bridge, then run one real first cut with the skill and score it. Do not widen into colour, effects, or a hosted model. Stop only if that first scored cut cannot pick the keeper and keep the order.
