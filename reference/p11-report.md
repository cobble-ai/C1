# Prompt 11 report: the plan reaches the edit

Script → plan → clips matched → a cut built from it → the cut checked against it. Started 10:07 NZDT; stopped at 16:10, every part finished. Every decision is one line in `p11-decisions.md`. No footage, frame, transcript or matched text is in the repo; the one real export is only in `~/Movies/Prelaunch/_cobble-test/`.

## State on arrival (Step 0)

- Unit suites PASS after one stale test was fixed (the i18n test used a key prompt 10 removed): web 3881, core 7265, desktop 873, agent-bridge 126, the rest green. Production build PASS (20 s).
- Left, NOT TESTED: the 7 Electron onboarding tests (they drive the onboarding screen prompt 10 removed), and three older e2e specs that look for controls the Cobble layout no longer has (`editor-theme`, `workspaces`, `project-grid-smart-bins`).
- Already there: hash router, Home with "start from footage", auto-transcription with word times, crop and transforms, the style's longest pause, `remove_silence`, the agent panel with enforced modes, tool coverage checks, generated eval shoots, 6 locales.
- Not there: any plan object, a paste parser, clip kinds (Talking / B-roll / Screen), matching lines to clips, layouts, a cut built from a script, a check of the cut against it. Face detection exists only for multicam and downloads a model, so it is not used.

## What was built (one commit per part on main)

1. **The plan object.** `Project.videoPlan` (schema 1, migrated on load): lines, layouts, matches, questions, auto-changes, clip kinds. Edited only through `plan/*` actions, each one undo step; a clip carries its line in `metadata.planLineId`. 22 tests.
2. **Paste parser and Cobble format.** Tables, numbered or labelled lists, sections, layout words, a 104-word "Use with Claude or ChatGPT" instruction and a `COBBLE PLAN` block. 22 fixtures pass 100%. Real headless Claude answered 3 of 3 scripts with a block that parsed with nothing unsure; ChatGPT NOT TESTED (no CLI here).
3. **Script screen.** A doc of lines with layouts, roles, rules, length and a shot checklist; the chat beside it writes through 11 plan tools and never overwrites the person's line without a Yes.
4. **New video.** Clips and plan on one screen: kinds that can be changed, transcription progress, broken files with the reason, Paste / My script / No plan. Continue saves plan and kinds as one undo step; with no plan the plan view drafts one.
5. **Matching.** Word alignment per attempt, last complete clean attempt wins, "Pick one" only when Cobble's rules disagree, Missing below 60%. Pictures by agent description, then shot note, then file name.
6. **Building the cut.** `build_cut_from_plan` / `build_cut_for_line` / `apply_layout`: each line trimmed to its words, long pauses cut, its layout, captions in the style; questions with the recommended option in use; every change nobody asked for listed.
7. **The editor beside the plan.** A Plan tab with a mark per line, a plan row over the tracks that follows hand edits, "Check against plan" with the open count.
8. **The plan check.** Missing, layout differs, different clip, text not heard, order differs, open questions and Cobble's changes; Keep the cut / Use the plan (re-cuts that line only); a line in the export dialog that never blocks; the read-only `plan_check` tool.
9. **Copy, keyboard, contrast.** No "takes", no exclamation marks, every error ends with what to do; 44 px targets (two recorded exceptions); keyboard walk of every screen; all 23 text pairs at 4.5:1 or better (lowest 4.96).
10. **End to end.** The whole flow in a real browser on the generated shoot, from a paste and from the Script screen (`cobble-plan-flow.spec.ts`), once more with on-device whisper.cpp, and with the real headless Claude Code (`real-plan-agent.spec.ts`); plus the real-footage run below. A follow-up: a file named B-roll is no longer tagged Screen.

## Numbers

- **Matching.** Generated plan shoot 6 of 6 (with manifest words and with whisper.cpp); eval shoots scripted-desk 3/3, retakes 3/3, kettle 2/3. Real footage (6-line plan, 12 Prelaunch files): 3 matched, 1 pick one, 2 missing; the 2 missing lines' clips (C299, C307) are not in the folder. Cobble's picks agree with the brief on 4 of 4 named lines.
- **Layouts by pixels.** 9:16 (1080×1920 export): face-close, face-full, face-top-screen-bottom (stacked), screen-only, broll-over-voice, each frame about 99% the right source. 16:9 (1920×1080 export, Part 10): face-close, face-full, face-top-screen-bottom (side by side), broll-over-voice. Custom is not built by design (speech only, with a note).
- **Real footage, whole flow** (`real-plan-footage.spec.ts`, a throwaway profile): import 8.5 s, paste parsed to 6 lines, Continue → plan view → Make the cut → 1 question → Open the cut in **6.7 s**, 4 of 6 lines in the cut, 4 auto-changes, plan check "3 of 6 lines match. 3 need a look, and Cobble made 4 changes you didn't ask for." (1 layout, 2 missing), export 1080×1920 in 4.3 s, 0 page errors.
- **Scripting with the agent.** Real Claude (Sonnet 5.5): 1 question (3 hook buttons), a 6-line draft on screen 13.7 s after the tap (19.8 s after the first message); the line typed by hand was not overwritten.
- **Whole flow, generated shoot.** Continue → "Open the cut" 1.8 s in all three runs (machine time with instant clicks). Plan view showed the key exactly (4 matched, 1 pick one, 1 missing, pictures matched, the unused clip unused); the export heard the lines in plan order without the missing one.
- **Agent flow, real Claude (Opus 5.5).** "Write me a script…" 31 s, 17 tool calls, 3 questions as buttons, 7 lines; "Make the cut" 13 s, 7 calls, 7 of 7 lines; "What doesn't match my plan?" 4 s, 1 call. Context 70k of 1M at the end.

## Findings and what is left

- A brief's annotated audio section pasted verbatim parses to 12 lines with 11 unsure items: the parser reads the plan, not a brief. A clean numbered list parses fine.
- Two kind rules exist (New video's `classifyClip` and the matcher's `detectClipKind`); the stored tag wins. Fold them into one.
- Speech is searched in every clip with words, because real clips with one line in a long take were tagged B-roll by the 30% rule.
- The face position is assumed (upper third) and listed as an auto-change on every face line; a fresh build therefore shows open items until marked Fine.
- "Add a clip" on a missing line is two undo steps; "order differs" has only Keep the cut.
- On the generated shoot the cut asked no question: the matcher gives each picture exactly its line's length, so "Which part?" appears only when a cut pause makes the line shorter. Whether a picture should run long and let the cut ask is a design call, left for you.
- The full e2e set (618) cannot finish in 2 hours on this machine under load; it needs a quiet run or sharding.
- Core warning sentences and the parser's unsure lines are English in every language.
- Left out: voice input on Script, "Open on phone" (phone-link carries no pages), auto trial reels from hooks. `create_trial_set` could take the plan's hook options later as its hook variable, one version per option.

## NOT TESTED

- ChatGPT's answer to the "Use with Claude or ChatGPT" instruction (no ChatGPT CLI here).
- The full e2e set: stopped at its 2-hour limit at 459 of 618 (196 passed, 226 failed, 37 skipped). All 68 Cobble specs pass on main (one only alone, under load). 106 of the failures were re-run on the commit before this prompt: none is new. The other 120 were not compared, and 159 tests never ran.
- The 7 Electron onboarding tests and three older e2e specs (Step 0).
- Real footage with in-browser Whisper: the run adopted the whisper.cpp words made on this machine. Clips C299 and C307 were not in the folder, so those two lines could not be matched.
- "Something else" on a cut question and "Improve the draft" with a real agent; voice input; "Open on phone"; the UI-like frame rule on real screen recordings; the 30% Talking rule and face position on footage other than the Prelaunch shoot.

## Summary

1. Stopped because every part was finished; ran 10:07 to 16:10 NZDT, 6 h 3 min of the 8-hour budget.
2. Existed: router, Home, transcription with word times, crop, pause cutting, the agent panel with modes. Built: the plan object, parser, Script, New video, matcher, cut builder, editor plan view, plan check, a11y pass, e2e.
3. Parser: 22 of 22 fixtures (100%); a brief's annotated audio section pasted whole still comes out as 12 lines with 11 unsure items.
4. Matching: generated shoot 6/6, eval shoots 6/6 (kettle 2/3 outside the bar), real footage 3 matched + 1 pick one of the 4 filmed lines in the folder, picks 4/4 with the brief.
5. Layouts by pixels: 9:16 face-close, face-full, split, screen-only, B-roll over voice; 16:9 face-close, face-full, split side by side, B-roll over voice.
6. Scripting by hand PASS; with the agent 1 question and a draft in 13.7 s (Sonnet), 3 questions and 31 s (Opus).
7. Plan check proven by test: missing, layout differs, different clip, text not heard, order differs, open questions, Cobble's changes.
8. Full e2e flow PASS (paste, script, on-device, real agent, real footage); Continue to the cut 1.8 s generated, 6.7 s real footage.
9. NOT TESTED: ChatGPT, 279 of the full e2e set (120 failures not compared, 159 never ran), the Electron onboarding tests, in-browser Whisper on real footage, voice input, Open on phone.
10. Try first: Home → New video with your Prelaunch clips, paste the six-line plan, Continue, Make the cut, then "Check against plan".

