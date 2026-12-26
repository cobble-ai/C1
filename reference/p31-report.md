# Prompt 31: taste

**Base:** `t3/p30-home` (59f7542b), finished and not merged yet. **Claude:** `claude-sonnet-5-5` in every real run. Decisions: [p31-decisions.md](p31-decisions.md). The rules, in numbers: [docs/taste/README.md](../docs/taste/README.md).

**Cobble now plans what's seen on every line before it cuts, checks its own work twice at most, and looks at the result without knowing the plan.** Your two videos went from "don't post" to one a fresh judge would post after small fixes, and one that needs more.

## The videos

All in `~/Movies/Prelaunch/_cobble-test/p31/`. Nobody edited them by hand: only rules and tools were changed.

| | Longest still | B-roll | Most words at once | Faces in the right place | Judge, out of 5 |
|---|---|---|---|---|---|
| A, before | 4 s | 16% | 12 | 0 of 4 | 2 |
| **1 A2** | 2.6 s | 76% | 3 | 1 of 1 | 4, yes |
| B, before | 4.2 s | 0% | 16 | 0 of 5 | 2 |
| **2 B2** | 3.5 s | 83% | 3 | 1 of 1 | 3, after fixes |
| 3 A, less B-roll | 3.8 s | 75% | 3 | 1 of 1 | 3, after fixes |
| 4 A, more B-roll, or paced like a reel | 2 s | 88% | 3 | 1 of 1 | 4, yes |
| 5 C | 2.8 s | 100% | 3 | no face in it | 3, after fixes |

**The B-roll share is over twice what the rules aim for.** In most of your talking shots the window behind you is bright and your face can't be seen, so Cobble covers them. That's also why "less B-roll" is still 75%. Turn round so the window lights your face, and the share drops by itself.

## What changed

- **It knows what's in your clips.** Faces, light and shake are measured on your computer, and your own Claude looks at one small picture of every moment, once.
- **A plan for the eyes.** For every line: what's seen, from which clip and second, how it's framed. Wrong plans go back before anything is built.
- **Framing.** Your face goes on the upper third from the footage's own pixels, for every size of clip.
- **Nothing to read twice.** Captions wait while a title is up. Words stand still for at least 1.5 s.
- **Taste that sticks.** "Too fast" asks once: just this video, or always?
- **One missing thing, asked for once.** "Got a screen recording of the app?"

## What three strangers found at the end, now fixed

They're stand-ins played by Claude, with nine of your real clips.

- **Play stayed black, with the time standing still,** on 4K clips when memory was short. It's older than this prompt.
- **18 of 21 captions vanished** when the B-roll was taken away.
- **Check the cut asked to undo a change it had just called a fix,** and the button did nothing. It also asked about pictures that were already gone.

## Checks

- **PASS:** types, translations, production build, core units 7681 (33 skipped), bridge units 243 (1 skipped), app units 4333 (7 skipped).
- **Browser tests:** 95 files ran: 301 passed, 33 skipped, 4 didn't run, 8 failed. Three of those pass alone, and five came from this prompt and are fixed. The files closest to the last fixes ran again: 179 passed, 13 skipped, 1 failed and passes alone. I didn't run the whole set.
- **Tests for the old look were updated in five places.** None that checks behaviour was made weaker.

## Summary

1. **Why I stopped:** five rounds, the most you allowed. About 8¾ hours of the 10.
2. **From cooked.:** ideas only, no text or code. Taken: your own pictures before drawn ones, one thing to read at a time, land on the word, then hold still, and a judge that says what it sees before it reads a checklist. Left out: its renderer, stock and website pictures, sound effects, and its pace, about nine zooms a minute. [More](../docs/taste/learned-from-cooked.md).
3. **The judge's exam:** all 8 faults, untold, on attempt 3 and again on attempt 5 with today's judge. It gave A and B 2 out of 5 and never said "yes" to either, only "after fixes". It gave the three good reels 3, 4 and 4, both times.
4. **Before and after:** A: longest still 4 → 2.6 s, B-roll 16 → 76%, words at once 12 → 3, faces 0 of 4 → 1 of 1. B: 4.2 → 3.5 s, 0 → 83%, 16 → 3, 0 of 5 → 1 of 1. The judge counted 9 words in A2 where the blackboard and a caption are close together.
5. **Three ways, and C:** *Less B-roll:* 5 shots, slower, most like you talking. *More B-roll:* 7 shots, the quickest. *Paced like a reel:* came out the same as more B-roll, picture for picture. *C:* made only from clips A and B don't use. It works, but it's dark, and a design board for something else sits under "My last startup failed".
6. **The last fresh judge,** not told which was new: would post the new A over the old "clearly", the new B "slightly to clearly". It said "Neither pair has a finished video". **Where it preferred the old:** A's "I left school for this" title hooks people with the sound off, its shots vary more and every line has a caption. Old B gets through "AI video editor" in 4 s, not 7, shows you talking sooner, and its chart explains the 23.
7. **Speed, 23 clips:** the shot log takes 73 s (38 measuring, 35 Claude looking at 68 pictures). Clips to first cut: 8.3 → 8.9 minutes, because planning the pictures adds one. **A stranger's first cut:** 7.5 minutes once, as in prompt 29, and **10 minutes once, over your limit of 9.** Most of the difference was the listening, which I didn't change.
8. **The 12 asks:** 12 of 12 right first time, none on a face, checked by code. By eye, in both box asks a caption runs over the box's edge, so 10 of 12. It took five runs of 12. Prompt 27 had 6.
9. **NOT TESTED:** a real person's opinion, a real stranger, Windows, Safari, and translations read by a native speaker. The videos were made just before the last fixes. **I still wouldn't post B2** (it drags in the middle, the app is never shown, the last shot is blurred), **C** (above), **or 3** (slow, and dark). A2 needs its first shot changed: it's a hand on a laptop, not you. **Still open:** deleting a clip by hand and closing the gap leaves the captions behind. With few clips, one shot comes back too often: two strangers said the blackboard hid them. Check the cut lists too much: one saw 23 things.
10. **Draft pull request:** https://github.com/cobble-ai/C1/pull/13
