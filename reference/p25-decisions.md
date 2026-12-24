# Prompt 25: decisions

1. **Main didn't have the canvas, prompt 24 or prompt 23.** The prompt says it does, but pull requests #3, #4 and #5 were merged into each other's branches after #2 had already gone into main, so their 20 commits never arrived. `t3/p25-review` is branched from `origin/main` as asked, and `origin/t3/p22-canvas` (which holds all three) is merged into it. So this pull request into main also carries prompts 22B, 23 and 24.
2. **The "flaky" Film view test** was not a bug in the view. After Playwright's `setViewportSize`, headless Chrome's window is about 90 px shorter than the page it emulates, and a sandboxed frame gets no mouse below the window's real edge, which is where "Got it → next" sits. A bare page with none of Cobble's code does the same (32 of 32). The spec now opens a real 1440 × 960 window: 40 of 40 pass (before, 24 of 30 and 17 of 25). My first theory (Chrome drops clicks before the first paint) was wrong: waiting 1.5 s didn't help. In prompt 23's report I called this test "flaky, not broken" and gave the count as 1 in 4; I had seen it fail twice. **Later the same day it failed again** (10 of 10), also on the code from before Parts 1 to 3: this time the click did come before the view's first paint. So that theory was a second cause, not a wrong one. The test now waits for the paint: 10 of 10.
3. **Restarting the bridge by hand lost the waiting message.** Found with a truly old bridge: running `pnpm cobble` again also restarts the editor's server, which reloads the page, and the held message lived only in memory. It is now kept for the tab (sessionStorage, per project) and goes when the new bridge pairs.
4. **Old estimates in pacing proposals.** Claude had quoted a figure from a reply it got before the script was read out. `compare_pacing` now lists every line's length as it is now, and refuses a proposal that quotes the old estimate, with the right number in the refusal. A clause that names a line is checked against that line alone.
5. **"Sixteen" is "16".** Real Whisper writes numbers as digits, so a short line with a number could be called "different from the script". The read-through check now compares words the way the clip matcher does (Latin scripts only; other alphabets are compared as written).

## Sound

6. **The target: -14 LUFS, plus or minus 2, peaks under -1 dBTP.** What I could and couldn't verify (24 December 2026):
   - **Instagram:** Meta says it brings sessions "to the same target level", and gives no number ([Meta engineering, 2023](https://engineering.fb.com/2023/04/11/video-engineering/high-quality-audio-xhe-aac-codec-meta/)).
   - **YouTube:** -14 LUFS is a third-party measurement: louder videos are turned down to it, quieter ones are not turned up ([MeterPlugs, 2019](https://www.meterplugs.com/blog/2019/09/18/youtube-changes-loudness-reference-to-14-lufs.html), [Production Advice](https://productionadvice.co.uk/stats-for-nerds/)). YouTube's own help page has no number ([Stable volume](https://support.google.com/youtube/answer/14106294)). Nothing found says Shorts work the same way.
   - **TikTok:** nothing official found, and blogs disagree.
   - **For comparison only:** Spotify publishes -14 LUFS and a true peak below -1 dBTP ([Spotify](https://support.spotify.com/us/artists/article/loudness-normalization/)).
   - So the app says "the target", never "Instagram's rule".
7. **The other limits are my judgement, not a standard:** a jump of more than 4 dB between neighbours, music less than 10 dB under the voice (the fix aims for 15), noise less than 20 dB under it. Accessibility guidance asks for 20 dB between speech and background ([WCAG 1.4.7](https://www.w3.org/WAI/WCAG21/Understanding/low-or-no-background-audio.html)); that would flag most music beds, so I didn't use it for music. A silence is over 0.7 s, as the prompt says; the trim leaves 0.3 s. A late first word (over 0.7 s) counts too.
8. **One odd clip is one finding.** A jump belongs to whichever neighbour is further from the rest of the voice.
9. **A recording that clipped can be softened, not restored,** and the finding says so. Clipping is flat tops close together that hold at least 2% of the samples: a clean voice limited to full scale only touches the ceiling.
10. **Mono recordings.** A mono file plays 3 dB lower on each side, so its flat tops never reached the ceiling I looked for. The planted-flaws test found this; most phone and clip-on mic clips are mono.
11. **No new library.** The meter and the export's mixdown were already in the app.

## Inspiration

12. **"How close?"** decides how many times bigger one number must be to become a finding: 2 (Loose), 1.5 (Close), 1.2 (Beat for beat). The numbers themselves never move. Only Beat for beat mentions captions they don't have or that sit elsewhere.
13. **The reel's hook length is estimated** from its hook's word count and its speaking pace. The words are counted and thrown away.
14. **Differences that need judgement go to the chat** as one request for one change. Nothing is cut for you.

## The first watch

15. **How it is blind.** The bridge starts a separate `claude` with no tools at all, no servers, no settings, memory or skills, its own instructions, and an empty folder with a neutral name. It gets frames, words, captions and sound numbers. Claude Code itself still shows a run the account's email and the date; nothing from the plan.
16. **The angle is compared in a second blind run** that sees two sentences, after the viewer has answered.
17. **Codex is refused** for this lens: it always has its own shell, so it could read the plan.
18. **One round of tuning, after seeing the first results.** The viewer reported 5 to 8 things on the good cut. I told it that a missing detail isn't a problem and that "follow for more" is a normal ending, and the same moment is no longer said twice. The report gives the numbers before and after. The cost: the viewer now sometimes misses that the ending is cut off; the plan lens still catches it.

## The screen

19. **The button is now "Check the cut"** (it was "Check against plan") and counts all four lenses. The plan lens keeps its own cards; its Keep and Fine are its Ignore.
20. **Findings and Ignore are kept on this computer,** per project and version. No saved project format changed.
21. **Markers follow the footage,** not the clock, so they stay right after an earlier trim. A moment that was cut out says so.
22. **Undo on a finding** works only while its fix is the last change, so it never takes something else with it.
23. **Trimming a silence cuts the music too,** so what follows stays in time.
24. **A change of volume makes only the sound check old.** The founder run showed the all-clear line never came after a loudness fix, because the first watch counted as out of date.
25. **After a run of all four, the panel moves to the first lens with something open** when the one you're on has nothing.

## Claude

26. **A check asked for before there is a cut** waits as a standing ask with a new stage, "cut". It runs when the cut exists, whoever made it.
27. **The video is offered before the storyboard.** The playbook said both came "after the shots", and Sonnet took the first. One line fixed it; the next real run offered the video first.

## The planted-flaws test

28. **What I built** (`apps/web/e2e/p25-cuts.ts`): both cuts come from `eval/plan-shoot/key.json` and prompt 21's generator, with all 6 lines filmed. Long pauses are planted by giving the cut builder word times without them, because it would trim them otherwise.
29. **Two sets of pictures.** The generator's are flat colours and a test pattern, and the viewer rightly says it can't see the app. So I ran it with drawn pictures as well (a face, the app, a form, a tap) and report both.
30. **What counts as found:** any lens naming the flaw at its place. The cut-off payoff counts when the plan lens lists the missing words, and I report the viewer alone separately. At first I had scored only the viewer for it, and I changed that after a tuned run missed it; by the first scoring one of the four final runs is 6 of 7. Every finding on the good cut counts as a false alarm, even where it is a fair remark.
