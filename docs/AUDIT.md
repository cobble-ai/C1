# Cobble Desktop audit

Audited: `main` at `c3ab36cb`, on 3 December 2026, on branch `audit`. No app code was changed. `ui-touchup` was not audited.

## Status after prompt 6

Every finding below is fixed. Each audit test that was marked as an expected failure now passes without the marker; none are left. Run them with `OPENREEL_E2E_PORT=<free port> pnpm exec playwright test -c playwright.audit.config.ts audit-` in `apps/web`, and `pnpm exec vitest run` in `packages/agent-bridge` and `packages/phone-link`.

| Finding | Fix | Test now passing |
| --- | --- | --- |
| C1 | Overlay code runs in a fresh worker inside a sandboxed iframe (opaque origin, `default-src 'none'`), with every network, storage, messaging and timer global removed, the built-ins frozen, a fixed clock and seeded randomness. Only pixels come back. | S1 to S5, S8, plus S9 to S15 for routes the audit did not try |
| H1 | Phone link off unless started with `COBBLE_PHONE_LINK=1` and enabled in the editor; `/session` only for the editor's Origin and a loopback Host; no `*`; received files wait for **Add to project**. | P1, P2, L2, L3 |
| H2 | The QR is an `<img>` of an SVG data URL. | P3 |
| H3 | Challenge and response: both ends prove the token with an HMAC over fresh nonces; the token is never sent; an unproven listener gets nothing. | B3 |
| H4 | `export_versions` and **Export these** render each version to a real MP4 through the editor's video engine. | R1 |
| H5 | Code overlays are saved in the project, drawn by the one compositor the preview and export share, listed by `read_timeline`, and shown on the timeline. | R2 |
| H6 | A version saves and restores its clips, captions, titles and motion overlays; the bar calls the same switch as the tool. | R3, F2 |
| H7 | One agent call is one history group named for its request, with no timers left open. | R4, F1 |
| H8 | The saved clip is typed as `Clip`. | `pnpm build` |
| M1 | (fixed in 4c) The opening line is shown as a title. | R5 |
| M2 | New text tracks go in front. | F9 |
| M3 | A fresh worker and iframe per render job; one overlay cannot leave anything for the next. | S6 |
| M4 | Origin and Host checked on the WebSocket upgrade. | N3, N4, B5, B6 |
| M5 | Token not logged, taken from the environment or a 600 file, `--token` refused; eval `mcp.json` is 600 and deleted. | B1, N12 |
| M6 | 24 h expiry, lockout after five wrong tries, 16 KB before pairing, nothing read after a refusal. | N5 to N10 |
| M7 | One phone per token, lockout on wrong tokens. | L4, L5 |
| M8 | Caption style and animation are part of the edit check and the version diff; new captions report Done. | F3, F4, F5 |
| G1 | `FINDINGS.md` now says the hand-off file is a library only. | reading |
| G2 | The punch-in, shake and speed-ramp sentence is gone from both playbooks. | reading |
| G3 | The phone spec takes free ports. | phone-link.spec |

## Answers first

| Question | Answer |
| --- | --- |
| Worst finding | Overlay code can read the saved footage, send it to any server, and delete it. |
| PASS claims in `FINDINGS.md` that no test proves | 4 of 13 (3 of the 12 written `PASS`, plus the one `pass` in the closed-loop table). |
| New tests | 49 added. 38 fail, 11 pass. All five "riskiest gap" tests fail. |
| Can a web page drive the editor? | It cannot run edit tools through the agent bridge without the token. It **can** add files to the open project through the phone link, if the link is running and (in Chrome) the person allows the site local network access. |
| Can overlay code reach the network? | **Yes.** Nine different ways, in real Chrome. |
| Fix first | Turn off the free-form `code` argument of `create_code_overlay`. Overlays are never drawn anyway (H5), so today it is all risk. |

`pnpm --filter @openreel/web build` also **fails** on this commit (H8).

## How to run it again

```sh
cd apps/web
OPENREEL_E2E_PORT=<free port> npx playwright test -c playwright.audit.config.ts "e2e/audit-"
cd ../../packages/agent-bridge && npx vitest run src/audit-security.test.ts
cd ../phone-link && npx vitest run src/audit-security.test.ts
```

A failing test is a finding. Each assertion describes the safe or promised behaviour, so it should pass once the bug is fixed. Until then `pnpm test` fails on this branch; that is intended.

Another session's companion was listening on 47321 during the audit. It was never stopped. Every server here bound a port the OS picked. `playwright.audit.config.ts` makes Chrome resolve 47321 and 47322 to a closed port, and the specs also intercept those requests, so browser pages could not reach them. Use that config to run the older specs too: an editor page tries 47321 by default.

| New file | Tests | Where it runs |
| --- | --- | --- |
| `apps/web/e2e/audit-visible.spec.ts` | 14: 11 fail, 3 pass | Real headless Chrome, real companion |
| `apps/web/e2e/audit-overlay.spec.ts` | 8: 7 fail, 1 pass | Real headless Chrome |
| `apps/web/e2e/audit-web.spec.ts` | 10: 7 fail, 3 pass | Real headless Chrome, real companion and phone link |
| `packages/agent-bridge/src/audit-security.test.ts` | 12: 9 fail, 3 pass | Node, real server and real companion process |
| `packages/phone-link/src/audit-security.test.ts` | 5: 4 fail, 1 pass | Node, real server |

---

## Findings, worst first

Test ids (R, F, S, B, P, N, L) are the first word of each new test's name.

### Critical

**C1. Overlay code is not sandboxed from the network or from the project's storage.**
The worker hides `fetch`, `XMLHttpRequest` and `WebSocket` only as local names. `self.` reaches all of them, and `delete self.fetch` brings the real `fetch` back.
- Checked: S2 sent requests to a recorder by `XMLHttpRequest`, `WebSocket`, `EventSource`, `importScripts` (the remote script **ran** inside the worker), dynamic `import()`, `caches.add`, a nested `Worker`, `FontFace`, and the recovered `fetch`. S3 listed every IndexedDB database and uploaded the saved MP4. S4 deleted the saved footage (1 record, 280,953 bytes, to 0). S5 posted on the editor's `BroadcastChannel` and the editor answered. S8 left a timer running: 14 to 15 requests after 2s, 62 to 64 after 8s (two runs).
- Who can supply the code: the paired agent, anyone holding the token, or the program in H3. The likely route is an agent steered by text it reads in footage or file names. That route was **not tested** with a real model.
- Fix: remove the `code` argument now (bundled examples only); later run custom code in an interpreter with no host objects (for example QuickJS compiled to WASM, MIT), fresh for each overlay.

### High

**H1. Any web origin can read the phone link's token and put files into the open project.**
`/session` is limited to loopback callers, but the person's browser is a loopback caller, and the reply carries `access-control-allow-origin: *`. `Host` is not checked.
- Checked: P1 and P2 from a page Chrome 158 treated as public. Without Chrome's local network permission the request was blocked. With it, the page read the token, paired as "the phone", and `planted-by-a-web-page.png` appeared in the media library with no prompt from Cobble. L2 (foreign `Origin`) and L3 (foreign `Host`, as in DNS rebinding) both got 200 and the token.
- Limits: only while `pnpm --filter @openreel/phone-link start` is running. Safari and Firefox were **not tested**.
- Fix: answer `/session` only for the editor's own `Origin` and a `127.0.0.1` `Host`, drop the `*`, and ask the person before importing a received file.

**H2. The editor injects HTML from whatever answers `127.0.0.1:47322`.**
`PhoneLinkBar` puts `card.qr` into `dangerouslySetInnerHTML`.
- Checked: P3 answered `/session` with an `<img onerror>`. The script ran in the editor page and read the agent bridge token.
- Needs a program on this computer holding that port (for example when the real phone link is not running).
- Fix: show the QR as `<img src="data:image/svg+xml,...">`, which cannot run script.

**H3. The editor gives its token to whatever listens on the bridge port, then obeys it.**
The pairing is one-way: the editor never asks the other end to prove anything.
- Checked: B3 ran a bare WebSocket server on the port. The editor sent it the token, accepted `paired`, and ran `edit_volume`: `Done. Clip … is at volume 0.`
- Needs a local program (or another user account on a shared computer) that binds the port first. A web page cannot do this.
- Fix: challenge and response, so the companion proves it holds the token before the editor accepts any call, and the token itself is never sent.

**H4. Export of versions says Done and delivers nothing; the button saves JSON named `.mp4`.**
- Checked: R1. `export_versions` replied `Done. …-v1-main.mp4, …-v2-question-hook.mp4, …-versions.txt` and no file arrived. "Export these" saved a `.mp4` that begins `{"opening":"","clips":[…`.
- Fix: render real video, or reply `Not done` and remove the button until it does.

**H5. Code overlays never appear.**
Nothing but the bridge reads the overlay store: not the preview, the timeline, the export, or `read_timeline`.
- Checked: R2. `Done. Placed overlay-1`, 0 pixels changed, no timeline item, not listed. A control text overlay did change the picture. `DEMO.md` says "Move or delete it on the timeline".
- Fix: draw and export overlays as real timeline items, or remove the tools and the claim.

**H6. Versions are not separate cuts.**
A version stores track clips and captions only. The buttons in the versions bar change which version is "current" without changing the timeline.
- Checked: R3. Text added in version B stayed in the picture (11,654 pixels) and in `read_timeline` after `Done. v1 is in front. The timeline on screen is that version.` F2: clicking **Main** left the 3s cut on screen; Main is 6s.
- Fix: save and restore the whole timeline per version, and make the bar call the same switch as the tool.

**H7. Undo does not match "one request, one undo", and can take the person's own work with it.**
A "request" is guessed from a 1.2s gap between tool calls. If the companion goes away inside that gap, the editor never closes the undo group.
- Checked: R4. Two edits 2s apart, one Cmd+Z: only the second reverted. F1: the real companion was closed straight after an edit; the person then added two markers and pressed Cmd+Z once. Both markers **and** the agent's volume edit disappeared.
- Fix: close the open group when the socket closes and before any hand edit; keep consecutive agent calls in one group until the person acts, not until a timer fires.

**H8. The production build fails.**
- Checked: `pnpm --filter @openreel/web build` stops in `tsc`: `src/agent-bridge/version-timeline.ts(23,59): error TS2352` (`Clip` cast to `Record<string, unknown>`). `vite build` on its own succeeds, and every test run uses Vite, which does not type-check. `FINDINGS.md` says the production build succeeds; that was written before this file was added.
- Fix: type the saved clip as `Clip`, and run the build before writing PASS.

### Medium

| # | Finding | How checked | Fix |
| --- | --- | --- | --- |
| M1 | `edit_opening` replies `Done` and changes nothing a viewer can see or hear; it sets a label. | R5: 0 pixels, same timeline, same captions. | Change the cut, or say only the label changed. |
| M2 | Text added to a track the tool had to create is invisible: the new track goes under the video. Reply is `Done`. | F9: 0 pixels. The same text on the "Titles" track changes the picture. | Insert new text tracks above video, or refuse an unknown track id. |
| M3 | One overlay can take over the shared worker and answer for every later overlay. Text that is not JavaScript then gets `Done`. | S6: the second overlay rendered `HIJACKED`. | A fresh worker per render, and ignore messages without a per-request id. |
| M4 | The editor WebSocket checks neither `Origin` nor `Host`. MCP 2026-07-28 says servers **MUST** validate `Origin` on all incoming connections. `/mcp` does. A page still needs the token to pair. | N3, N4 accepted. B5 (public page with permission) and B6 (page on another local port) opened the socket. | Refuse the upgrade unless `Host` is loopback and `Origin` is a known editor origin. |
| M5 | The token is written to places that outlive the moment: the browser console on every load; the process list; the agent's config file if `DEMO.md`'s `claude mcp add … --token` is used; `eval/drive.mjs` writes it to `eval/runs/*/mcp.json`, mode 644. Two such files exist in the main checkout (ignored by git). | B1, N12, reading `DEMO.md` and `drive.mjs`, `ls -l` on the two files. | Stop logging it, pass it by environment or a 600 file, delete the eval copies. |
| M6 | The bridge token never expires and is reusable; wrong guesses are unlimited; a refused socket's queued guesses are all still checked; an unpaired socket may send 20 MB which is parsed. Guessing 192 random bits is not realistic, so this is hardening. | N5 (200 guesses, 200 instant 401s), N6, N7 (20 of 20 checked), N8, N9, N10. | Small `maxPayload` before pairing, stop reading after the first refusal, back off, expire on disconnect or after some hours. |
| M7 | The phone link token is reusable for the life of the process, has no attempt limit, travels in URLs over plain HTTP, and is printed to the terminal. | L4, L5; `main.ts` and the `/p/<token>`, `/signal/<token>` paths. | One phone per token, expire it, limit attempts. |
| M8 | Replies and diffs that are wrong: first-time captions appear but the reply is `Can't tell. There were no caption words to regroup.`; undoing a caption style works but says `Not done … the project looks the same`; `diff_versions` says `No difference` between two caption styles. | F3, F4, F5. | Compare caption style and animation in the check and in the version snapshot; treat new captions as success. |

### Low

| # | Finding | How checked | Fix |
| --- | --- | --- | --- |
| G1 | `FINDINGS.md` says "Cobble Desktop can read" the phone hand-off file. `importCobbleHandoff` is exported from core and nothing in the app calls it. | Search for callers. | Wire it into import, or say it is a library only. |
| G2 | Punch-in, shake and speed ramp, which the playbook (`skill/SKILL.md`, `AGENTS.md`) tells the agent about, exist only as a core function with a unit test. No tool or renderer uses it. | Search for callers of `footageLookAt`. | Add the tool and draw the effect, or remove the sentence from the playbook. |
| G3 | `phone-link.spec.ts` starts a server on the real port 47322, and `eval/drive.mjs` assumes 47321, so they collide with a running copy. | Reading both. | Take the port as a parameter. |

---

## 1. Test-gap audit

**Scope.** I read the 27 test files Cobble added since the upstream base (`6d65ee46`). The roughly 1,600 upstream OpenReel test files were **not** read one by one.

### The five riskiest, now tested on the visible result

| Test | What the old test checked | What the new test checks | Result |
| --- | --- | --- | --- |
| R1 export versions | File **names** in a reply or from a fake encoder | The files that reach the person | **FAIL** |
| R2 code overlay | The renderer's return value | Pixels in the preview, the timeline | **FAIL** |
| R3 versions | Clip length from `read_timeline` | Preview pixels and text after a switch | **FAIL** |
| R4 one request, one undo | Two calls back to back | Two calls with a 2s pause | **FAIL** |
| R5 opening line | A stored label | Whether the cut changed | **FAIL** |

More visible-result checks: F1, F2, F3, F4, F5 and F9 **fail**. F6 (`read_frames` includes captions), F7 (`play_range` moves the playhead) and F8 (`export_project` opens the dialog and saves nothing) **pass**.

### Tests that check stored or stand-in state where the person could see something else

A few tests in these files assert something directly (for example "refuses to arm a short token"); the middle column says what the gap is for the rest.

| Test (file: name) | Checks | Where reality could differ |
| --- | --- | --- |
| `e2e/agent-bridge-tools`: switching version changes the timeline | First clip's duration as text; export reply mentions `v1`, `v2` | Picture, text, bar buttons, exported files (R1, R3, F2) |
| `e2e/agent-bridge-tools`: one request is one undo, overlay cannot see the page | History length after back-to-back calls; `typeof document`, `typeof fetch` as bare names | Real pacing (R4); `self.fetch` and everything else (S1 to S5) |
| `e2e/agent-bridge`: scripted MCP client | For 11 edits, the reply may be `Done`, `Not done` **or** `Can't tell`; `read_frames` only has to say `Frame at` | A tool that never works still passes. 9 of 32 tools are never called here: `list_overlay_examples`, `create_code_overlay`, `render_overlay_frames`, `list_versions`, `create_version`, `switch_version`, `diff_versions`, `export_versions`, `edit_opening` |
| `e2e/phone-link`: phone sends a file | Byte count and name on the phone bar | Whether the file is in the media bin and plays; only a friendly sender |
| `e2e/speech-takes` (opt in) | Takes panel and Source monitor state | Timing and counts are printed, not asserted; skipped by default |
| `web/line-order`: refuses a swap | A pure function on id lists | The rollback in the editor is never run |
| `web/caption-cues` (2 tests) | Cue objects from a function | The bridge's reply and the captions on screen (F3) |
| `web/agent-activity-store` | Store fields | The status bar the person reads |
| `web/source-monitor-store.range` (2 tests, one repeated 5 ways) | `rate` and `stopAt` fields | Whether playback actually stops at the limit |
| `web/takes-store` (7 tests) | The saved board, with stand-in storage | What the panel and the real browser database show |
| `web/TakesPanel`: plays a clicked take | `playRange` is replaced by a mock | Nothing plays in this test |
| `web/TakesPanel`: other 5 tests | jsdom attributes and the board | Layout and real drag; the panel itself says the timeline is not changed |
| `web/transcribe` (7 tests), `web/whisper-spans` (4) | Results from a fake model or worker | Real word times from real audio |
| `agent-bridge/check-edit` (8 tests) | Verdicts on hand-built project views | Views built by the real editor; caption style is not in the fingerprint (F4) |
| `agent-bridge/undo-step` (3 tests) | A helper around a history object | The client's own grouping by turn (R4, F1) |
| `agent-bridge/pairing` (5), `relay` (4) | Gate decisions and a Node client | Browser origins (M4), a hostile listener (H3). One test asserts the token **can** reconnect |
| `core/overlays/code-overlay` (5 tests) | The **Node** renderer; punch-in and shake as numbers | The browser worker is different code (C1). "Preview matches export" calls one function twice; neither preview nor export draws overlays (H5). Nothing applies the footage effects (G2) |
| `core/versions` (3 tests) | The stored cut and a fake encoder | Timeline, picture, real files. The file's own comment says so for switching |
| `core/handoff/import-handoff` (2) | The import function | The app never calls it (G1) |
| `core/eval/follow-ups` (6) | Hand-built snapshots; export check is names only; "counting number" is a digit in the code string | Whether a video exists or a number is on screen (H4, H5) |
| `core/eval/score` (2) | Scoring of a hand-written result | Nothing measures a result from the editor |

Not listed because what they assert is what the user of that code gets: `core/captions/takes` and `take-board` (pure grouping), `web/speech-spans`, `agent-bridge/main` (a real process), `phone-link/server` and `wire`.

<details>
<summary>Every test in the files above, by name</summary>

- `apps/web/e2e/agent-bridge-tools.spec.ts` (2): switching version changes the timeline the bridge reads; one agent request is one undo, and an overlay cannot see the page
- `apps/web/e2e/agent-bridge.spec.ts` (1): a scripted MCP client drives the headless editor
- `apps/web/e2e/phone-link.spec.ts` (1): a phone sends a file to the editor over the local link
- `apps/web/e2e/speech-takes.spec.ts` (1): transcribes speech on this device and edits its takes
- `apps/web/src/agent-bridge/line-order.test.ts` (1): allows a cut that removes a line and refuses a swap
- `apps/web/src/agent-bridge/caption-cues.test.ts` (2): groups in time order and never puts more than the limit in one cue; stops a caption at a sentence end instead of borrowing the next sentence
- `apps/web/src/stores/agent-activity-store.test.ts` (1): shows the work, then the end, without keeping the highlight
- `apps/web/src/stores/source-monitor-store.range.test.ts` (2): plays to a limit; drops the limit on %s
- `apps/web/src/stores/takes-store.test.ts` (7): saves each project's choices and reads them back in a new session; applies changes made before the saved board has loaded on top of it; never overwrites saved choices it could not read; keeps the choice for the session and says so when it cannot be written; is untouched by the project's undo and redo; makes the bridge refuse to undo a manual take choice; lets the bridge undo the agent's change and nothing made by hand before it
- `apps/web/src/components/editor/TakesPanel.test.tsx` (6): shows each line with its attempts, signals and the chosen take; plays a clicked take in the Source monitor up to its end, without changing the choice; switches the chosen take and locks it as a manual choice; locks the automatic choice when it is confirmed by hand; reorders lines by dragging and with the arrow buttons; offers to transcribe a clip whose word times are only estimated
- `apps/web/src/services/source-transcripts/transcribe.test.ts` (7): keeps each word's own time and splits cues at sentences and silences; repairs missing and out-of-range times and drops empty words; limits the length of a cue that never pauses; asks the on-device worker for word times and returns them; keeps phrase cues, without claiming word times, when the model cannot give them; does not load the model for a silent recording; reports a worker failure
- `apps/web/src/workers/whisper-spans.test.ts` (4): runs each span by itself and returns times on the recording's clock, inside the span; fills a missing end from the span; transcribes the whole recording when no spans are given; uses the 16-bit encoder only where the GPU can run it
- `packages/agent-bridge/src/check-edit.test.ts` (8): says done only when the new volume matches; says not done and names the volume that is actually there; says can't tell when the project cannot be read afterwards; says not done when a deleted clip is still on the timeline; says done when the deleted clip is gone; names a caption that still has too many words; names a clip the timeline edit left in the wrong place; does not report done when a later check fails
- `packages/agent-bridge/src/undo-step.test.ts` (3): collapses every action in one request into one undo step; keeps two requests as two undo steps; closes the group when the request throws, so the next edit is not stuck inside it
- `packages/agent-bridge/src/pairing.test.ts` (5): refuses a wrong token and does not consume the real one; refuses a second editor while the token is already held; lets the same on-screen token reconnect after the tab drops; refuses the previous token after a new one is armed; refuses to arm a short token
- `packages/agent-bridge/src/relay.test.ts` (4): refuses to bind anything except loopback; refuses a wrong token and a second editor, then relays one call without keeping it; speaks streamable HTTP when the bearer matches the editor token; answers 401 for a missing or wrong bearer and does not echo the token
- `packages/core/src/overlays/code-overlay.test.ts` (5): renders each example on the clock, with a transparent canvas; matches preview and export because both use the timeline clock; blocks network, storage, the wall clock, and a long loop; keeps a broken overlay from throwing, and reloads the same frame; applies punch-in, shake, and a speed ramp from strength and range only
- `packages/core/src/versions/versions.test.ts` (3): keeps an edit inside the version it was aimed at; undoes only the version that changed; names export files and writes what differs
- `packages/core/src/handoff/import-handoff.test.ts` (2): keeps the phone's chosen take, order, and caption style; does not invent a file that is missing or has a different checksum
- `packages/core/src/eval/follow-ups.test.ts` (6): accepts three different openings and rejects a shared one or an extra change; accepts the spoken number only when the overlay covers that moment; accepts shorter silence only when the cut itself is unchanged; accepts captions of at most three words; accepts an undo that restores the earlier snapshot; accepts an export named for every version
- `packages/core/src/eval/score.test.ts` (2): gives a full mark when the keeper, order, pauses, captions, and versions match; marks a swapped order and a mixed version change as misses

</details>

---

## 2. Claim check

Rerun for this audit: core 7,184 passed, 33 skipped; web 3,626 passed, 7 skipped; agent bridge 21 passed and phone link 3 passed (before the audit files); `agent-bridge*.spec.ts` 3 passed; the chapter export and chapter panel specs 3 passed.

| # | Claim in `FINDINGS.md` | Test that proves it | Runs in | Verdict |
| --- | --- | --- | --- | --- |
| 1 | Switching version changes the timeline | `agent-bridge-tools.spec`: switching version changes the timeline the bridge reads | Real browser | Proven for clip length only. The undo-stack swap has no test. False for text (R3) and the bar (F2) |
| 2 | Overlay `const` works; frame reads `undefined:undefined`; runs in a worker | `agent-bridge-tools.spec`: … an overlay cannot see the page | Real browser | Proven for `const` and the two bare names. The test would also pass on the page thread, so it shows neither the worker nor a sandbox (C1) |
| 3 | Line order check, "PASS in the unit test" | `line-order.test` | Unit (jsdom) | Proven for the comparison. The rollback is untested |
| 4 | One request is one undo | `agent-bridge-tools.spec`, second test | Real browser | **Unproven.** Only back-to-back calls; fails with a 2s pause (R4) |
| 5 | Captions, "PASS in the unit test" | `caption-cues.test` | Unit (jsdom) | Proven for the builder. Through the bridge the reply is wrong (F3) |
| 6 | Core unit tests pass | Core suite | Node | Proven (count is now 7,184) |
| 7 | Web unit tests, 3,587 passed | Web suite | Unit (jsdom, Node) | Proven today at 3,626; the old count is history |
| 8 | Takes, grouping, transcript, 41 + 29 | core `takes`, `take-board` (41); web takes, transcript and panel files (29) | Node; unit (jsdom) | Proven, counts match |
| 9 | Agent bridge unit tests, 20 | Agent bridge suite | Node | Proven (now 21) |
| 10 | Headless Chrome: import, markers, MP4 with chapters | `export-queue.spec`: browser MP4 keeps ranged chapter titles; `markers.spec`: exports YouTube chapters | Real browser | Proven. These are upstream specs and my best match; the claim names no test |
| 11 | Scripted MCP client, **every tool**, undo, wrong token, second editor, tab closed | `agent-bridge.spec` | Real browser | **Unproven.** 9 of 32 tools are not called, and most edit verdicts may be anything. The undo, token, second editor and closed tab parts do run |
| 12 | Five-minute transcription, 156.6s, 15 lines, 75 takes | `speech-takes.spec` | Real browser, opt in | **Unproven.** Not run here, and the spec asserts none of those three numbers |
| 13 | Closed loop: Export `pass`, four named files | Only `export_versions` reply text | Real browser | **Unproven**, and R1 shows no files are delivered |

Other statements without a PASS label: "the production web build succeeds" is false now (H8); "Cobble Desktop can read" the hand-off file is not wired (G1); the GPL FFmpeg core and AGPL background-removal packages are absent from the lockfile and `node_modules` (checked by listing, no test); the closed-loop scores of 1 are not computed by `eval/drive.mjs`.

---

## 3. Security review

Read first, from the live sites: MCP [Streamable HTTP, 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http), [security best practices](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices), [local server security](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/local-server-security) (it says binding to 127.0.0.1 is not an authentication boundary), and Chrome's [Local Network Access](https://developer.chrome.com/blog/local-network-access) and [guide](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access).

### Network

| Question | Answer | Ran |
| --- | --- | --- |
| Companion bound only to localhost? | Yes. `127.0.0.1`; the machine's network address is refused. | N1 |
| `/mcp` checks `Origin` and `Host`? | Yes: foreign `Origin`, `null` and foreign `Host` get 403 even with the token. Any `localhost` port is allowed as an origin. | N2 |
| WebSocket checks them? | **No.** | N3, N4, B5, B6 |
| Could a web page talk to the bridge? | In Chrome 158 a public page cannot reach it until the person allows local network access (B4). After that, or from any local web page, it can open the socket but not pair without the token. A tool call over HTTP without the token does nothing (B7). | B4 to B7 |
| DNS rebinding against the bridge? | `/mcp` refuses it. The WebSocket accepts the rebound `Host`; the token still stands. | N2, N4 |
| Phone link? | Listens on all addresses (the phone needs that). `/session` is refused to other machines (L1) but open to any origin and any `Host` on this one (H1). | L1 to L3, P1, P2 |

To make Chrome treat a loopback test page as a public site, the tests use `--ip-address-space-overrides`, and grant the permission through CDP where "the person clicked Allow".

### Pairing (agent bridge)

| Question | Answer | Ran |
| --- | --- | --- |
| One-time? | No. It pairs again after a disconnect, and serves any number of HTTP clients. | N9, `pairing.test` |
| Expires? | No. It lasts until the page reloads or the person rotates it; the companion keeps accepting it. | N10 |
| In URLs? | No: none of 1,555 URLs. | B2 |
| In logs or the console? | Console: **yes**. Companion stdout and stderr: no. Process list: yes. | B1, N11, N12 |
| In git history? | Only test placeholders. Searched diffs since 1 November 2026, lockfiles excluded; no bare 48-character hex string. | `git log -p` search |
| Limit on wrong tokens? | None. | N5 to N7 |

The phone link's token: not one-time, no expiry, in the URL by design, printed to the terminal, no limit (L4, L5).

### Overlay worker

| Global | As a bare name | Through `self.` |
| --- | --- | --- |
| `fetch` | hidden | hidden, **back after `delete self.fetch`** |
| `XMLHttpRequest` | hidden | **reachable** |
| `WebSocket` | hidden | **reachable** |
| `importScripts` | **reachable** | **reachable** |
| `indexedDB` | **reachable** | **reachable** |
| `caches` | **reachable** | **reachable** |
| `BroadcastChannel` | **reachable** | **reachable** |
| nested `Worker` | **reachable** | **reachable** |
| `postMessage` to the page | **reachable** | **reachable** |
| `EventSource`, `WebTransport`, `FontFace`, `setInterval` | **reachable** | **reachable** |

This is the list the audit probed (S1), not every property of a worker. `document`, `window` and `localStorage` do not exist in a worker.

| Question | Answer | Ran |
| --- | --- | --- |
| Reach the network? | Yes. | S2 |
| Reach the project? | Yes, the saved copy: read, upload, delete. It can also message the editor page. Changing the **live** timeline was not shown and not tested further. | S3 to S5 |
| Hang the editor with a loop? | No. The frame is refused after about 1s and the editor kept responding. | S7 (pass) |
| A time limit? | One second per frame only. Work it leaves running continues. | S7, S8 |

The deploy headers (`apps/web/public/_headers`) set no Content-Security-Policy, so nothing else stops these requests.

### Disk

| Program | Writes | Ran |
| --- | --- | --- |
| Companion | No project data and no token. With an empty `HOME` and `TMPDIR`, the only files were the `tsx` compile cache and its socket under `$TMPDIR/tsx-<uid>/`. | N11 (pass), `lsof` |
| Phone link | No file writes in its source. | Source search only |
| Editor (browser) | Footage, autosaved project and other data in IndexedDB for its origin. | S3 inventory |
| `eval/drive.mjs` | `eval/runs/<round>/<shoot>/mcp.json` with the Bearer token, mode 644. | M5 |
| The agent's own client | Keeps the token in its config when set up as `DEMO.md` shows. | Read, not run |

---

## What to fix, in order

1. Remove free-form overlay code (C1, M3).
2. Phone link: lock `/session` to the editor, confirm imports, stop using `innerHTML` (H1, H2).
3. Fix the build (H8), then make export of versions honest (H4).
4. Prove the companion to the editor, and check `Origin` and `Host` on the socket (H3, M4).
5. Undo grouping, then versions (H7, H6).
6. Make `Done` mean the picture changed: overlays, opening line, new text tracks (H5, M1, M2).

## Not tested

- A real model: no prompt injection attempt, no first cut.
- Safari, Firefox, and the desktop app.
- The editor served from a public HTTPS origin, including what overlay code could do with that origin's own server.
- A real phone over Wi-Fi.
- The opt-in transcription spec (it downloads about 1.6 GB into a fresh profile).
- Whether overlay code can change the live project through the linked composition channel, or read saved API keys (they are encrypted; none existed in the test).
- Memory exhaustion by an overlay.
- The upstream OpenReel tests, one by one.
