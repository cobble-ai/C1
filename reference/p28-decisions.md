# Prompt 28: decisions

**Base**
1. The branch starts from `t3/p27-make` (ff564542), because `main` doesn't contain prompt 27 yet. The pull request goes into `main`, so it also shows prompt 27's changes until pull request 9 is merged.
2. `docs/design/` is version 2: the mascot rules, Cobble's name, twenty words a message, Home's order, and a 13 px floor. The app still imports the colour and font tokens from `docs/brand/`; moving them is a separate job.

**Cobble, the mascot**
3. One component draws it (`Cobble.tsx`) and one file works out its state (`cobble-state.ts`): asleep, idle, listening, thinking, working, asking, done, stuck. The body and the crack are the artwork, unchanged. Only eyes, brows, mouth, tilt and place move.
4. Where it lives: on the edge of the start box (Home); in the corner of "What Cobble knows", first run and setup; on the chat's box in Plan; in the editor, by its question while the chat is empty, on the box while it waits, on the timeline's bar while it edits; on the progress bar while it makes a cut; in New video's footer; beside the finished video; and wherever something is missing or went wrong. Never on footage, never on the export dialog, Settings, Trials or Variations: those only hold the person's settings.
5. A dialog with Cobble in it hides the one behind, so there is one in view.
6. Until Claude is connected Cobble is asleep, and that says it: no banner.

**Home**
7. Version 3 won: one tile for the next video (Cobble's idea on top, the start box under it, Cobble on its edge), and the person's own videos big beside it. "I've filmed it" stays on the box; choosing clips, a blank editor and the sample are behind "…". Versions 1 and 2 are still at `/?home=1` and `/?home=2`, with a small switcher that only shows when a version is in the address.
8. Creators, limits and checks moved into What Cobble knows, under Creators.
9. Videos are in the order they were last changed, and that is their date. Opening one changes nothing. (Found by a judge. It was like that before, too.)
10. A video takes its first words as its name, so there are no rows of "Untitled video". Not when they're about health, money or a relationship.
11. "Later" on an idea brings it back tomorrow. So does "More like that", for the idea it was said about. Two noes in a row and Cobble stops offering until it's asked.

**The back and forth**
12. Each turn is one run of the person's own Claude, with everything it needs in the prompt. The app checks what comes back: twelve words, a real source, no number or claim the person didn't give. A reply that fails is dropped, not shown.
13. With nothing known, Cobble asks one of three questions. While it asks, the start box doesn't ask one too.
14. "Not now", "Skip" and empty answers are removed from memory when it's read, including the ones already saved.

**Everywhere else**
15. The path at the top is one track, with this step and the next one named. It was seven dots first; three judges out of three didn't know what they were.
16. The export dialog asks for a shape and gets out of the way. All the old choices are under "More settings", which remembers that you opened it.
17. Check the cut shows one finding at a time, with "2 more". The orange button is the fix; running the checks is orange only when there is nothing to fix. The number on the tab counts what is still to do.
18. If the person asked for a change and nothing on the timeline changed, the chat says so in the app's own words.
19. Pressing anywhere in a box puts the cursor in it. Before, a near miss sent the next letters to the editor's shortcuts.

**Limits broken, and why**
20. `e2e/p28-limits.ts` holds every limit and every exception, and the walk over all 118 screens fails on anything else. Words at rest over the limit (40 on Home, 60 elsewhere):

| Screen | Words | Why |
|---|---|---|
| Home: where an idea came from; deleting a video | 42, 48 | The person opened it; it sits on top of Home |
| Plan: a question, working, ready to edit, the menu of views | 61 to 81 | The last reply and its question are both in the chat, beside the script |
| Plan: a reel beside, reading aloud, two videos compared | 61 to 76 | Two things are named side by side, and that's the point of the screen |
| Check the cut (five) | 61 to 78 | The editor behind the panel is counted: 44 words by itself |
| Editor: a caption, locked, signed out, Claude Code missing | 61 to 76 | Commands to paste are counted as words |
| Setup, the browser blocks it; the sample's guide | 66, 61 | The steps are the browser's own; one line, shown once |

    32 of 118 screens lost less than 40%. Half of them had 62 words or fewer to begin with; the rest lost 20 to 39%. The average over all screens is down 53%.

**Judges**
21. Judges are fresh Claude agents who see only screenshots, or drive the app by sight. The first two user runs used a stand-in for Claude, and its canned answers spoiled the comparison, so they aren't counted. The counted runs, before and after, used the real Claude (Sonnet).
22. Once, while stopping my own test run, I used a command that matched too widely and probably ended a helper's run as well. It was my own work and it was run again. I haven't used that command since.

**Rounds**
- **Round 1** (five-second judge, a user run with a stand-in for Claude): the path was seven dots nobody understood, and Home asked two questions at once. Changed: the path as one track with two names, one question at a time, a video named by its story, "nothing changed" said plainly.
- **Round 2** (user judge, stand-in; five-second judge): opening an old video moved it to the top, numbers in Check the cut didn't add up, and an open dialog showed two Cobbles. Fixed all three.
- **Round 3** (user judge, real Claude, before and after): "Nothing on the timeline changed" under a title that had just been added, no way to say "none, thanks", and format cards too narrow to read. Fixed all three.
- **Round 4** (taste judge, 20 shuffled pairs): new beat old in all 13 pairs that had an old one. Home 3 beat 1 and 2. The chat where Cobble works at the timeline beat the other two. Changed: Home fills its page with bigger footage, Cobble stands by its question, spacing on the finished-video screen.
- **Round 5** (five-second judge): all ten screens named right. Changed: the fix is the orange button in Check the cut, plain words for shots, the first question says what it's for, one progress bar.
- **Final set, all fresh** (user with real Claude, taste, five-second): results in the report. Fixed after it, so not judged again: doubled "Type it" and "Skip", a start box that cut off a long idea, the ring on the export dialog's cross, a missing line named by its words, checkbox colours.

**Where the judges disagreed**
- **Chat, while it works:** the final taste judge put Cobble on the box above Cobble beside its message, narrowly; the first one agreed. Both put Cobble at the timeline above either.
- **Home:** "Hi Sam" and the orange dots on the old Home had more personality for both taste judges. They still kept the new one.
- **The worried mascot next to the missing line** in the old Check the cut was "the livelier touch" for both, and "badly placed" for both. It's gone.
- **"Plan it" and "Plan a video"** sound the same to both later five-second judges. No user judge mixed them up, so both stayed.
