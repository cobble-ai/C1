# Prompt 27: Cobble makes what you didn't film

**Base:** `t3/p26-ideas`, so this branch contains prompt 26. **Footage:** the external drive wasn't mounted, so everything ran on a generated shoot (a drawn speaker, app and desk). Decisions: [p27-decisions.md](p27-decisions.md). Shots: [p27-shots](p27-shots/).

## What the editor could already do (step 0)

| Already there | Used for made clips? |
|---|---|
| Overlays drawn by code, in a sandbox, in the preview and the export | **Yes.** Made clips are these, with settings and an Edit panel |
| Six older overlay templates | Kept for old videos; the ten new ones replace them |
| Text clips, titles, animated text | Left alone. Claude is now told to use a made clip for a title |
| Shapes, stickers, SVG, the graphics panel, Motion Studio | Left alone |
| The split layout (face on top, screen below) | **Yes**, for side by side |
| The numbers measured from a cut (prompt 25) | **Yes**, for beside your last video |

## What it does now

- **Ask for a graphic** and it lands on the timeline as a clip marked "Made", with an **Edit** panel: words, numbers, colours, font, place, speed. "Make it orange" or "say 1,200 instead" works in the chat too. Each change is one undo.
- **Numbers are checked.** A figure nobody gave is refused, and Claude asks a tiny question.
- **Side by side:** turn it, swap it, move and zoom each half.
- **Beside your last video:** both play together, with both sets of numbers.
- **Make it** on a graphic shot in the placeholder timeline. The cut keeps the graphic when it's rebuilt.
- **Check the cut** also flags graphics that cover the face, are too small, or go too soon.

## Real Claude (Sonnet): the six asks, twice, before and after fixes

| | Before | After |
|---|---|---|
| Right first time | 6 of 12 | 6 of 12 |
| Fixed by Claude itself | 4 | 5 |
| Left with a problem | **2** (words on the face or hair) | **1** (two charts on screen too briefly) |
| Looked at a frame of its work | 12 of 12, once not after its last change | 12 of 12 |
| Separate reviewer, average of 5 | 3.75 | 3.92 |
| Lowest score | 2, twice (words on the face) | 3 |

- **Reviewer's averages after the fixes:** title 4, chart 4, big number 4, box 4, split 3.5, free ask 4. It saw only frames and the asks, not which runs were which.
- **"Make something that shows how fast this was":** Claude asked how long it took every time, and never made a number up. It then used the six hours said in the video.
- **What the runs led me to fix:** the face was checked in one shot only; moving a clip counted as changing its number; "six hours" couldn't be charted as 360 minutes.
- **Fixed after the last run, so not seen with real Claude:** a box stayed where it was when the picture under it became a split. Claude is now told which graphics to check.
- **First-time success did not improve.** Claude still likes to start with a title in the middle, over the chin, and then moves it.

## Found and fixed on the way

- An end card after the last shot was cut off in the exported file.
- Drawing graphics before an export added 37% to it. It now adds 2 to 6%.
- In the Compare view, a click could be lost while new numbers arrived. I saw this once and didn't capture the cause; after the change the test passed 8 times out of 8.

## Checks

- **PASS:** typecheck, the i18n check, the web build, unit tests (core 7565, web 4086, bridge 238).
- **End to end, with the stand-in agent:** 10 new tests pass. They cover all ten templates from chat, orange, undo and export; the Edit panel; Claude's own clip; side by side; Make it; beside your last video; the sandbox (nothing reached the test server); the review; speed; and asking again.
- **Overlay sandbox audit:** all 15 attacks are stopped. It hadn't been able to start since the page stopped showing the pairing code, so I repaired its setup.
- **Older specs** for the Inspector, the plan check, views, shoots and reviews pass.
- **FAIL, the same on prompt 26's branch, not fixed:** one check in the older overlay export spec sees 40 changed pixels where it allows under 40, and the overlay gallery spec looks for a Graphics button that is no longer there. 10 gallery tests after it didn't run.

## Summary

1. **Why I stopped:** every part is done. About 2 hours of the 8 hours.
2. **Already there:** overlays drawn by code, text, titles, shapes, stickers and a split layout. Made clips reuse the overlays, the split and prompt 25's numbers. There's no second system.
3. **How they're drawn:** code draws each frame in a sandbox with no network or page, and frames are kept until a setting changes. Five seconds at 1080×1920, 30 fps: 0.15 to 0.45 s. Three made clips add 2 to 6% to an export of a 9-second cut.
4. **Ten templates:** title card, name and role, big number, bar chart, line chart, list that builds, quote or message, highlight box, progress or countdown, end card.
5. **Claude's own clips:** it writes the drawing and must name its settings, which become the Edit panel. You see a 1-second preview before it's added.
6. **Side by side:** turn, swap, move and zoom each half. **Beside your last video:** opens from Check the cut or the Compare view. The two stayed within 0.05 s of each other.
7. **Make it:** fills a graphic shot in the placeholder timeline and the cut. Check the cut reviews made clips for the face, text size and time on screen.
8. **Real-agent runs:** 6 of 12 right first time, 5 fixed by Claude, 1 left too short. The reviewer's average is 3.9 of 5.
9. **NOT TESTED:** real footage, a real face (its place is assumed), long cuts, Windows, the hosted build, Codex, and Claude's own code in a real run (it always chose a template).
10. **Draft pull request:** https://github.com/cobble-ai/C1/pull/9
