# Prompt 8 report

## State on arrival

Started 00:45 on 18 December, on `main` at 04e7e42f, with a clean tree.

- Unit suite PASS: web 3,645, core 7,190, desktop 873, bridge 44, and the smaller packages.
- Production build PASS.
- MCP browser tests PASS, 13 of 13 (`agent-bridge*`, `cobble-*` specs).
- `docs/reference/` has six screenshots. The ones I opened show an agent tool's demo and its setup docs, not a video editor, so the UI bar in Part 3 is the public pages of CapCut, Descript and Screen Studio.
- `eval/real/` does not exist.
- The speech model was cached only in the eval browser profile, under `127.0.0.1:5392`.

## Part 1: transcription

### What was failing, before any change

Eleven clips, all made from one known script by `eval/make-transcribe-set.mjs`, with every sentence's real start known. `eval/transcribe-run.mjs` drops each clip into the editor in real Chrome, one fresh browser per clip, and scores the words with `eval/transcribe-score.mjs`. The browser model was already cached, so download time is not counted.

| Clip | Length | Browser path (before) | Word errors | Start error, median / worst |
| --- | --- | --- | --- | --- |
| iPhone HEVC `.mov`, portrait | 36 s | 20.2 s | 0% | 0.01 / 0.02 s |
| iPhone H.264 `.mov` | 36 s | 19.3 s | 0% | 0.01 / 0.02 s |
| Screen recording, 2880×1800, 60 fps, British voice | 38 s | 19.6 s | 0% | 0.01 / 0.02 s |
| Portrait H.264 `.mp4` | 36 s | 22.3 s | 0% | 0.01 / 0.02 s |
| Variable frame rate | 36 s | 20.4 s | 0% | 0.01 / 0.02 s |
| Music under the voice | 36 s | 8.2 s | 1% | 0.36 / 0.43 s |
| 42 s of silence first | 77 s | 21.3 s | 0% | 0.01 / 0.02 s |
| Voice memo `.m4a` | 36 s | 24.3 s | 0% | 0.01 / 0.02 s |
| Five minutes | 296 s | 138.9 s | 0% | 0.01 / 0.02 s |
| No audio track | 12 s | **wrong message**: "The audio of this clip could not be decoded." | – | – |
| Thirty minutes | 29.5 min | **tab crashed, 3 of 3 runs**, and took every later clip in that tab down with it | – | – |

Causes, found before fixing:
1. **30 minutes: 3.2 GB.** The whole file goes into ffmpeg.wasm's memory and comes out as 48 kHz stereo float WAV (about 680 MB for 30 minutes). That is decoded again into an AudioBuffer, then copied to 16 kHz: 3.2 GB of tab memory for this one clip (measured in real Chrome). Correction: the crash in the table above came from my harness, which handed the 122 MB file over through Playwright's `route.fulfill`. Picked through a file input, as a person does, the old route did not crash here; it used 3.2 GB, which a smaller Mac would not have.
2. **No audio track** is reported as a decoding failure, with no next step.
3. **Every clip reloads the 1.6 GB model.** A new worker is made for each clip and closed after it, so a 36 s clip takes about 20 s, mostly loading.
4. **Each pause costs a full model run.** Speech is split by loudness, and each span is run on its own. That is why music under the voice (one long span) was faster but looser.
5. **Speed, settled:** 138.9 s for 296 s of footage is 0.47 s per second of footage, 2.1× faster than real time. Prompt 7's 156.6 s for five minutes was right; "about 2 s per 1 s" was wrong (it was the inverse).
6. **The model downloaded again on each new address.** `pnpm cobble` already keeps one port in `.cobble/config.json`, but every eval run used a new port. The companion engine below keeps its model in one place on disk, so the address no longer matters.

### The companion engine

whisper.cpp 1.9.6 (MIT), built on this Mac with Metal in 23 s, and Whisper Large V3 Turbo quantised to 5 bits (547 MB, MIT weights) in `.cobble/models/`. On the five-minute clip, run directly:

| Settings | Time | Word errors | Start error, median / worst | Notes |
| --- | --- | --- | --- | --- |
| defaults | 27.8 s (while tests ran) | – | – | invented repeated lines ("the sound was the noise") |
| `--vad` | 10.5 s | 1.9% | 38.9 s | voice detection leaves word times in the shortened audio's clock: unusable |
| `-mc 0` | 11.1 s | 0% | 0.45 / 1.56 s | no invented lines; segment times only |
| `-mc 0 -nfa -dtw large.v3.turbo` | **12.7 s** | **0%** | 0.14 / 0.31 s | DTW needs flash attention off, or it is silently skipped |

DTW starts are always late, by 0.07 to 0.31 s, which would clip a first syllable at a cut. That is fixed below.

Two fixes on top of the engine, both in `packages/agent-bridge/src/word-onsets.ts`:
- **Starts snapped to the sound:** each word's start moves back to where its sound begins. Five minutes: 0.14 / 0.31 s became 0.01 / 0.01 s.
- **Invented words dropped:** over 42 s of silence the engine wrote "Thank you." A word with no sound under it is now dropped.

The engine alone, every clip (`eval/transcribe-engine.ts`), on a machine also running three subagents:

| Clip | Engine | Word errors | Start error, median / worst |
| --- | --- | --- | --- |
| Each 36–38 s clip (HEVC, H.264, screen, portrait, variable frame rate, voice memo) | 3.2–3.7 s | 0% | 0.01 / 0.01 s |
| Music under the voice | 3.3 s | 0% | 0.16 / 0.30 s (music fills the pauses, so there is no quiet to snap to) |
| 42 s of silence first | 4.6 s | 0% after the fix (2.9% before) | 0.01 / 0.45 s |
| Five minutes | 17.7 s (12.7 s on an idle machine) | 0% | 0.00 / 0.01 s |
| Thirty minutes | 99.8 s | 0% | 0.00 / 0.01 s |
| No audio track | refused before the engine: no sound | – | – |

### Proof, in real Chrome, after the fixes

Every clip is picked through a file input, as a person picks it, and transcribed by the editor with the engine it chooses itself (`eval/transcribe-run.mjs --engine auto`). It is checked against the known script.

| Clip | Companion (whisper.cpp, Metal) | Browser (fallback) | Word errors (companion / browser) |
| --- | --- | --- | --- |
| iPhone HEVC `.mov` | 3.4 s | 30.5 s | 0% / 0% |
| iPhone H.264 `.mov` | 3.3 s | 27.5 s | 0% / 0% |
| Screen recording | 4.1 s | 20.4 s | 0% / 0% |
| Portrait `.mp4` | 3.5 s | 21.7 s | 0% / 0% |
| Variable frame rate | 3.5 s | 30.8 s | 0% / 0% |
| Music under the voice | 2.9 s | 9.4 s | 0% / 1% |
| 42 s of silence first | 5.1 s | 19.6 s | 1% / 0% |
| Voice memo `.m4a` | 2.7 s | 24.1 s | 0% / 0% |
| Five minutes | **18.3 s** | 127.4 s | 0.1% / 0% |
| Thirty minutes | **92.7 s** | 838 s (no crash; tab memory steady) | 0% / 0% |
| No audio track | "This clip has no sound, so there is nothing to transcribe." | same | – |

Start error against the script: 0.01 s median on every clip except music under the voice (0.16 s companion, 0.38 s browser).

The proof found two more faults, both fixed:
- **`.m4a` refused.** Picked from disk, macOS calls it `audio/x-m4a`, which the importer did not accept. My earlier harness had forced a type and hidden this.
- **Music clip, 82% word errors on the companion.** The invented-word filter compared speech with the clip's quiet floor, which under music is the music. It now drops only words over true silence (below −45 dBFS).

The browser engine also improved, because the model now loads once and stays (36 s clips: about 20–30 s, mostly the first load). Five minutes takes 127 s. The speed target (under 60 s for five minutes) is met by the companion only: 12.7 to 18.3 s, depending on what else the Mac is doing.

## Part 2: the agent inside the editor

There is now an agent panel in the editor with a chat box. The companion starts the person's own installed Claude Code (`claude -p`, stream-json) for each request. The run's settings:
- connected back to the bridge through a temporary MCP config readable only by the person;
- limited to Cobble's tools, with built-in tools such as Bash off;
- the mode's instructions and the playbook appended.

Cobble never reads a login: it is signed in only if `claude auth status --json` says `loggedIn`. If the CLI is missing or signed out, the panel gives the exact commands. Codex is detected the same way, but it is not installed here. The terminal works as before.

**Modes, enforced in the bridge** (`relay.ts`), for panel runs and terminal agents alike:
- **Ask:** every tool that is not read-only is refused with "Ask mode: this would change the edit, so it was not done. Switch to Agent or Plan."
- **Plan:** edits are refused the same way. `propose_plan` shows numbered steps in the request card. **Apply plan** runs them as one undo step, optionally in a new version.
- **Agent:** edits directly.

The mode returns to Agent when the editor tab goes away.

Each request is a card. It shows the request, live status in plain words with elapsed time, what changed, Undo, and a one-line result with details. Stop, Retry and Continue (which resumes the session) are on the card.

| Proof | Result |
| --- | --- |
| Browser test with a stand-in CLI that calls the real connector (`e2e/cobble-agent-panel.spec.ts`) | PASS. Ask refuses an edit and nothing changes. Plan changes nothing until Apply, then Apply is exactly one undo step. Agent edits. Stop ends a run, and the clock keeps ticking. |
| Real headless Claude Code 2.1.336, sample shoot, Ask | PASS. Told to cut anyway, it called the cut tool and the bridge refused with the plain reason. No change, no undo step. |
| Real, Plan, then Apply | PASS. A four-step plan; the project was unchanged until Apply. Apply cut 0.94 s and added captions in exactly one undo step, and one Undo restored it. |
| Real, Agent | PASS. It cut the first half second and checked frames. One undo step. |
| "Apply in a new version" end to end | NOT TESTED (unit tests only). |
| Codex | NOT TESTED (not installed). |
