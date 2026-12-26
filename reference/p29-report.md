# Prompt 29: ready for real founders

**Base:** `t3/p28-soul`. **Footage:** the real Prelaunch clips, read in place, never changed. Exports went only to `~/Movies/Prelaunch/_cobble-test/`. **Claude:** `claude-sonnet-5-5` for ideas and asks; the app's default, `claude-opus-5-5`, for the strangers. Decisions: [p29-decisions.md](p29-decisions.md).

## Two real videos

| | Length | Loudness | Post it? | Weakest part |
|---|---|---|---|---|
| **Tomorrow my app launches** | 12.2 s | −14.3 LUFS | Yes | The first shot is nearly a silhouette, and it never says what the app is |
| **I'm 16 and I'm launching my second app tomorrow** | 13.5 s | −14.3 LUFS | After one fix | The picture under line 2 shows them looking at the camera while the voice goes on |

Before the fixes, the first pass ended mid-sentence, had a 1.1 s hole and came out at −23 LUFS.

## What broke on real footage, all fixed

- Sound that starts late in the file (5 of 21 camera clips) put the lips out of step.
- Last words cut in half. Captions one word off. Numbers the plan didn't have.
- **Captions doubled in size while playing, over the face,** whenever memory ran short. In an export of another size than the video they were wrong too.
- **The last clip was never waited for,** so the plan didn't draft itself.
- A quiet voice from across the room stayed quiet. Now the first cut comes out at −14 LUFS without a button.
- **B-roll over a 4K clip played the clip underneath,** with a box saying it was hidden. A 16 GB Mac has room for one 4K clip at a time, and the hidden one sometimes got it.
- A tab closed halfway lost the pasted script and opened an empty plan.
- Claude said a change was in the video when only the plan had changed.

## Speed on the real clips, this Mac

| Step | Time |
|---|---|
| Add 23 clips (3.9 GB, 17.5 minutes) | 23 s |
| Transcribe them with `pnpm cobble` | 58 to 115 s |
| Angles, formats, script | 5 to 13 s each |
| Cut of 5 lines, of 43 lines | 4 s, 20 s |
| Check the cut | 18 to 30 s |
| Export 12 s, 3:24 | 17 s, 59 s |

Chrome used 2.7 GB at most. Mixed clips (HDR, 25 to 60 fps, one of 11 minutes, two people talking) all went through.

## Faces and graphics

MediaPipe's face detector (Apache-2.0) runs on your computer. It put the head in the right place in 14 of 16 clips with a person. It's wrong when the face is a dark side view. The 12 asks: 6 right first time in prompt 27, **11 now**, and never on a face. The miss was a chart too small to read.

## Made-up facts

An independent reader checked every claim in five fresh sets of ideas by Sonnet 5.5, round after round. The cause of each was fixed before the next five, in the end by code that refuses the idea.

| Round | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | **11** |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Claims checked | 132 | 88 | 116 | 86 | 84 | 83 | 94 | 93 | 82 | 82 | **93** |
| Made up | 7 | 4 | 5 | 3 | 2 | 1 | 3 | 1 | 1 | 1 | **0** |

A stricter reader could count one in the last round ("Your hot sauce going to the burger place", when the place only wants to try it). So expect one now and then.

## A stranger's first ten minutes

A production build, a fresh browser, someone who works only by sight.

| Stranger | To the first cut | What hurt most |
|---|---|---|
| 1, before any fix | 13.5 min, not postable; 16 to a good one | The plan was wrong and couldn't be fixed there; ten minutes of listening that looked frozen |
| 2 | 10 min | The port was taken, so Claude never connected; a line was lost and nothing said so |
| 3 | 8 min 45 s | The chat said a change was done when it wasn't |
| 4 | 8 min 18 s | The download looked frozen; captions over the face |
| **5** | **7 min 30 s** | B-roll played the wrong picture; watching a change being rebuilt; the time left went up |

In the last three runs about a minute of that was the 1.6 GB download, on this connection. All five would use it again, though the second said "only just".

All of these are fixed, with tests, except watching a change being rebuilt. The guide went from 516 words to 295.

## When something goes wrong

26 cases tried: no bridge, an old bridge, signed out, the plan's limit, no internet, a full disk (simulated), broken files, a missing drive, Safari, Firefox, a phone, a crash. Before, most of them showed raw error text, waited for ever or said nothing. Now each says what happened and what to do. **Something wrong?** makes a report to copy, with no clips, script or names in it.

## Checks

- **PASS at the final code:** app units 4275 (7 skipped), core units 7582 (33 skipped), bridge units 243 (1 skipped), the bundled bridge 27 (2 not tested), types, translations, production build.
- **Whole browser set, once: 977 tests, 881 passed, 25 failed, 71 skipped.** Three copies at a time, 2.4 hours. After it, only the ideas code, tests and documents changed.
- **The 25 again, alone: 23 pass.** Eight of them needed the test itself brought up to date. The others had run out of time on a busy Mac.
- **Two still fail, the same on prompt 28's code:** the Light theme changes nothing, and one sound mix no longer matches a reference recording. I didn't find out when that sound changed.
- **Seen once, cause not found:** the editor opened with no picture for a minute, on a busy Mac. It didn't happen in 13 more tries.
- **The 71 skipped** need a switch: the hosted build, real footage, a real Claude, a download, screenshots. The ten for the hosted build pass when run with it. I didn't run the others again.
- **GitHub's "Bridge on Windows" check fails** on prompt 28 with the same eight tests as on `main`. Seven are about listening, so that isn't proven on Windows.

## Summary

1. **Why I stopped:** every part is done. About 8½ hours of the 9.
2. **Two real videos:** I'd post the first as it is, and the second after swapping one shot. Weakest: a dark first shot that never says what the app is, and a shot where they look at the camera while the voice goes on.
3. **What broke on real footage:** lips out of step, words cut in half, captions growing over the face, a quiet voice, a plan that never drafted itself, and B-roll showing the wrong clip. All fixed, each with a test on made-up clips.
4. **Speed on real clips:** 23 clips added in 23 s, heard in 58 to 115 s, a five-line cut in 4 s, 12 s of video exported in 17 s.
5. **Faces:** MediaPipe, Apache-2.0. Wrong in 2 of 16 clips, both dark side views. The 12 asks: 11 right the first time, up from 6.
6. **Made-up facts:** 0 of 93 claims in the last five runs, on Sonnet 5.5. It took eleven rounds, and a strict reader could still count one.
7. **Whole browser set:** 881 passed, 25 failed, 71 skipped. Run alone, 23 of the 25 pass. The other two fail the same way on prompt 28.
8. **A stranger's first cut:** 13.5 minutes before, 7.5 after.
9. **NOT TESTED:** real founders, Windows, real Safari, Firefox and phones, a disk that is really full, a real plan limit or sign-out, Codex, translations read by a native speaker. **What a founder could still hit, worst first:** a change plays in pieces while it's being built; B-roll always starts where Cobble chose; nothing warns that a shot is too dark; an added screen recording keeps its own sound; a sideways clip gets black bars unless you ask; listening is slower in the browser than with `pnpm cobble`; the editor is still a wall of icons; Light mode changes nothing; now and then an idea assumes something you didn't say.
10. **Draft pull request:** https://github.com/cobble-ai/C1/pull/11
