# Prompt 30: one Home that's obvious

**Base:** `origin/main` (19df0b0d), which has prompts 28 and 29. **Claude:** `claude-sonnet-5-5` for the real sets. Decisions: [p30-decisions.md](p30-decisions.md).

**One slot asks. One box answers.** Home is one column: Cobble's question, the box, up to three questions to answer, your videos. The 1, 2, 3 switcher and the other two Homes are gone, with their code.

| Mockup | Built |
|---|---|
| ![](p30-shots/mockup-home.png) | ![](p30-shots/home.png) |
| ![](p30-shots/mockup-answer.png) | ![](p30-shots/answer.png) |

## Beside the mockups, 1440 × 900

Everything sits within 3 px of the mockup, except these:

| Difference | Why |
|---|---|
| The arrow is dim while the box is empty | The prompt says so |
| Nunito and Geist, so widths differ by a few pixels | The mockup's fonts hadn't loaded |
| "You mentioned them", not "him" | Cobble doesn't know anybody's pronoun |
| After a tap, the question is the row's own words, and a long one is set at 32 px instead of 36 | "The question changes to the row's question", on one line |
| After a tap, the box's edge is brighter | The cursor is in it |
| After a tap, the reel's card sits 16 px closer to the taps | So Your videos stays exactly where it was: "nothing moves" |
| After a tap, Cobble raises its brows and leans a little | It has just asked something |

## What broke on the way, now fixed

- A reel's picture never showed when Home opened first: it was asked for before Cobble was connected.
- Videos saved by older versions were taken for empty drafts.
- With one thing known about you, "New ones" kept the same row.
- A draft with a name you typed was hidden behind "empty drafts".
- A row could say somebody said something when you only mentioned them. The code now refuses it.

## Checks

- **PASS:** types, translations (6 languages), app units 4289 (7 skipped), bridge units 243 (1 skipped), production build, 12 browser tests for Home, 16 script checks, and every action from prompt 28's list found again by a script.
- **Core units:** nothing in them changed. On `main`'s code: 7577 passed, one timed out while the Mac was busy and passed alone.
- **The 54 browser test files that go through Home:** 202 passed, 1 failed, 19 skipped (each needs a switch, such as real footage or a real Claude). The one, the Light theme changing nothing, fails the same way on `main`. Another 14 failed in the first run. Five expected the old names or places, and were brought up to date. One was right: a draft you had named yourself was hidden as empty, now fixed. Eight pass on their own: I was changing the app while they ran. I didn't run the whole set.

## Summary

1. **Why I stopped:** every part is done. About 2¼ hours of the 4.
2. **What differs from the mockups:** the seven things in the table above. The biggest is the dim arrow, which the prompt asks for.
3. **Script checks, at 1280 × 800 and 1440 × 900:** all pass, with 0, 1, 3 and 30 videos, very long names and one-letter names. One element over 24 px, and it's a question. One left edge. One orange element. No row over 8 words, no command, no "Untitled video". Every action from prompt 28's list is still reachable. Contrast AA, and it works by keyboard alone.
4. **Five fresh looks:** 5 of 5 type in the box or answer a question, and 5 of 5 say the lines are questions to answer. They're the same model, so they sound alike.
   - *First:* "I'd click in the big box and type something that happened to me, since it looks like it turns that into a video. If I couldn't think of anything, I'd click one of the questions underneath." / "They're questions to get you going when you don't know what to make a video about: you pick one and answer it. One seems to come from someone else's account and one from something I said before, though I'm not sure who Carl is."
   - *Second:* "I'd click into the big box and type something that happened to me, so it can help me turn it into a video. If I couldn't think of anything, I'd click one of the questions underneath." / "They're question prompts to get you going when you don't know what to make a video about, and you pick one and answer it. One seems to come from some other person's account and one from something I said before, though I'm not sure who Carl is."
   - *Third:* "I'd click into the big box and type something that happened to me, since it seems to turn that into a video. If I couldn't think of anything, I'd click one of the questions underneath." / "They're prompt questions to get you started when you don't know what to make a video about; you pick one and answer it. One seems to come from someone else's account and one from something I'd said before, though I'm not sure what the "@ddennishan" name is doing there."
   - *Fourth:* "I'd click in the big box and type something that happened to me, so it can help me turn it into a video. If I couldn't think of anything, I'd click one of the questions underneath." / "They're questions to get you going when you don't know what to make a video about, and you pick one and answer it. A couple seem to be based on something else, like another person's account or someone I'd mentioned before, though I'm not sure what the @name is doing there."
   - *Fifth:* "I'd click in the big box and type something that happened to me, since it seems to turn that into a video. If I couldn't think of anything, I'd click one of the questions below it." / "They're question prompts to give you an idea for a video when you're stuck; you pick one and answer it. One seems to come from someone else's account and one from something I'd said before, though I wouldn't be sure what "@ddennishan" is doing there."
5. **Seven real sets, 21 rows, counted by a fresh reader:** commands 0, over 8 words 0, things they never said 0, **repeats 2**. One is a question of Cobble's own that came round again after ten presses of New ones, because there are only 16. The other is close, not the same: "Did Noor find anything testing your tracker?" and "Did Noor ever break your tracker?". It took five rounds. The first had one thing nobody said, "What did Noor say about the first version?".
6. **NOT TESTED:** a real person's five seconds, a real saved creator's pictures on Home (Instagram wasn't asked for anything), Windows, Safari, translations read by a native speaker, and the browser tests that never touch Home. **Draft pull request:** https://github.com/cobble-ai/C1/pull/12
