# Prompt 17: the Script screen becomes a chat with a script beside it

Branch `script-v2` (from brand-v2), committed, not merged, not pushed. Decisions: [p17-decisions.md](p17-decisions.md). Shots: `reference/p17-shots/before` and `after`.

## Script screen on arrival (step 0)

Home → Plan a video landed on three columns at once: the chat ("Write with Claude" above "Claude", said twice), an empty Hook row, and a Script check panel saying "Nothing to check yet" over an empty Rules section. The header read "2.7 words a second, the usual rate" before a word was written. "Ready to film" was disabled but still tinted orange. There was no mic on the screen (the only dictation was the Web Speech API inside the phone AI sheet). At phone width the three columns stacked into a long page. The suite and the build passed on brand-v2's head.

## What changed

- **Shell.** Sidebar (Cobble, New video, Videos newest first with their stage, the current one highlighted, Home, the profile menu), open from 1200 px wide, an overlay on phones. The header has the title, "Script · N" when the dock is closed, a Chat/Doc toggle and undo/redo once there are lines, and "Ready to film" once every line has words. Layout is remembered per device (`cobble-script-view`).
- **Start.** "Tell me the idea" (Nunito), the sub line, a 96 px orange mic ("Tap and talk · tap again to stop"), "or type it" with one input, then "Paste a script I wrote" (a parse dialog) and "I've filmed already: add clips". No agent: "Write your script", "Connect Claude Code to get help writing", and an orange "Write it yourself" that opens Doc view with one empty Hook line. No dock, rows or check panel on the start.
- **Chat.** The editor's own agent panel, headerless: the person's words in a filled bubble on the right, Claude's as plain text, one composer with the mic, send, and the model and mode pickers, and the status line in its usual place. A tiny question is pinned above the composer with an orange dot.
- **Dock.** Hidden until there is a line, then it slides in at about 45%. Closed leaves "Script · 5"; full is Doc view. The Script and Shot list tabs (the Shot list only once there are shots), "about 16 s" from estimateLength, and each line shows its part, words and shot tag.
- **Doc view.** A 680 px page with the title, "about N s · N shots", an uppercase part label over each line and the shot tag under it. Cobble talks in margin cards beside the line (tiny questions, check notes), with Ask Cobble at the bottom right and the last reply above it. Switch with the toggle, the dock's expand and collapse buttons, or ⌘\ / Ctrl+\.
- **⌘K / Ctrl+K.** With words selected: a box under the line with "Ask about this…" and the chips Shorter, Punchier and Say it like me. The selection and its line go to the agent as context. A change comes back via script_suggest_line as old text struck through with the new beside it, plus Accept / Undo, never applied silently. With nothing selected the box opens centred. Escape closes it; ⌘K again sends. It is caught before the editor's search palette.
- **Gaps.** `[how many?]` tokens plus a `gaps` list on the line, shown as chips. Clicking one opens its question; answering fills it at once and reads naturally ("…was talking to users"). "Ready to film" turns into "1 gap left" and asks "Film anyway?" first. Gaps are taken out of everything spoken (cut builder, matcher, compare, word counts, checks), tested in core and in the e2e.
- **Checks.** No panel: an orange wavy underline and one note under the line ("About 3.5 s: long for a first line · Shorten it"), in the margin in Doc view. The fix link shows only with an agent.
- **Moved or removed.** ScriptCheckPanel and the Rules section are deleted. Rules, their source and the speaking rate moved to "Your style" (sidebar → profile menu → Your style). "Words a second" is gone from the header. The old real-script spec (questions as craft choices) is replaced.
- **Agent.** `ask_tiny_question` (≤10 words; 2–3 options of ≤5 words; optional lineId and gapId; one waiting at a time; at most 3 before the first draft) appears as "Asking you something". plan_set, plan_edit_line and plan_insert_line carry gaps, and plan_read lists open gaps. The playbook (AGENTS.md = skill/SKILL.md, and the screen's context): read_profile first, never invent facts (a gap plus a tiny question), big choices for craft only, every question through ask_tiny_question.
- **Voice.** Record with MediaRecorder, then `transcribeAudioBlob`: the same path clips use (the companion's whisper.cpp when ready, else the in-browser Whisper). The mic hides when the browser can't record.

## Real-agent proof (Claude Code, `claude-sonnet-5-5`, idea "a video about what I'd do differently after launching my app")

Every chip answer was the first one. Counted by hand: an invented fact is a past-tense claim about the person not in their words or answers.

| Round | Run 1 | Run 2 | Run 3 | Change after it |
|---|---|---|---|---|
| 1 | 2 questions, 1 invented ("it never felt ready") | 1 q, 3 invented ("waited for people to show up", "Nobody did", "I spent months building") | 2 q, 1 invented ("nobody was waiting for it") | rule names past-tense claims, 3 examples, read each line before plan_set |
| 2 | 0 tiny q (asked in chat text, no draft): FAIL | 2 q, 0 invented | 3 q, 0 invented | every question through ask_tiny_question |
| 3 (final) | **2 q, 0 invented** | **2 q, 0 invented** | **2 q, 1 borderline** | none (stopped here) |

The final round, trimmed (each run's 3 transcripts are in the scratchpad, outside the repo):
- Run 1. Q "What's the biggest thing you'd change?" [Launch sooner · Talk to users first · Market from day one] → Launch sooner. Draft with a gap on line 1. Q "Why did you wait to launch?" [Wanted it perfect · …] → line 1 "I held off launching because I wanted it perfect." 7 lines, about 25 s, 18 s to draft.
- Run 2. "Biggest thing you'd change?" → Launch sooner. "How long did you wait?" [Weeks · A few months · Over a year] → "I waited weeks before launching." 6 lines, 18 s.
- Run 3. → Launch earlier. "Why did you wait to launch?" → Not ready → "I held back because it wasn't ready." Borderline: "But waiting didn't make the app better. Real users did." That claims something happened that the person never said. 6 lines, 20 s.

In every final run, exactly one question was waiting at a time.

## Checks

- Unit tests PASS: web 3839, core 7494, agent-bridge 167. Includes plan-gaps (13), plan-build "gaps never reach the cut", plan-tools gaps (5) and script-view-store (7).
- i18n PASS: `check-i18n-keys`, plus plan-copy for all 6 locales.
- tsc PASS. `pnpm build` PASS.
- e2e PASS:
  - script-v2: no agent; stand-in agent; 20 of 20 on `--repeat-each=4` with cobble-script.
  - The same script-v2 against the production build under `wrangler pages dev`: PASS (local, no login).
  - cobble-script (rewritten for Doc view, margin notes and Your style).
  - cobble-plan-a11y: the 44 px rule caught 48 small targets on the new screen; all fixed.
  - cobble-journey, cobble-plan-flow and cobble-plan-a11y, rerun after the last CSS change: 9 passed, 2 skipped (opt-in).
  - script-shots after.
- A focus race ("Write it yourself" refocused the Hook 50 ms late) made cobble-script fail 1 in 3; fixed.

**NOT TESTED.**
- Real speech into the mic. Recording plus Whisper is the clips' path, but no fake-audio e2e was run.
- The Lighthouse score and the orange count of the new views (by eye: one solid orange per view, plus the path bar's current step as before).
- Windows Ctrl+\ and Ctrl+K: only ⌘ on macOS (the handlers accept either).
- brand-shots and journey-before (opt-in specs, skipped).

## Ten-line summary

1. Stopped with every part done, after about 1 h 15 min of a 6 h budget (16:45–18:00 NZDT); the goal's conditions are met.
2. The start: "Tell me the idea", a big orange mic, "or type it", Paste and Add clips. Voice records and transcribes on the clips' path (whisper.cpp or in-browser Whisper).
3. Chat view: sidebar, Claude-style chat, and a dock that slides in with the first line: closed ("Script · 5"), side (45%) or full.
4. Doc view: a 680 px page with margin cards and Ask Cobble. Switch with the toggle, expand/collapse or ⌘\; the view is remembered and new people start in Chat.
5. ⌘K works in both views, with or without a selection. Changes come back as struck-through suggested edits with Accept / Undo; Esc closes.
6. Tiny questions are pinned above the input in Chat and in the margin in Doc, one at a time. Gaps are chips that fill in naturally, "1 gap left" asks before filming, and gaps never reach the cut.
7. Sonnet, 3 runs × 3 rounds; after two tightenings the final round was 0, 0 and 1 borderline invented facts, with 2 tiny questions in every run.
8. Removed: the Script check panel, the Rules section and the header's words-a-second. Moved: rules and the rate to Your style; checks to a note under the line.
9. NOT TESTED: real speech into the mic, Lighthouse and the orange count of the new views, Windows keys.
10. First thing to try: Home → Plan a video with Claude Code connected, say an idea, answer two chips, press ⌘\.
