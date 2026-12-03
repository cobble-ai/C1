# Findings

## Prompt 4c

The scored loop, run on `main` with every port picked free (never 47321). The runner is `eval/loop.mjs`: the prompt 4 driver with the shoot, ports and scoring made explicit. Same seven prompts, same `--allowedTools` (Cobble tools only), same playbook appended. The agent's working folder is the run's own log folder, so a refused Bash call cannot touch the repo. Shoot media is built by `eval/make-shoots.mjs` one piece at a time, so the scorer knows where every attempt and pause sits. It never uses the editor's own take list. Retakes and kettle use the words, voices and pauses of their existing scripts. Desk and walk had answer keys but no media script, so their media was written to match the keys. The keys, `score.ts` and `follow-ups.ts` were not changed. `eval/snap.ts` turns the editor state after each prompt into the shapes those two files check.

Choices the earlier prompts left open:

- **Targets.** None are written in the repo. The target used here: every score part 1 and every follow-up passing.
- **Versions prompt.** "Make three versions with different hooks" when the key's `versionChange` is opening. For the walk key it is pace, so the prompt is "Make three versions at different paces", checked by a pace check added before any scored round.
- **Counting number.** The number each shoot says: nine (retakes), two (desk), twenty (walk), four (kettle).
- **Real footage.** `eval/real/` does not exist. NOT TESTED.

### Round 1

All four shoots, before any fix. 28 headless agent runs.

| Shoot | Takes | Order | Pauses | Captions | Versions | Total | Follow-ups failed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| retakes | 1 | 1 | 1 | 0.85 | 0 | 0.77 | three hooks (2 versions) |
| scripted-desk | 1 | 1 | 1 | 0.80 | 0 | 0.76 | three hooks (2 versions) |
| unscripted-walk | 1 | 1 | 1 | 0.92 | 0 → 1 | 0.78 → 0.98 | three paces → none |
| kettle (holdout) | 0.67 | 1 | 1 | 1 | 0.5 | 0.83 | three hooks (main has no opening), tighter pauses (order changed), undo |

**Scorer bug.** My pace classifier compared B-roll start times, so it called every pace change "mixed". The walk agent made three real pace versions: the same takes, B-roll and captions, retimed. Fixed in `eval/snap.ts`. The numbers after the arrow are the same saved states, scored again with `eval/rescore.mjs`. No agent ran again for that.

**Interrupted run, discarded.** The first holdout run was going when I edited app source for round 2, and its dev server could hot-reload the change mid-prompt. I stopped it after two prompts and moved it to `eval/runs/r1/kettle.discarded/`, unread. Kettle was then run again from the start on the committed code. The table shows that second run. From then on, no source is edited while a run is live.

**What failed, from the tuning logs only:**

- **Versions (tool).** `edit_opening` sets a label in the versions bar and nothing else: not the picture, not the export. Both opening-shoot agents saw that a real hook meant moving clips. When they moved one, the captions stayed where they were, and no tool deletes or moves a caption. Both made one extra version and said so, instead of faking three.
- **Counting number (false pass).** The check passed in all four shoots. It reads the overlay store, and nothing in the preview or export draws that store. Every tuning agent reported that its number did not show in the frames it pulled. The check is not changed. This pass is not a working feature.
- **Captions (tool).** A caption stops at a sentence end, so a sentence of 4 or 7 words leaves a one-word caption. The keys ask for 2 to 3 words.
- **Holdout takes (playbook).** The kettle keeper is the first attempt; the agent kept the second. The playbook says "the last full attempt is usually the keeper". Recorded, not tuned on.

Transcription took 350 to 870s per shoot. The speech model is cached per origin, and each run's editor port is new, so the model is fetched again every run.

### Round 2

**Fix, cause class tool.** `edit_opening` now shows the opening line as a title over the first 3s of that version. Each version keeps its own titles, so a switch swaps them. The clips do not move. Files: `apps/web/src/agent-bridge/session.ts`, `version-timeline.ts`, and the tool description in `packages/agent-bridge/src/tools.ts`. A new browser test in `e2e/agent-bridge-tools.spec.ts` checks the title is in its own version only after two switches, and the clip is unchanged. That spec passed: 3 of 3. Full suite: every package passed except `apps/desktop`, which failed 41 ffmpeg integration tests because this machine's ffmpeg 9.1 rejects `-vsync`. That app does not load the bridge. Web: 573 files, 3,626 passed, 7 skipped. Type check: one existing error in `version-timeline.ts` (line 26), there before this change too.

Tuning shoots only. 21 headless agent runs.

| Shoot | Takes | Order | Pauses | Captions | Versions | Total | Follow-ups failed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| retakes | 1 | 1 | 1 | 0.85 | 1 | 0.97 | three hooks (main has no opening), counting number |
| scripted-desk | 1 | 1 | 1 | 0.80 | 1 | 0.96 | three hooks (main has no opening), tighter pauses |
| unscripted-walk | 1 | 1 | 1 | 0.92 | 0.5 | 0.88 | three paces (one version mixed), tighter pauses |

Mean of the tuning totals: 0.84 in round 1 (rescored), 0.94 in round 2. The opening fix is what moved: both hook agents made three versions with a title each, and looked at the frames. The title shows in the picture: a pulled frame at 1.5s reads "9 hours on one charge." over the cut.

What still fails:

- **Three hooks (check as written).** Both agents kept Main and added three hooked versions. The check reads every version, and Main has no opening, so it fails. Not changed. Whether Main counts is a question for the person who wrote the check.
- **Counting number (tool).** The built-in counting example always counts to 23 and says "users". The retakes and desk agents both refused to use it for "nine" and "two". There is no tool to remove a placed overlay, and nothing draws overlays. On desk the check passed anyway, because it looks for the digit 2 in the code, and "23" has one. A false pass.
- **Captions (tool).** Unchanged: a one-word caption at a sentence end.
- **Captions do not follow a retime (tool).** On walk, the relaxed version's captions run about 1s ahead of the speech from the second line on. The agent said so.
- **Tighter pauses.** On walk the agent asked which version to tighten, and nobody answers a headless run (model). On desk it tightened every version by 0.38s, but the scorer counted only 0.03s less silence. The scorer knows only the pauses I put between pieces, not the voice's own silence at the start and end of each piece (scorer).

### Round 3

**Fix, cause class tool.** Captions are split evenly within a sentence, so 4 words at three a caption are 2 + 2, not 3 + 1, and 10 words are 3 + 3 + 2 + 2. A one-word caption is left only when the sentence is one word. Files: `apps/web/src/agent-bridge/caption-cues.ts` and `chunkCues` in `session.ts`. The existing unit test expected "The camera has" + "road", the stray-word split this fixes, so its expectation changed. A new test covers the even split. Full suite: the same 41 ffmpeg failures in `apps/desktop`, everything else passed. Web: 3,627 passed. Same single existing type error.

Tuning shoots only. 21 headless agent runs.

| Shoot | Takes | Order | Pauses | Captions | Versions | Total | Follow-ups failed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| retakes | 1 | 1 | 1 | 1 | 1 | 1 | three hooks (main has no opening) |
| scripted-desk | 1 | 1 | 1 | 1 | 1 | 1 | three hooks (main has no opening), tighter pauses, undo |
| unscripted-walk | 1 | 1 | 1 | 1 | 0 | 0.8 | three paces |

Mean of the tuning totals: 0.93, against 0.94 in round 2. Captions went to 1 on all three shoots. Walk's versions score went from 0.5 to 0, which cancels that out. So by the stop rule, this is one round with no improvement.

- **Walk versions (tool).** For the relaxed version the agent moved the audio later, and the captions stayed where they were, 0.65s behind. It said so and called the result two paces, not three. The tight version again left a 0.27s B-roll scrap. This is the third time captions failed to follow a clip move: retakes in round 1, walk in rounds 2 and 3.
- **Desk tighter pauses (scorer).** The agent took 0.38s out of every version. Measured silence did not change, because that silence sits inside the voice pieces. Same as round 2.
- **Desk undo (check as written).** The captions request changed nothing, so the agent undid the pause trim, the last real change. The check expects the state from before the captions request.
- **Counting number.** The check passed on all three. On retakes the agent wrote its own counter to 9 "hours", but it still is not in any frame it pulled: nothing draws overlays.

### Round 4

**Fix, cause class tool.** After any clip edit (move, trim, split, delete, speed), each caption word goes back over the audio it came from, in the same undo step. A word whose audio was cut is dropped. Only clips whose media has a transcript count, so B-roll over the same moment does not pull captions with it. Files: `followSpeech` in `apps/web/src/agent-bridge/caption-cues.ts`, and `runGrouped` / `editChecked` in `session.ts`. `edit_keep` and `edit_cut` go through `applyPlan`, which was not changed. Unit tests cover a moved clip, a trimmed one, and words over no speech clip. Both bridge browser specs passed (4 of 4), so one request is still one undo. Full suite: the same 41 ffmpeg failures in `apps/desktop`, everything else passed. Web: 3,628 passed.

Tuning shoots only. 21 headless agent runs.

| Shoot | Takes | Order | Pauses | Captions | Versions | Total | Follow-ups failed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| retakes | 1 | 1 | 1 | 1 | 1 | 1 | three hooks (main has no opening) |
| scripted-desk | 1 | 1 | 1 | 1 | 1 | 1 | three hooks (main has no opening), tighter pauses |
| unscripted-walk | 1 | 1 | 1 | 1 | 0.5 | 0.9 | three paces, tighter pauses, undo |

Mean of the tuning totals: 0.97 (round 3: 0.93). On walk, the relaxed version now counts as a pace change. Its captions moved with the voice, coffee line at 6.88s against 5.88s in Main, and the agent checked frames. The tight version is still "mixed": it leaves a 0.2s B-roll scrap at 2.46s, a real flash on screen. The tighter-pauses misses are the scorer's blind spot from rounds 2 and 3. On walk the agent took the gaps from about 0.1s to 0.05s, and measured silence fell 0.04s, under the check's 0.05s.

### Final round

The holdout again, on the code after round 4. 7 headless agent runs. Its logs were not read at any point: only `score.json` numbers.

| Shoot | Takes | Order | Pauses | Captions | Versions | Total | Follow-ups failed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| kettle, round 1 | 0.67 | 1 | 1 | 1 | 0.5 | 0.83 | three hooks, tighter pauses, undo |
| kettle, final | 0.67 | 1 | 1 | 1 | 1 | 0.93 | three hooks (main has no opening), undo |

### Prompt 4c summary

**Why it stopped.** Round 4 was the last round allowed. Not every score reached its target. The cut parts are at 1 on every tuning shoot, except one versions score of 0.5. The holdout's take choice is still wrong, and the follow-ups still fail in the ways named above.

| Round | retakes | scripted-desk | unscripted-walk | Tuning mean | kettle (holdout) |
| --- | --- | --- | --- | --- | --- |
| 1 (no fix) | 0.77 | 0.76 | 0.98 (0.78 as first scored) | 0.84 | 0.83 |
| 2 (opening shows, tool) | 0.97 | 0.96 | 0.88 | 0.94 | not run |
| 3 (even captions, tool) | 1 | 1 | 0.80 | 0.93 | not run |
| 4 (captions follow audio, tool) | 1 | 1 | 0.90 | 0.97 | not run |
| Final | not run | not run | not run | not run | 0.93 |

**Overfitting.** Tuning rose by 0.13 and the holdout by 0.10. The holdout gain is all in versions (0.5 to 1): the opening fix carried over to a shoot it was never tuned on. Its one miss is a take choice that none of the tuning shoots exercise. The kettle keeper is the first attempt, and the second is complete but begins with "Um". The agent kept the second in both runs. Nothing was tuned on that, so I see no sign of overfitting. One holdout shoot run twice is too little to rule it out.

**What limits quality now.** The tools, then the scorer. The model picked the right take on all 12 tuning runs, kept the order every time, and reported every tool gap honestly. It never faked a hook, and it said when its counter did not show. The holdout take miss is the playbook: "the last full attempt is usually the keeper" says nothing about a filler word inside a full take. Transcription was not the limit: every take list held the lines the agent needed. It is slow, though, from 350 to 920s per shoot, because the speech model is fetched again for each new editor origin.

**Run-to-run variation is large.** Walk went 0.98, 0.88, 0.80, 0.90 with two different fixes in between, and the versions part moved most. Each round is one run per shoot, so a change of 0.1 on one shoot is within noise.

**Wanted tools, from the agents' own reports:**

1. Overlays the picture actually draws, and a way to remove one. Of the 12 tuning counting-number runs, 8 said the number was not in the preview or could not be confirmed. The other 4 left a wrong built-in counter they could not delete.
2. A counting overlay that takes its number and its label. The built-in example always counts to 23 "users", and agents refused to place it for "nine" or "two".
3. A way to look at an exported file. Agents said they could not open the MP4 they exported, so an export is reported unseen.

**NOT TESTED.**

- Real footage: `eval/real/` does not exist.
- Exported files: only their names are checked. Nothing opened an MP4.
- Overlays in the picture or the export: nothing draws them, so every counting-number pass is a check on stored code only.
- The `applyPlan` path (`edit_keep`, `edit_cut`) does not move captions. The agents' pause cuts ran through it, and the scorer only counted silence; it never checked captions against those cuts.
- Silence inside each voice piece is invisible to the scorer, so "tighter pauses" fails when an agent trims a breath.
- `apps/desktop`: 41 export integration tests fail on this machine's ffmpeg 9.1 (`-vsync`), so those tests do not run here.
- Whether Main counts as one of the "three versions": the check counts it and fails. Left unchanged.

**Effort.** 100 headless agent runs finished: 28 in round 1, 21 in each of rounds 2 to 4, and 7 in the final round. A further 3 started in the discarded holdout run, only 2 of which finished. Elapsed time from the first run to the final score: about 1 hour 57 minutes, with up to four shoots at once. The runs alone add up to 12,395s (3.4 hours), of which transcription was about 76%.

## Prompt 4b

The tool bugs were reproduced in a browser through the bridge, on a port the test chose. `e2e/agent-bridge-tools.spec.ts` failed first: after a trim, switching back to v1 left the clip at 3 seconds, and one undo left one of the two edits in place. After the fix, that file passed (8.8s and 7.4s). The full web suite then passed: 573 files, 3,626 tests, 7 skipped. The original MCP end-to-end test passed on its own free port (14.7s).

| Bug | Cause | Result |
| --- | --- | --- |
| Switching version did not change the timeline | `switchVersion` only changed which id was current. The project timeline was a different object, and prompt 3's tests asserted the stored cut, never the timeline or the export. | PASS. A switch now puts that version's clips back on the timeline and swaps in that version's own undo stack. The browser test reads the timeline after the switch. |
| Overlay `const` error, and the code could see the page | The browser path compiled the overlay with `return (const …)`, which is a syntax error. Node tests never took that path. The path that did run was `new Function` on the page, so the code could see `document` and `fetch`. | PASS. The browser test places a function that uses `const` and reads `typeof document` and `typeof fetch`. The frame is `undefined:undefined`. The code now runs in a worker. Those names are local undefined bindings, and the project is not sent in. |
| A non-reorder edit could change line order | Nothing checked the order after an edit. "Tighten the pauses" was free to move clips, and the reply still said Done. | PASS in the unit test for the check. Every edit except an explicit reorder now compares clip ids and rolls the edit back if the order changed. A browser run of that rollback was not added. |
| One request took more than one undo | Each tool opened and closed its own history group. Two tools in one turn were two undo steps. | PASS. Tools that arrive within the same turn share one group. The browser test changes volume and speed, waits, undoes once, and the speed is back to 1. |
| Captions | The builder can now place words that sit inside clips, and it stops at a sentence end instead of borrowing the next sentence. | PASS in the unit test. Not run again through the bridge on a real transcript in this prompt. |

The scored loop was not started again. Round 1 of prompt 4b would be all three tuning shoots plus the holdout, and that round was not opened, so it is not half-finished.

## State on arrival (prompt 4)

The editor did not build, and a blank page plus a companion that dropped its port were already in the working tree. Those are fixed and committed as `8d3c0e69`. After that, the production build succeeds (Vite, 17s) and the headless MCP test passes (10.3s, one scripted client, every tool).

What was wrong, before the fix:

- `serveStdio` returns as soon as it is listening. The companion then closed the editor port, so the status bar flipped between Connecting and Companion not running, and tool calls answered "The editor is not paired."
- The overlay sandbox imported Node's `vm` at the top of a module the browser loads, so `http://localhost:5173` was a white screen.
- The version store called itself while it was being created, so its type collapsed and `tsc` failed. The phone bar imported `@openreel/phone-link/wire`, which the test runner and `tsc` could not see, and it constructed `RTCPeerConnection` in unit tests that have none. Handoff words were missing the `estimated` flag.

Tests, this machine, this run: `pnpm test` passed in every package except web. Web was 3,620 passed and 7 skipped, with 2 suites that failed to load on the phone-link import. After the alias and the WebRTC guard, those two files were run again: 3 tests passed. The whole web suite was not repeated. Core was 597 files passed, 1 skipped. The agent bridge was 21 tests passed.

One first cut of the retakes shoot was run through the bridge with Claude Code headless (`claude -p`, this machine's signed-in plan, only the Cobble tools plus the playbook). The editor transcribed the 38-second clip in 239.5s (the speech model was not already in that browser profile), paired, and Claude exited 0 after 20 tool calls and about 30s of model time. `edit_keep` was **Done**: the three full attempts stayed and 28.2s was removed, leaving 9.38s. `edit_captions` was **Not done**: there were no caption words to style. B-roll was added and then undone. This run is not a scored round. The log is in `eval/runs/arrival/` and is not committed.

## Closed-loop runs

Round 1 ran one tuning shoot, `retakes`, through Claude Code headless. The other two tuning shoots and the holdout were not run: they have answer keys, and the holdout media script exists, but only the retakes clip was on the timeline. One agent run, about 4.6 minutes of wall time after the speech model was cached (transcription 20.5s, then seven prompts). Logs are in `eval/runs/1/retakes/` and are not committed.

| Part | Score | What happened |
| --- | --- | --- |
| Takes | 1 | The three kept ranges are the last full attempt of each line. |
| Order | 1 | Screen, then battery, then mic. |
| Pauses | 1 | 37s of raw audio became 9.23s. The false starts are gone. |
| Captions | 0 | `edit_captions` had nothing to style. |
| Three hooks | fail | Four versions got different opening labels. Switching version did not change the timeline, and later edits reordered the one shared cut. |
| Counting number | fail | The overlay tool answered `Unexpected token 'const'` in the browser. The agent then used Bash, Read, and Edit. |
| Tighter pauses | fail | The timeline got 0.45s shorter and the line order changed. |
| Undo | fail | One undo was not the whole reply. The agent kept editing. |
| Export | pass | Four named files, v1 through v4, plus the text diff. Nothing was posted. |

Cause class for this round: **tool**. Two tools reported success or a syntax error for work the page did not do. `edit_captions` could not create captions from words already inside the clips. The overlay renderer used `return (const …)` in the browser, which is a syntax error; the Node tests never took that path. Both are fixed, and the follow-up checks were not changed. Versions still share one timeline. That is the next tool failure, not fixed in this round.

Wanted tools, from the log: a caption tool that places words (the agent asked, and the tool refused), an overlay that renders in the page (it tried, then opened the repo with Bash), and a version switch that actually changes the picture.

Holdout against tuning: not comparable yet. The holdout was written before this round and was not scored. No claim about overfitting.

The ceiling after this one shoot is the tools. The model kept the right takes when the tool could express that. It could not finish captions, a number on screen, or a real second version.

## State on arrival

Prompt 1 and prompt 2 are on main. The agent bridge unit tests passed again (20). The editor builds. A model-made first cut is still **NOT TESTED**: it needs the editor open, the speech model, and a signed-in agent. `scripts/first-cut.mjs` is the command. The agent still cannot start transcription or choose a take; those stay the person's job in the Takes panel.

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

## Phone to the computer

A QR code in the editor opens a page served by this computer. The phone picks files and sends the original bytes over WebRTC. The only thing on the computer's small local server is the connection setup, not the video. Two browser contexts on this machine moved 2 MB in 0.98 s, **2.0 MB/s**. At that rate a 2 GB shoot takes about 17 minutes. That number is not Wi-Fi: both browsers were on one computer. A quiet home 5 GHz link is often near 100 Mbit/s, which would be about 3 minutes, but this build did not reach that.

It breaks in ordinary use. iOS will not keep a background tab alive when the screen locks, so a long send dies. A video that lives only in iCloud is not a file until the phone downloads it. A phone and a computer on different Wi-Fi networks, or a guest network that blocks device-to-device traffic, never meet. Mobile Safari limits how much of a multi-gigabyte file a page can hold. The page is plain HTTP, which phones increasingly warn about. Resume covers a dropped chunk inside one visit, not a locked screen. AirDrop is the better way to move a shoot today. The link is good enough for one or two clips, not a card.

The hand-off file is the part worth keeping. `packages/core/src/handoff/cobble-handoff.schema.json` is a small JSON file a phone editor could write: media by name and checksum, the transcript with a time per word, the take list with the chosen attempt and the order, and the caption style. Cobble Desktop can read it. A choice in that file is manual, so the agent cannot undo it. The bytes stay outside the file. Tests cover a matching file and a checksum that does not match.

## What other editors give an agent

Read from their sites and repos in December 2026, not from memory.

- **Compound** ([compound.mov](https://compound.mov/)) runs on a Mac and works with Claude Code, Codex, or Cursor. The model is the person's own plan. Compound Pro is $20 a month for export, posting, and storage. It picks among many takes, remembers what you liked, and has an iPhone app that sends clips to the Mac. That phone app is the thing it does better.
- **ChatCut** ([desktop workflows](https://chatcut.io/docs/desktop-agent-workflows)) installs a local `chatcut_desktop` MCP server. Tools include `trigger_transcript`, `find_transcript`, `preview_timeline`, and `edit_item`. The person's agent pays for the model. ChatCut's own note says hosted AI can still need credits. It starts transcription itself, which we do not.
- **invideo** ([agents.md](https://invideo.io/agents.md)) is a remote MCP server at `https://mcp.invideo.io/mcp`. You sign in with OAuth. `edit_timeline` applies a batch or nothing, and `generate` spends invideo credits. The manual editor is free. The live cursor on a shared timeline is the thing it does better.
- **Palmier Pro** ([agent docs](https://www.palmier.io/docs/agent-and-mcp)) serves `http://127.0.0.1:19789/mcp` while the app is open. Claude Code, Codex, and Cursor use your subscription. The built-in Palmier agent uses Palmier credits. Tools include `remove_words`, `remove_silence`, and `search_media` by picture or speech. That search is the thing it does better.
- **OpenChatCut** ([MCP post](https://openchatcut.com/blog/mcp-with-openchatcut)) is local, AGPL, at `http://localhost:5199/api/external-mcp/mcp`. The person's agent pays. Edits sit in a draft until you approve them. That approval is the thing it does better. We do not copy its code.
- **Descript** ([MCP overview](https://help.descript.com/developers/mcp/overview)) is remote, `https://api.descript.com/v2/mcp`, OAuth, no API token. Underlord edits from a sentence. Imports and those edits spend Descript media minutes and AI credits, on top of the assistant's plan. Editing by the transcript is the thing it does better.
- **Ponder** ([MCP article](https://ponder.ai/blog/video-editing-mcp), 30 Nov 2026) is a desktop app. It connects Claude Desktop, ChatGPT, or Codex and then its own agent watches every clip. You can run that agent on a Claude, ChatGPT, or Gemini plan you already pay for. Free to try, then a paid plan. Watching the footage for the outside assistant is the thing it does better.

Copy three things: let the agent start transcription (ChatCut), cut fillers and silence as their own tools (Palmier), and put an agent edit in a draft the person accepts before it sticks (OpenChatCut). None of them hand a phone editor's chosen takes, word times, and caption style to a local desktop project with no account.

## Scores

The scorer in `eval/score.ts` marks right take, order, pauses cut, captions in range, and whether versions differ in only the asked way. On the sample answer it scores 1. A swapped order scores 0 for order. **NOT TESTED** on a live agent: that still needs the editor, the speech model, and a signed-in agent. `eval/run-first-cut.mjs` is ready. The three answer keys are `eval/shoots/retakes.json` (the prompt 1 shoot), `scripted-desk.json` (a script, three B-roll scenes), and `unscripted-walk.json` (no script, one line said only once).

## Recommendation

Keep going, on a narrow cut. Wire "choose this take" and "transcribe this clip" into the bridge, then run one real first cut with the skill and score it. Do not widen into colour, effects, or a hosted model. Stop only if that first scored cut cannot pick the keeper and keep the order.
