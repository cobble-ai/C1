# Prompt 8 report

Started 00:45 on 18 December from `main` at 04e7e42f, clean. On arrival the unit suite, build and 13 MCP browser tests all passed, and `eval/real/` did not exist. Details of each fault and measurement are in the commit messages.

## Part 1: transcription

Before any change, I ran eleven clips from one known script through the editor in real Chrome (`eval/transcribe-run.mjs`):
- **Five minutes:** 139 s on the browser path. That is 0.47 s per second of footage; prompt 7's "2 s per 1 s" was the inverse.
- **No audio track:** said "could not be decoded".
- **Thirty minutes:** held 3.2 GB of tab memory (48 kHz float WAV, decoded twice). An earlier "crash" was my harness, not the editor.
- **Every clip:** reloaded the 1.6 GB model.

**Fixes:**
- **Companion engine:** whisper.cpp 1.9.6 (MIT) built with Metal, plus Large V3 Turbo q5 (547 MB) in `.cobble/models/`, served by the companion at `/speech`. The editor uses it when present and falls back to the browser.
- **Engine settings:** `-mc 0 -nfa -dtw` (DTW is silently skipped without `-nfa`). `--vad` broke word times, so it is not used.
- **Word starts:** snapped to the sound. DTW starts were 0.07–0.31 s late and are now 0.01 s.
- **Word ends:** snapped too. They ran a median 0.32 s into the following silence (found in Part 4).
- **Invented words:** dropped over true silence (below −45 dBFS), e.g. "Thank you." over 42 s of nothing.
- **Folded retakes:** stretches of speech the first pass left without words are read again on their own (found in Part 4).
- **Browser path:** decodes at 16 kHz while streaming, keeps one model loaded, and checks for an audio track first.
- **Editor:** progress with an estimate, retry for one clip, plain errors, and `.m4a` accepted (macOS calls it `audio/x-m4a`).

| Clip (picked through a file input, real Chrome) | Companion | Browser | Word errors |
| --- | --- | --- | --- |
| Six 36–38 s clips: HEVC, H.264, screen, portrait, VFR, `.m4a` | 2.7–4.1 s | 20–31 s | 0% |
| Music under the voice | 2.9 s | 9.4 s | 0% / 1% |
| 42 s of silence first | 5.1 s | 19.6 s | 1% / 0% |
| Five minutes | 13–18 s | 127 s | 0% |
| Thirty minutes | 93 s | 838 s, steady memory | 0% |
| No audio track | "This clip has no sound, so there is nothing to transcribe." | same | – |

Starts are within 0.01 s of the script, except under music (0.16 s).

## Part 2: the agent inside the editor

The editor has an agent panel. For each request, the companion runs the person's own Claude Code (`claude -p`, stream-json) connected back to the bridge, with only Cobble's tools.
- Sign-in is read only from `claude auth status`; Cobble never reads a login.
- Each request is a card with live status, what changed, Undo, Stop, Retry and Continue.
- **Modes are enforced in the bridge** (`relay.ts`), for the panel and terminal agents alike:
  - **Ask** refuses every edit with a plain reason.
  - **Plan** refuses edits and shows `propose_plan` steps; Apply runs them as one undo step.
  - **Agent** edits.
- The mode returns to Agent when the editor tab closes.

| Proof | Result |
| --- | --- |
| Browser test with a stand-in CLI and the real connector | PASS |
| Real headless Claude Code on the sample: Ask (told to cut anyway) | PASS. Refused, no change. |
| Real: Plan, then Apply | PASS. Nothing changed until Apply, which was one undo step. |
| Real: Agent | PASS |
| Apply in a new version, end to end; Codex (not installed) | NOT TESTED |

## Part 3: the editor's look and depth

Shots at 1440×900 are in `docs/ui/p8/before/` and `after/`. **Look first at `after/02b-footage-panel.png`, then `04-inspector-clip.png`.**
- **Footage panel** replaces Takes. Each line shows its clips, with the chosen one marked. A clip plays on hover and is used on click. No user-visible text says "takes".
- **Inspectors** for a clip (trim, speed, volume, fades), a caption, a motion graphic and a version. Each control has an agent tool; `edit_fades` and caption position are new. Tool coverage is 47 of 47.
- **Timeline:** Caption and Motion lanes, and zoom to fit on open. It never overrides a zoom the person chose.
- **Look:** one token set (`cobble-ui.css`) and Lucide icons.
- **Fixed from my review of the first after-shots:**
  - Captions were truncated to "T..".
  - Fades were hidden under the agent panel.
  - Undo was not a button.
  - An unlabelled checkbox.
  - Variation buttons were misaligned.
- **Strings:** every Cobble string now goes through `t()`. `check-i18n-keys --ui` had 218 failures on arrival and now passes.

## Part 4: home, listening, and a scored round

**First run.** Three steps, each ticking itself:
1. Connect your agent.
2. Open the sample.
3. Make a first cut (an agent edit to the footage, or `mark_first_cut`).

It never returns once all three are done. The projects page now sorts by last opened. `e2e/cobble-first-run.spec.ts` PASS.

**Listen** (`eval/listen.mjs`, in a browser test). On an exported cut with three cuts: no clicks, no gaps, no doubled audio (correlation 0.99–1, gain 1.0), and 0 ms audio-to-video lag. PASS. The 4 ms fades at each cut are new; with them off there is a click at 4.74 s.

**Scored round.** All four shoots, kettle as holdout, seven prompts each through real headless Claude Code, transcribed by the companion:

| Shoot | Prompt 6 | Prompt 8 | Transcription |
| --- | --- | --- | --- |
| retakes | 0.80 | **1.00** | 1,191 s → 53 s |
| scripted-desk | 1.00 | 1.00 | 691 s → 8 s |
| unscripted-walk | 0.90 | **1.00** | 709 s → 7 s |
| kettle (holdout) | 0.93 | 0.93 | 470 s → 2 s |

The first two rounds found three faults, all fixed before this one:
1. **Version prompts were refused.** The loop's hand-written tool list lacked prompt 7's tools; it now reads `tools.ts`.
2. **Cuts kept dead air:** the late word ends from Part 1.
3. **Retakes were folded.** Whisper folds a repeated attempt into the one before it within its 30 s window, so the cut stitched a false start onto half an attempt.
   - The second pass reads again only bare stretches. Retakes now has all 12 attempts at their real starts, and clean five-minute speech re-reads nothing.
   - Reading every stretch alone was 8× slower, and a shorter encode window made whisper invent repeats.
   - The test set reads each sentence once, so it could not catch this.

From about 03:50 the GPU ran about 3× slower on identical input, so the later timings are not comparable with Part 1's.

## Part 5: find my style

Drop one to three finished videos into **Style**. Cobble measures, in the browser:
- caption look and words per caption;
- pace (average pause, cuts a minute);
- how the video opens;
- B-roll density.

It saves a named style in plain words, with each value editable and marked as measured or assumed. The first cut follows it. **Refine my style** takes in hand edits since the first cut and shows what changed. There are four new tools: `read_style`, `apply_style`, `update_style` and `mark_first_cut`.

Two styles were applied to each of retakes and kettle (`e2e/cobble-style.spec.ts`). PASS: the cuts differ in exactly the styles' values, with the same footage kept. Overlay use is reported as "not detected" rather than guessed.

## Not tonight

- **Meta posting.** It needs a developer app, review and tokens, and there is a no-posting rule.
- **Inspiration suggestions.** There is no data source.
- **Phone import.** It is still off.
- **Accounts.** No accounts is a rule.

## NOT TESTED

- Apply in a new version, end to end.
- Codex.
- The first run with a real agent under `pnpm cobble` (the test uses a stand-in connector).
- The final two-pass engine on the whole eleven-clip set; it was checked on retakes and five minutes.
- Translations into cs, fr, tr, vi and zh-CN.

## Risks

- `/speech` takes no pairing token (Loopback, Host and Origin checks only).
- Footage with many retakes pays about 1–2 s per re-read stretch.
- The Whisper weights' MIT licence comes from the model card.
- Three tests time out at 5 s under heavy load and pass alone.

## Summary

1. Stopped with every part finished. Ran 00:45–09:30, about 3 h 40 min of it working; the 5-hour limit passed during a pause (04:05–09:08), after which I only finished work in flight.
2. Transcription: the 3.2 GB decode, the no-audio message, the model reloads, `.m4a`, late starts and ends, invented words and folded retakes are fixed. Five minutes: companion 13–18 s, browser 127 s. Thirty minutes: 93 s and 838 s.
3. Agent panel and modes: PASS with real Claude Code in Ask, Plan with Apply, and Agent. Apply in a new version and Codex: NOT TESTED.
4. UI: Footage panel, inspectors, Caption and Motion lanes, zoom to fit, tokens, all strings translated. Look first at `docs/ui/p8/after/02b-footage-panel.png`.
5. First-cut scores, prompt 6 → 8: retakes 0.80 → 1.00, scripted-desk 1.00 → 1.00, unscripted-walk 0.90 → 1.00, kettle (holdout) 0.93 → 0.93.
6. Style: done. Two styles on two shoots differ in exactly their values.
7. Skipped by plan: Meta posting, inspiration, phone import, accounts (reasons above).
8. NOT TESTED: Apply in a new version, Codex, the first run with a real agent, the two-pass engine on the full clip set, translations.
9. Risks: `/speech` has no token; retakes cost a second pass; the weight licence is from the model card; three tests time out under load.
10. Try by hand: `pnpm cobble`, drop a clip where you say one line twice, and check the Footage panel shows both clips and picks the last.
