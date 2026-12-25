# Prompt 29: ready for real founders

**Base:** `t3/p28-soul`. **Footage:** the real Prelaunch clips, read in place, never changed. Exports went only to `~/Movies/Prelaunch/_cobble-test/`. **Claude:** `claude-sonnet-5-5` for ideas and asks; the app's default, `claude-opus-5-5`, for the strangers. Decisions: [p29-decisions.md](p29-decisions.md).

## Two real videos

| | Length | Loudness | Post it? | Weakest part |
|---|---|---|---|---|
| **Tomorrow my app launches** | 12.2 s | −14.3 LUFS | Yes | The first shot is nearly a silhouette, and it never says what the app is |
| **I'm 16 and I'm launching my second app tomorrow** | 13.5 s | −14.3 LUFS | After one fix | The picture under line 2 shows them looking at the camera while the voice goes on |

The first pass, before the fixes: it ended mid-sentence, had a 1.1 s hole, used shots of an empty room, and came out at −23 LUFS.

## What broke on real footage, all fixed

- Sound that starts late in the file (5 of 21 camera clips) put the lips out of step.
- Last words cut in half. Captions one word off. Numbers the plan didn't have.
- **Captions doubled in size while playing, over the face,** whenever memory ran short. In an export of another size than the video they were wrong too.
- **The last clip was never waited for,** so the plan didn't draft itself.
- A quiet voice from across the room stayed quiet. Now the first cut comes out at −14 LUFS without a button.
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

An independent reader checked every claim in five fresh sets of ideas, round after round. The cause of each was fixed in code before the next five.

@@FACTS@@

## A stranger's first ten minutes

A production build, a fresh browser, someone who works only by sight.

@@STRANGER@@

The three worst each time are fixed, and each fix has a test. The guide went from 516 words to @@W@@.

## When something goes wrong

26 cases tried: no bridge, an old bridge, signed out, the plan's limit, no internet, a full disk (simulated), broken files, a missing drive, Safari, Firefox, a phone, a crash. Before, 17 of them showed raw error text, waited for ever or said nothing. Now each says what happened and what to do. **Something wrong?** makes a report to copy, with no clips, script or names in it.

## Checks

@@CHECKS@@

## Summary

@@SUMMARY@@
