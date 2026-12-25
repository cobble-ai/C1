# Prompt 28: Cobble, someone you work with

**Base:** `t3/p27-make`, because `main` doesn't contain prompt 27 yet. **Footage:** a generated shoot (a drawn speaker, app and desk), no real clips. Decisions: [p28-decisions.md](p28-decisions.md). Before and after, one picture per screen: [p28-shots](p28-shots/), all on one page in [contact-sheet.jpg](p28-shots/contact-sheet.jpg).

## What it's like now

- **Home** is one tile for your next video beside the ones you made. Cobble offers one idea; you tap **Plan it**, **More like that** or **Not that**, or type. After two noes it stops offering.
- **Cobble is there** where it speaks, works, waits or finishes: asleep until Claude is connected, on the box while it waits, on the timeline while it edits, on the progress bar while it cuts, wide-eyed beside a finished video, worried when something fails.
- **One thing at a time.** One finding in Check the cut and "2 more". One stage at a time in the plan. An export dialog with one button, and everything else under **More settings**.
- **It answers in a sentence,** with what changed one tap away. If you asked for a change and nothing changed, it says so.
- **Nothing was taken away.** The old app had 618 actions on these screens. A test finds each one within two clicks. One is gone on purpose: "Dismiss notification" on a notice that no longer appears.

## Words on screen, at rest

| | Before | After |
|---|---|---|
| Home, 1280×800 | 113 | 38 |
| Home, 1440×900 | 119 | 38 |
| Average of 118 screens, 1280×800 | 93.7 | 43.6 |
| Average of 118 screens, 1440×900 | 97.2 | 44.5 |

The same walk checks both sizes for one main action, 13 px text, AA contrast, "Claude" only where it's really Claude, one Cobble and never on footage, and nothing cut off or overlapping. All screens pass except the word counts listed in decision 20. With 130-character names and with one-letter names, nothing breaks either.

## Judges: fresh agents who saw only the screens

**The user, with real Claude (Sonnet), six jobs**

| | Clicks for the six jobs | Clicks | Wrong turns | Stops to read | Their word |
|---|---|---|---|---|---|
| Before | 2, 4, 1, 1, 4, 2 | 14 | 2 | 8 | Capable |
| After, middle round | 2, 4, 2, 1, 3, 3 | 15 | 0 | 4 | Quick |
| After, final | 2, 4, 1, 1, 3, 2 | 13 | 0 | 6 | Quick |

**Taste, 20 shuffled pairs, twice.** The new screen won all 13 before-and-after pairs both times. Home 3 won all its pairs both times.

**Five seconds, final.** All ten screens named right. Their word: "Friendly".

**What the final judges disliked**
- The editor is still "a wall" after the calm first screens: many panels, many small icons without words. This is the biggest thing left.
- "Ready" and then "3 things you could still fix".
- "Plan it" and "Plan a video" sound like the same thing. "Opus 5.5" and "Claude" aren't explained.
- The plan had blanks where the good part should be, and a question offered two answers it had made up ("The login one", "The logo one"). That's for prompt 29.
- A title "above the face" touched the hair. Also for prompt 29.

## Speed: old and new, in turns, twice each

| | Before | After |
|---|---|---|
| Playing the cut, at rest and while Cobble works | 60 fps, no late frames | 60 fps, no late frames |
| Exporting the 9-second cut, middle of ten runs | 1.99 s | 2.01 s |

## Checks

- **PASS:** typecheck, the i18n check in six languages, the production build, unit tests (web 4106, core 7565, bridge 241).
- **End to end PASS:** the back and forth, skipped answers not saved, "Is this you?", the mascot in a real run, a failure and a finished cut, every old action reachable, ten screens by keyboard alone, and the older specs for the screens that changed.
- **FAIL:** four in `smart-render`, one in `keyboard-presets`, and the pairing-code and overlay specs already listed for prompt 29. I ran `keyboard-presets` and two of the `smart-render` four on the old checkout and they fail there too. The other two look for a button that an earlier prompt hid. NOT CHECKED on the old checkout: two Insert tests in `edit-commands`.

## Summary

1. **Why I stopped:** every part is done. About 5½ hours of the 9.
2. **Mascot:** eight states (asleep, idle, listening, thinking, working, asking, done, stuck), all from what is really happening. It lives on Home, What Cobble knows, setup, the plan, the chat, the timeline, the cut and the finished video. Speed cost: none I could measure.
3. **Three Homes:** 1, the start box in the middle with an idea under it. 2, your videos with a conversation beside them. 3, one tile for the next video beside the ones you made. **3 won**, with every judge who compared them.
4. **Ideas as back and forth:** one idea in 12 words at most, two or three taps back, and Cobble answers in a sentence. It asks one small question when it knows nothing, and never saves a skip.
5. **Words:** Home 113 to 38. Average of all screens 94 to 44 (down 53%).
6. **Six jobs, before and after:** 14 clicks and 2 wrong turns; now 13 clicks and 0.
7. **Last fresh judges:** "Quick" and "Friendly", 13 pairs out of 13 for the new one. They disliked the crowded editor, "ready" with things left to fix, and two buttons that sound the same.
8. **Real-agent runs:** 3 runs, 12 ideas: 0 made-up facts, 0 questions it already had the answer to. In the judges' runs outside those, it made up a feeling in one hook and two answers to one question.
9. **NOT TESTED:** real people, real footage, Windows, Safari and Firefox, a screen reader by ear, Codex. **Limits broken:** 21 screens over the word limit and 32 with less than 40% fewer words, each with its reason in decision 20.
10. **Draft pull request:** https://github.com/cobble-ai/C1/pull/10
