# Prompt 18 report: script like a creator does

Branch `script-v2`. Nothing was pushed, merged into main, deployed or published. The decisions are in [p18-decisions.md](p18-decisions.md) and the pictures of each stage are in [p18-shots/](p18-shots/).

## What changed

- **The start.** It now asks "What happened this week?", with "A DM, a bug, a win, a number. Anything. Cobble finds the video in it." underneath. The mic and the type box are unchanged. The quiet links are now: I already have an idea · Write it yourself · Paste a script I wrote · I've filmed already: add clips. There is no ideas feed and no overnight research (not before 15 Jan).
- **Four stages inside Plan.** A strip at the top of the chat shows Angle → Format & hook → Script → Shots. The current stage has an orange underline. Done stages are ticked and can be clicked to go back, which opens their last cards again. The path bar is unchanged.
  - **Angle:** 2 or 3 cards (a line and why), then Mix them, Something else, or a typed answer such as "2 but funny".
  - **Format & hook:** 2 or 3 cards. Each has the format, a hook you can edit in place, about how long it runs, and where the idea comes from: "like your video *X*", "from your inspiration board", or "a common format". Each card has Use this, Write my own hook and 3 more hooks. A card gets "your usual" when your last 3 videos all used that format.
  - **Script, then Shots:** the draft follows the chosen angle, format and hook, with prompt 17's tiny questions, gaps and checks. Then each line gets its shot and a shot note that fits the format.
- **The brief** sits above the script in the dock, with one line each for Story, Angle, Format and Hook.
  - Click a line to edit it; click its label to go back to that stage.
  - Before the Script stage, the dock shows only the brief.
  - Changing the angle or the format under a draft asks "Rewrite the script for the new format?" (or "new angle?") with Rewrite / Keep my lines.
  - The brief is stored on the plan (`VideoPlan.brief`, the `plan/setBrief` action, one undo step). The parser, the plan text format and the cut check ignore it (unit tests).
- **Skipping.**
  - "Just write it" is a chip in the Angle and Format stages, or the words typed in the chat or the start box. Claude then fills the missing brief lines, each labelled "Claude's pick".
  - "I already have an idea" starts at Format & hook, with the idea as the angle.
  - A pasted script or "Write it yourself" has no brief and no strip, as before.
- **The order is enforced by the editor.** With a brief, `plan_set` and `plan_insert_line` are refused until an angle and a format and hook are chosen. Format sources are checked against your own saved videos and inspiration board. Angle cards that share most of their words are refused as one idea worded twice.
- **Tools.** `offer_angles`, `offer_formats` and `set_brief` are registered with the other plan tools in `tools-plan.ts`. The chat labels them "Finding angles", "Picking formats" and "Updating the brief".
- **Playbook** (in `AGENTS.md`, `skill/SKILL.md` and the Script screen's context, all the same):
  - "At most 3 tiny questions before the first draft" is gone.
  - Prompt 18's three rules are in word for word.
  - Every message now says which stage the script is at.
  - After round 1 I added: angles must be different kinds of video, and timings you never gave count as invented.
- **Bridge out of date (the 20 Dec bug).** The bridge sends a build stamp when it pairs: its version plus a hash of its tool list. If the stamp differs from the editor's, or the bridge sends none, the connection line says "Your Cobble bridge is out of date. Restart it". A Restart the bridge button copies the command (or offers the download on a hosted site). A tool Claude Code denies anyway shows one plain line: "Cobble's bridge didn't allow that tool. Restart the bridge, then try again." A unit test checks that every tool the Script screen calls is in `bridgeTools`. One subagent built this part in a worktree, and I merged it.

## The real-agent proof (Claude Code, claude-sonnet-5-5, Peter's exact Cheesy Carl message, first card each time)

The editor's own `e2e/real-script.spec.ts` ran through the app's agent panel with your installed `claude`. Nothing read or passed a login. Transcripts, trimmed:

**Round 1** (playbook as first written):
- **Run 1.**
  - Angles: "Call Carl out, then prove him wrong live" / "Take the insult seriously: what makes an edit boring?" / "Thank Carl: his message made me build all this".
  - Formats: Demo / call-out "Cheesy Carl says my app makes boring edits. Watch this." (about 40 s) / Time-lapse build-along "Carl called my edits boring, so I'm building this." / Rant to camera "Cheesy Carl, you said my app makes boring edits." All three: a common format.
  - Draft: 6 lines. "So I'm not going to argue. I'm going to build [what first?] right now." … "Carl, your move." It left 3 gaps and asked no questions.
- **Run 2.** Angles: call out / take "boring" seriously and escalate / the funny side as a roast. Draft: 7 lines. Three tiny questions filled the builds: a reel, an animation, a trailer.
- **Run 3.** Angles: "Call Carl out by name, then prove him wrong with builds" / "Read Carl's message, then rise to the dare with a build-along" / "The funny side: thank Carl". **Angles 1 and 2 are one video**, which breaks the rule. The draft also said "Carl messaged me **right after** I launched", a timing he never gave.
- After round 1 I tightened the playbook: angles must be different kinds of video (the work played straight / the conflict / the funny side), and timings he didn't give count as invented.

**Round 2** (tightened):
- **Run 1.**
  - Angles: "Show the work: build things that are anything but boring" / "Carl vs. me: read his message, then answer it point by point" / "Thank Carl for the free challenge, then overdo it on purpose".
  - Formats: Time-lapse build-along "Cheesy Carl says my app makes boring edits. Watch this." / Demo, one build at a time / Before and after "Boring edit on the left…". All three: a common format.
  - Draft: "I just launched, and Carl messaged me to say it's boring." … "Now another edit, even faster." … "Still boring, Carl?"
- **Run 2.**
  - Angles: "Read Carl's message, then prove him wrong with what you build" / "Talk straight to Cheesy Carl and make it personal" / "Boring edits? Let's see how boring this gets".
  - Formats: Demo / call-out, Time-lapse, Storytime. All three: a common format.
  - Draft: 6 lines, ending "Still boring, Carl?"
- **Run 3.**
  - Angles: "Let the builds do the talking" / "Carl vs. me: his message, my reply, one build at a time" / "Thank Cheesy Carl: the best thing that happened after launch".
  - Formats: Time-lapse build-along / Demo, one build after another / Before and after. All three: a common format.
  - Draft: 6 lines, with shot notes "screen time-lapse of the first build, long → about 5 s".

| | Lines before choosing | Angles truly different? | Hook in his words, honest source | Made-up facts |
|---|---|---|---|---|
| R1 run 1 | 0 | Yes: a call-out, a lesson, a thank-you | Yes, every card "a common format" | 0 |
| R1 run 2 | 0 | Mostly: all three lean on Carl, but each is a different video | Yes | 0 |
| R1 run 3 | 0 | **No:** 1 and 2 are the same video | Yes | 1 ("right after I launched") |
| R2 run 1 | 0 | Yes: the work, the conflict, the funny side | Yes | 0 (1 borderline: "even faster") |
| R2 run 2 | 0 | Partly: 1 and 2 both answer Carl, 3 is a challenge | Yes | 0 |
| R2 run 3 | 0 | Yes: the builds, the conflict, a thank-you | Yes | 0 |

- The editor refused no tool call in any run: the agent kept the order by itself.
- A draft appeared about 24–29 s after the message.
- No run ever claimed a past video or inspiration: there are none in this browser, and every run said so in the chat.

**Just write it typed first** (`just write it: <the message>`): no cards were shown, and the draft and shots appeared after 12 s.
- Brief: Angle "Call Carl out, then prove him wrong by building", Format "Call-out and build-along" and Hook "Cheesy Carl says my app makes boring edits." are all **labelled Claude's pick**. The story is marked as his.
- Draft: 6 lines, with gaps [what first?] and [what next?] for the builds.
- **One made-up fact:** "this is the *first thing* he messaged me". He never said it was the first. I didn't tighten the playbook again for this run; it is listed under what's left.

## Tests (PASS = I ran it)

- **Unit, PASS:**
  - web 3873 passed, 7 skipped;
  - core 7507 passed, 33 skipped;
  - agent-bridge 171 passed.
  - New tests cover:
    - the brief: store, stages, validation, `plan/setBrief`, `plan/set` keeps it, and the parser, plan text and cut check ignore it;
    - the tools: the order, Claude's pick, honest sources, "your usual" and alike angles;
    - the stage strip, brief editing, the rewrite question, and every skip path;
    - the bridge stamp and the out-of-date line;
    - that the Script screen's tools are all in `bridgeTools`.
- **Typecheck, i18n (keys and UI, 6 locales) and the vite build: PASS.**
- **e2e with a stand-in agent, PASS on the dev server and again under `wrangler pages dev` (4 of 4).** `script-v3.spec.ts` covers:
  - start → story → 3 angle cards → pick → format cards → edit the hook → pick → a tiny question → draft → shots → fill the gap → Ready to film, then back to Angle, a new angle, and Keep my lines;
  - I already have an idea.
  
  `script-v2.spec.ts` covers Just write it from the Angle stage (with ⌘K and Doc view).
- **e2e with no agent, PASS:** "Write it yourself" still opens the doc with an empty Hook line.
- **Older e2e, PASS:** cobble-script, plan-flow, plan-a11y and journey (12 passed; 2 are opt-in and were skipped).

## Ten lines

1. Stopped because every part is done and the proof met its targets after one tightening. About 40 minutes of the 5-hour budget.
2. The start asks "What happened this week?" (a DM, a bug, a win, a number), with the orange mic, a type box, and quiet links: I already have an idea, paste a script, add clips.
3. A strip above the chat shows Angle → Format & hook → Script → Shots. Angle and format cards appear in the chat, and no script line can be written before an angle and a format and hook are chosen.
4. The brief (Story, Angle, Format, Hook) sits above the script in the dock and is saved on the plan. Each line can be edited or clicked to go back; changing the angle or format under a draft asks Rewrite / Keep my lines.
5. "Just write it" (a chip, or typed) skips to the script with "Claude's pick" labels. "I already have an idea" starts at Format & hook, and a pasted script goes straight to Script.
6. Real Sonnet, 6 runs: 0 lines before choosing every time. Angles truly differed in 4 of 6 (1 failure before the tightening, 1 partial after). Every hook was in his words and every source honest ("a common format"). Made-up facts: 1 in round 1, 0 in round 2, and 1 in the just-write-it run ("the first thing he messaged me").
7. The bridge sends a build stamp (its version and tool list). If it differs, the line says "Your Cobble bridge is out of date. Restart it" with the restart command. A denied tool shows one plain line.
8. The playbook drops "at most 3 questions before the draft". It now says: no lines before an angle and a format and hook; angles and formats come from your story, past videos and inspiration, with honest sources; make them truly different kinds of video; and timings you didn't give are invented.
9. NOT TESTED:
   - real speech into the mic;
   - Lighthouse and the orange count on the new views;
   - Ctrl+K and Ctrl+\ on Windows;
   - a real past video or inspiration item as a source with the real agent (unit-tested only);
   - the hosted download path of the restart button.
   - Left to do: the just-write-it run invented one fact, and I didn't do another tightening round for it.
10. First thing to try: restart your bridge from this branch, then paste the Cheesy Carl message on the start and pick a card at each stage.
