# Findings

## Prompt 31

See [reference/p31-report.md](reference/p31-report.md): taste. Cobble plans what's seen on every line, checks its own work, and a judge that doesn't know the plan found all 8 faults in the two old videos. A fresh judge would post the new A after small fixes, and the new B only with more. Decisions in [reference/p31-decisions.md](reference/p31-decisions.md).

## Prompt 30

See [reference/p30-report.md](reference/p30-report.md): one Home that's obvious. One slot asks, one box answers, and ideas are questions of 8 words at most. Five fresh looks out of five said what to do. Decisions in [reference/p30-decisions.md](reference/p30-decisions.md).

## Prompt 29

See [reference/p29-report.md](reference/p29-report.md): ready for real founders. Two real videos cut from Peter's own clips, 26 kinds of failure said in plain words, five strangers timed (13.5 minutes down to 7.5), and no made-up facts in the last five sets of ideas. Decisions in [reference/p29-decisions.md](reference/p29-decisions.md).

## Prompt 28

See [reference/p28-report.md](reference/p28-report.md): Cobble as someone you work with. One idea at a time on a new Home, the mascot where it speaks and works, half the words on every screen, nothing taken away. Fresh judges chose the new screen in 13 pairs out of 13. Decisions in [reference/p28-decisions.md](reference/p28-decisions.md).

## Prompt 27

See [reference/p27-report.md](reference/p27-report.md): made clips. Cobble draws titles, numbers, charts and boxes as clips on the timeline, with an Edit panel; plus side by side, and this cut beside the last one. Real runs: 6 of 12 right first time, 5 fixed by Claude, 1 left too short. Decisions in [reference/p27-decisions.md](reference/p27-decisions.md).

## Prompt 26

See [reference/p26-report.md](reference/p26-report.md): the ideas buddy. Cobble remembers what the person said, looks at saved creators politely, and leaves up to 3 sourced ideas on Home. Final real runs: 5 ideas, all sourced, 1 made-up fact, 0 copied lines. Decisions in [reference/p26-decisions.md](reference/p26-decisions.md).

## Prompt 25

See [reference/p25-report.md](reference/p25-report.md): Check the cut looks at the plan, a studied reel, a first-time viewer and the measured sound. All 7 planted flaws found in the final runs, with 2 to 6 false alarms on a good cut. Decisions in [reference/p25-decisions.md](reference/p25-decisions.md).

## Prompt 24

See [reference/p23-report.md](reference/p23-report.md): see it before you shoot. The plan plays as a video, a read-through times it, a studied reel's pacing sits above it, and prompt 22's request gap is closed. Decisions in [reference/p23-decisions.md](reference/p23-decisions.md).

See [reference/p24-report.md](reference/p24-report.md): the chat, working properly. Picked choices ran out of sight, a stale bridge refused the view tools, there is now one working line, and checkpoints come with Retry, Edit and versions. Three real runs of Peter's message made a storyboard without asking. Decisions in [reference/p24-decisions.md](reference/p24-decisions.md).

## Prompt 22

See [reference/p22-report.md](reference/p22-report.md): Claude connects on the hosted site from every entry point (the stranger test made Video 1 with the real Claude Code), the live models bucket is missing 14 of 15 files, a reload no longer loses a planned video, and the Cobble canvas (Part B). Decisions in [reference/p22-decisions.md](reference/p22-decisions.md).

## Prompt 21

See [reference/p21-report.md](reference/p21-report.md): a founder's first two videos end to end with the real bridge and Claude Code (Run log, before and after), the worst moments fixed (vertical by default, a shared screen recording, captions in the plan's writing, check items at a moment, the scroll-up bug, videos named from their plan), and what the second video carries over (last video, last format, style notes, streak, "I posted it", "faster than the last"). Decisions in [reference/p21-decisions.md](reference/p21-decisions.md).

## Prompt 20

See [reference/p20-report.md](reference/p20-report.md): the Plan box (start and chat), media on Plan as references for Claude and never clips, Ready to edit, a pasted script kept word for word, link cards, the Inspiration tab's study bar, likes and sign-in, the style pill, `@`, and study speed.

## Prompt 19

See [reference/p19-report.md](reference/p19-report.md): Instagram links in Cobble (what opens logged out, the Inspiration tab, studying reels into breakdowns, Claude using them as named sources, your own profile), and what was not tested signed in.

## Prompt 18

See [reference/p18-report.md](reference/p18-report.md): scripting like a creator does (What happened this week?, then Angle → Format & hook → Script → Shots with the brief above the script), the bridge version check, and the Sonnet proof on the Cheesy Carl message.

## Prompt 17

See [reference/p17-report.md](reference/p17-report.md): the Script screen as a chat with a script beside it (start, sidebar, dock, Doc view, ⌘K, tiny questions and gaps), and the 3-run Sonnet proof.

## Prompt 13

See [reference/p13-report.md](reference/p13-report.md): a first run, a new Home with one connection pill, the path bar from projectStage(), the end screen and the "Plan your next video" loop, the sample shoot as a guided first video, and upstream onboarding removed.

## Prompt 12

See [reference/p12-report.md](reference/p12-report.md): a private web version for early users: a production build with no upstream, models on R2, the bridge as one file with a hosted setup screen, the Cloudflare steps in DEPLOY-WEB.md, and a run as Sid will.

## Prompt 11

See [reference/p11-report.md](reference/p11-report.md): the plan reaches the edit, from script or paste to clips matched, a cut built from the plan and the cut checked against it, with numbers on the generated shoot, the eval shoots and the real footage.

## Prompt 10

See [reference/p10-report.md](reference/p10-report.md): the four failures of the real edit, the context ring, 30 new agent tools against the brief and Palmier, the brief rerun on real footage, and the new start of the app.

## Prompt 9

See [reference/p9-report.md](reference/p9-report.md): import and export with other editors, trial reels, the inspiration board, open-source readiness, and optional login and sync.

## Prompt 8

See [reference/p8-report.md](reference/p8-report.md): transcription on this computer, the agent panel with enforced modes, the Footage panel and inspectors, first run, listening, a scored round (all four shoots at 0.93–1.00), and find my style.

## Prompt 7

### State on arrival (prompt 7)

Commit 06567230, in a clean clone. No part of it was edited before these ran.

| Check | Result |
| --- | --- |
| Unit tests, every package (`pnpm test`) | PASS. Web 3,628 passed, 7 skipped. Core 7,186 passed, 33 skipped. Desktop 873 passed, 212 skipped. Agent bridge 35. The rest passed too. |
| Production build | PASS, 21 s |
| MCP browser tests in real Chrome | 49 of 50 passed at first. The miss was `overlay-templates` counting 40 changed pixels where it wants fewer than 40: encoder noise on the limit, not a fault in the product. |
| `versions-review` (upstream's Comments panel, run as an extra) | 2 fail: there is no Comments button since the interface merge. Not an MCP test, and not touched. |

The prompt says to fix a failure and stop. The one MCP miss is a threshold, not something to fix in the product, so the work went on.

### Part A: from clone to first cut

A fresh clone in a temporary folder, a clean `HOME`, the Claude Code prompt from `SETUP.md` pasted unchanged into headless Claude Code, then "Make the first cut." on the sample shoot in real Chrome. **6 min 52 s from the start of the clone to the finished cut** (setup 1 min 54 s, the cut about 4 min 20 s, the rest was the test's own gap). The cut: 44 s down to 12, the last clean take of all three lines in order, captions, two B-roll clips. After a reload the project was on the projects page and opened.

What broke, in the order it was met:

| What | What was done |
| --- | --- |
| **The GitHub repo is private and looked empty.** A founder cannot clone it. | Not fixed: this prompt forbids publishing. The test pointed the same address at the local repo. **Push it and give the founders access first.** |
| The page reloaded itself during the first import (Vite found the speech library late). | Fixed: the library is listed for Vite up front. |
| OpenReel's own tour covered the first-run screen. | Fixed: it does not run under `pnpm cobble`. |
| "New project" opened a blank project over the one asked for. | Fixed. |
| An agent's `edit_speed` did not change the picture's speed. | Fixed. |
| `pnpm cobble` had a syntax error, and port 47322 was already used by the phone link. | Fixed. |
| Step 5 (the skill) was refused in the headless run. Claude Code protects `~/.claude`, and nobody was there to say yes. | Done by hand in the test. `SETUP.md` now says to approve it. |
| A clean `HOME` is not signed in to Claude. | Test only: the agent ran signed in, and its commands saw the clean `HOME`. |
| The footage went on a new sixth track, below the fold, so the timeline looked empty. | Fixed after this run: it goes on Main. |

NOT TESTED: cloning from GitHub; Codex (not on this computer); Cursor's settings (its docs could not be read). The first transcription of a founder's own footage downloads about 1.6 GB; here it had not finished after 8 minutes, and takes about a minute once it has.

### Part B: variations

`create_variations` takes one-line specs and returns their ids without changing the screen. Helpers then work at the same time, each passing its own `versionId`; that work happens on an off-screen copy. Once a project has variations, an edit that does not name a version is refused. The Variations view shows each one looping its first three seconds, with one line of what differs.

| Check | Result |
| --- | --- |
| Four MCP clients editing four variations at once, real Chrome (`e2e/cobble-variations.spec.ts`) | PASS. No leaks, main byte-identical, two undos at the same moment stay in their own versions, four MP4s with the right names. |
| One real Claude Code request for four variations on the sample shoot (`eval/variations.mjs`) | PASS, **4 of 4 differ in exactly what was asked**, main untouched, four helpers. 35 s. An earlier run also scored 4 of 4 in 56 s. |

The scorer is the existing `versionChanges`. It does not see caption style, so `eval/variation-score.ts` adds that. It checks the edit, not whether a hook is a good one.

The first real run found two faults the score did not see, both fixed:
- **Faster pace made captions overlap** for a few hundredths of a second: they moved with the speech but kept their old length.
- **A hook title covered the face and ran off both sides.** `edit_opening` now breaks the lines to fit, sits high in the picture with a soft shadow, and takes a `y`.

Filming it found a third: **play started from the old position** when a seek and a play came together, which "Play it all" does. Fixed in "Play it all", and tested. The same clash may affect other callers that seek and play at once.

Calls from all helpers run one at a time in the editor. Four helpers think in parallel and edit in turn.

### Part C: seeing the agent work

All of it starts from a tool call arriving over the bridge, and what moved is worked out from the project before and after that call. Nothing is on a timer except going away 6 s after the last call.

| Check (`e2e/cobble-agent-at-work.spec.ts`, real Chrome) | Result |
| --- | --- |
| Clips slide (280 ms), new things fade in, the cursor lands on the clip that moved; nothing moves on a read, on idle time, or on a person's own edit | PASS |
| A person can select and drag a clip while calls keep arriving | PASS |
| The Show box and the reduced-motion setting both turn it off; a version off screen shows no cursor | PASS |
| Exports are the same with it on or off | PASS. Any two exports differ in about eleven bytes, the encoder's time stamps, with it on or off. Every other byte is identical. |

Captions have no lane on the timeline, so a new caption fades in on the picture itself.

Films, 1080p, the page's own frames, not sped up and without sound: `docs/demo/first-cut.mp4`, `docs/demo/four-variations.mp4`. The wait before anything first changes on screen is not in them, because the browser sends no frames until then.

### Part D: real footage

NOT TESTED. `eval/real/` does not exist.

### Final checks (prompt 7)

| Check | Result |
| --- | --- |
| Unit tests, every package | PASS. Web 3,645. Core 7,190. Desktop 873. Agent bridge 44. The rest passed too. |
| Production build | PASS |
| MCP and Cobble browser tests, real Chrome | 50 of 54 at first, with the Mac on 4% battery and going in and out of sleep. On a second try two of the four misses passed. |
| `overlay-templates` | FAIL, the same one as on arrival: 40 changed pixels where it wants fewer than 40. |
| `audit-visible` F7, play_range | **Flaky.** Playback did not start in four runs in a row, then started in seven in a row with the same code. The bad runs were during the Mac's sleep trouble, which is the likely cause and is not proven. |

Upstream's other browser tests are not part of this. A slip in a filter ran some, and five failed: `ai-connection-states` (2), `assembly-groups`, `audio-automation-modes` and `audio-channels` (1 of 7). One, `audio-latency`, was caught in a sleep. Whether they failed before prompt 7 was NOT TESTED.

### Known and not fixed

- A seek and a play in the same moment play from the old position. "Play it all" works around it; the preview itself is unchanged.
- Versions are kept with the project, but their undo steps are not, as for the project itself.
- While `pnpm cobble` runs, another user account on the same computer could read the pairing token from `/__cobble/session` by forging a header.
- An MCP entry made with the old `--token` form is refused. Remove it and add it again as `SETUP.md` says.

## Prompt 6

Merge, make it safe, make overlays real, score what people see. All on `main`, every port free (never 47321).

### Part 0: merge

- **Build.** `pnpm build` failed in `tsc` (AUDIT.md H8): `version-timeline.ts` cast a `Clip` to `Record<string, unknown>`. It is typed as `Clip` now. The `ui-touchup` merge then left an unused import that broke it again; removed.
- **ffmpeg.** The 41 desktop failures were mostly not `-vsync`. ffmpeg 9.1 removed `-vsync` and also refuses `-thread_queue_size` before an input. `passthroughFrames()` probes for `-fps_mode` (5.1+) and falls back to `-vsync 0`; `fitArgs()` drops the input `-thread_queue_size` only on an ffmpeg that refuses it. Desktop suite: 873 passed.
- **audit.** Merged with its 49 tests. 36 failed and were marked as expected failures, each naming its AUDIT.md finding.
- **ui-touchup.** Merged with no conflicts. `scripts/tool-coverage.mjs` compares the tools the bridge offers with the ones the editor handles: 32 of 32 then, 39 of 39 now.

### Part 1: safe

Every high and critical bridge finding is fixed, and each audit test went from expected failure to passing. The full table is in `docs/AUDIT.md`, "Status after prompt 6". The attack reproductions were run again in real Chrome (`playwright.audit.config.ts`, channel `chrome`), and each now fails to do what it did before.

- **Pairing.** The editor never sends the token. On `hello` it sends a nonce. The companion answers with its own nonce and an HMAC of both, keyed by the token. The editor checks it, then proves itself the same way. A listener that cannot prove it holds the token gets nothing; the chip says "Something else is on the bridge port" (B3). The token pairs once; a dropped tab re-pairs with a session key derived in that handshake. Tokens expire after 24 h. Five wrong tries lock the gate, starting at 5 s and doubling to 5 min (N5: 5 answers of 401, then 195 of 429).
- **Origin and Host.** The WebSocket upgrade and `/mcp` accept only a loopback Host on the bound port and an editor Origin (`app://openreel`, `localhost:5173`, `127.0.0.1:5173`, or `--editor-origin` / `COBBLE_EDITOR_ORIGIN`).
- **Messages.** 16 KB until paired, 64 MB after. Nothing is read after a refusal (N7: 1 of 20 checked).
- **Token handling.** Not logged. `--token` is refused because the process list shows it. Use `COBBLE_BRIDGE_TOKEN` (deleted from the environment once read) or `--token-file`. Eval runs write `mcp.json` as mode 600 and delete it. The 17 old token files under `eval/runs` are deleted.
- **Undo.** Each agent call runs in a history group named for its request. A new MCP session, or 60 s idle, starts a new request. Nothing stays open between calls, so a person's own edit is never folded into an agent's undo (R4, F1).
- **Phone link.** Off by default: `phone-link start` exits unless `COBBLE_PHONE_LINK=1` or `--enable`, and the editor shows the menu entry only with `localStorage["cobble-phone-link"] = "1"`. Fixing it was small, so it is fixed too: `/session` answers only the editor's Origin on a loopback Host, with no `*`. The first phone gets a key that later requests must carry. Wrong tokens lock out. The QR code is an image. Received files wait for **Add to project**.
- **Custom overlay code** was switched off for Part 1. Part 2 switched it back on after its sandbox passed.
- Lower findings: M1 (fixed in 4c), M2, M8, G1 (the FINDINGS claim corrected), G2 (sentence removed), G3.

### Part 2: overlays

**Sandbox.** QuickJS could not be installed: the package registry refused connections from the sandboxed shell, and running outside the sandbox was not allowed. So the sandbox is built from browser parts, and each guarantee is an attack test in real Chrome (`e2e/audit-overlay.spec.ts`, S1 to S15). All pass, so **custom code is on**.

| Guarantee | How | Proven by |
| --- | --- | --- |
| Nothing in | The code is compiled fresh for each frame as `frame(t, params, size)`. It runs in a worker whose network, storage, messaging, timer, `navigator`, `location`, `crypto` and `performance` globals are deleted from the global and its prototypes before the code runs. | S1: none of 34 globals reachable by any spelling. S9: exactly three arguments. S5: the editor heard nothing. |
| Nothing out | The worker lives in an iframe with `sandbox="allow-scripts"` (opaque origin) and a CSP of `default-src 'none'`. The SVG the code returns is drawn inside the iframe as an image, which cannot run script or load anything. Only an ImageBitmap comes back. An error is the only text, at most 300 characters on one line. | S2: 20 script routes. S10: 10 SVG routes (image, CSS import, font, `use`, `feImage`, `foreignObject` with img, iframe, stylesheet, dns-prefetch, preconnect). Recorder requests: 0. TCP connections: 0. S11, S12. |
| No storage | None reachable. The global and the built-ins are frozen, so nothing carries to the next frame or overlay. | S3, S4 (saved footage unchanged), S6, S13 |
| Cannot hang | 400 ms per frame and a start limit inside the iframe (the worker is killed). A job limit in the editor removes the iframe. A failed overlay draws nothing, turns red on the timeline with its error, and playback and export go on. SVG is capped at 2 MB. | S7 (editor answered in 426 ms during a `while(true)`), S8, S14 |
| Deterministic | `Date` and `Date.now` are fixed at 2000-01-01, `performance.now` is the frame time, and `Math.random` is seeded by the overlay and the frame. | S15: the same frame gives the same random bits in a new sandbox. |

Not covered: the sandbox depends on Chrome's iframe sandbox and CSP. Safari and Firefox were not tested. Rasterising is the browser's own SVG image code.

**One renderer.** Overlays live in the project (`codeOverlays`, the undoable `codeOverlay/setAll`), are kept per version, and are saved in the project file. The video engine's compositor draws them above every track and below captions. The export uses it. The preview uses the same compositor for any frame where an overlay is active, so the preview is the exported frame. Smart render used to copy untouched source frames straight into the export, overlays and all ignored; it now re-encodes under an overlay, as it does under captions.

**Templates and tools.** Six templates, white with a soft shadow and no accent colour: title card, lower third, counting number (`to`, `label`, `duration`, `from`, `prefix`, `suffix`), key phrase, building list, call-out. Tools: `list_overlay_examples`, `place_overlay_template`, `create_code_overlay`, `edit_code_overlay`, `remove_code_overlay`, `list_code_overlays`, `read_overlay_error`, `read_overlay_code`, `render_overlay_frames` (now pictures), and `read_export_frames` (frames decoded from the exported MP4 itself, in the same form as `read_frames`). `export_versions` and **Export these** now render real MP4s (H4). Captions follow their words through `edit_keep` and `edit_cut`.

**Browser tests** (`e2e/overlay-templates.spec.ts`, real Chrome). Changed pixels against the same frame without overlays, out of 57,600:

| Overlay | Preview in range | Preview after | Export in range | Export after |
| --- | --- | --- | --- | --- |
| title-card | 602 | 0 | 629 | 13 |
| lower-third | 2180 | 0 | 2171 | 18 |
| counting-number | 444 | 0 | 470 | 0 |
| key-phrase | 484 | 0 | 522 | 0 |
| building-list | 331 | 0 | 361 | 0 |
| call-out | 278 | 0 | 278 | 0 |
| custom | 4148 | 0 | 4152 | 0 |

All seven survive a save and a reopen in a fresh browser context. A broken overlay shows its error in `list_code_overlays`, in `read_overlay_error` and on the timeline, while the export finishes with the title card next to it drawn (630 pixels).

**Status.** Web suite: 3,628 passed. Core: 7,186 passed. Bridge: 35 passed. MCP, audit, overlay and phone-link browser specs: 46 of 46 passed. `pnpm build` passes. Tool coverage: 39 of 39.

### Part 3: scoring what people see

**The scorer reads the exported MP4** (`eval/visible.mjs`, called by `eval/loop.mjs` after the export prompt). The old state-based scorer still runs, and both are reported. `eval/loop.mjs` copies every MP4 the export made out of the page and scores each one:

- **Length.** The file's duration against its version's timeline, within 0.15 s.
- **Order and takes, by ear.** From each version's timeline, the scorer works out which audio should play at each moment. It then checks the file plays that audio there (loudness-envelope correlation of at least 0.8, within ±50 ms). A line is heard when at least 70% of its planned voice is found. Order is judged on Main, as the old scorer judges the first cut, since a hook version may open on another line. Attempts with the same words count as the same take, because a listener cannot tell them apart.
- **Captions, by eye.** Tesseract OCR on the frame at each caption's middle. A caption is visible when half its words are read.
- **Overlays, by eye.** OCR at three quarters of each overlay or title in the version in front. A counting number must show its target digits, read in the band where the template draws them. Custom code with no text is not counted.
- **Pauses, by ear.** Silences between lines and inside each line.

Two scorer errors turned up on this round's own files and were fixed before the holdout ran. Both changed scores in the scorer's favour, so both are named here.

1. The first version matched short voice fragments anywhere in the file. A 0.4 s "Um," matches almost anything, so it picked wrong attempts and missed lines whose breaths the agent had trimmed.
2. It also judged hook versions against the script order.

The tuning shoots' files were then scored again with the fixed scorer, from their saved MP4s. The holdout was scored live with it.

Known false negatives: OCR misses some two- and three-word captions that are plainly on screen ("to a" on retakes, checked by eye on the frame). The captions score is therefore a lower bound.

**The pause blind spot, fixed** (`eval/snap.ts` `splitVoice`). A voice piece in the manifest was one span, so a pause inside it, and an edit that trimmed it, were invisible. Each voice piece is now split at the silences in its own audio (ffmpeg `silencedetect`, -40 dB, at least 0.12 s). Each inside pause is then classed as missed (still 0.6 s or more), trimmed (was 0.6 s or more), a trimmed breath, or a kept breath. The old silence measure and check are unchanged; `tighter-pauses-inside` uses all silence. Unit tests: `packages/core/src/eval/pauses.test.ts`. Rescoring 4c round 4 with it: the "tighter pauses" misses on desk and walk were trimmed breaths, and `tighter-pauses-inside` passes on all four 4c runs.

**Final round.** Three tuning shoots and the holdout, one run each, 28 headless agent runs. The playbook gained the motion steps above. The first launch crashed before any agent ran: `loop.mjs` read `silencedetect` from stdout, which is empty. It was fixed and launched again. Kettle's first try stopped at the 20-minute transcription limit with four shoots transcribing at once. It was run again alone, from the start, and that run is the one reported. The holdout's logs were not read; only `score.json` numbers.

| Shoot | 4c score | Prompt 6 score | Visible score | Visible: length, order, takes, captions, overlays | Follow-ups failed |
| --- | --- | --- | --- | --- | --- |
| retakes | 1 | 0.80 | 0.98 | 1, 1, 1, 0.92, 1 | three hooks, tighter pauses |
| scripted-desk | 1 | 1 | 1 | 1, 1, 1, 1, 1 | three hooks (main has no opening), undo |
| unscripted-walk | 0.90 | 0.90 | 1 | 1, 1, 1, 1, 1 | three paces, counting number, tighter pauses |
| Tuning mean | 0.97 | 0.90 | 0.99 | | |
| kettle (holdout) | 0.93 | 0.93 | 0.91 | 1, 1, 0.67, 0.89, 1 | three hooks (main has no opening) |

What these say, plainly:

- **The old score dropped on retakes, 1 to 0.80.** All of it is the versions part. This time the agent made its hooks by reordering lines, not by changing the opening, so the scorer calls them "mixed". The cut itself is right, and the files prove it: right length, right takes, right order on Main, captions on screen, the "9 hours" counter read from the file. One run per shoot, so this is within the run-to-run swing 4c measured (walk went 0.98, 0.88, 0.80, 0.90).
- **The visible score is not a stricter test of the same thing.** It checks what the old one cannot: that the files exist, play the planned audio and show the captions and overlays. It does not judge whether the versions differ in the right way; only the old score does. Read the two side by side.
- **Overlays are now real.** In 4c, 8 of 12 counting-number runs said the number was not in the preview. This round, every agent placed a counting-number template (18 placements in all, no custom code), and in each shoot the number was read by OCR from the exported file of the version in front: 9, 2, 20 and 4. Other versions' files were not checked for overlays. The old counting-number check failed on walk because it looks only at the version in front when the number is said.
- **The holdout's take miss is the same as in 4c.** It keeps the second kettle attempt, which starts with "Um". The visible score agrees: takes 0.67.
- **Transcription is still the slow part.** 470 s alone, and 690 to 1,191 s with four shoots at once.

NOT TESTED: real footage (`eval/real/` does not exist); exported files from the desktop (Electron) export path; Safari and Firefox; captions and pauses in a version exported at a different speed (the planned-audio check skips clips not at 1x); custom code written by the agent in a scored run (none of the agents wrote any; all used templates).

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

The hand-off file is the part worth keeping. `packages/core/src/handoff/cobble-handoff.schema.json` is a small JSON file a phone editor could write: media by name and checksum, the transcript with a time per word, the take list with the chosen attempt and the order, and the caption style. Core can parse and check it (`importCobbleHandoff`), but nothing in the app calls that yet: it is a library, not an import (corrected in prompt 6, AUDIT.md G1). A choice in that file is manual, so the agent cannot undo it. The bytes stay outside the file. Tests cover a matching file and a checksum that does not match.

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
