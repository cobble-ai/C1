# Prompt 21: a founder's first two videos, end to end

## Run log (Part 1, before any fix)

The real app ran on the dev server with the real companion (`serve.ts`, as `pnpm cobble` starts it) and the person's own Claude Code on Sonnet 5.5. It was driven one step at a time in Chrome by `eval/founder-drive.mjs`, as one person in one profile, choosing each step by looking at the screen.

- **Waiting** is measured.
- **Person-time** is a fixed model, because the driver clicks in milliseconds (`eval/founder-stats.mjs`):
  - 3 s a click;
  - 8 s to read and pick a choice;
  - 1 s per 4 characters typed;
  - 6 s per agent reply;
  - 10 s per new screen.
- **Clips.** Each video was filmed from the plan Cobble wrote, using the generator behind the eval shoots (`say` voices, retakes, a false start, a screen recording, B-roll). Video 2 keeps the kettle shoot's pattern (decision 4).

**Video 1**: "What happened this week?" → angle 2 → Storytime → 2 tiny questions → 6 lines with shots → Ready to edit → 5 clips → match → Make the cut → check → export.

| Step | Person | Waiting | Clicks | Chat | What happened |
|---|---|---|---|---|---|
| Plan → script and shots | ~1 min 20 s | 30 s | 7 | 1 | Angles in 7 s, formats in 5 s, script in 14 s. The format cards landed below the fold. |
| Ready to edit → match | ~1 min | 12 s | 6 | 0 | 5 of 6 matched. Line 4 "Pick the picture" (I filmed one screen recording). |
| Make the cut → check | ~2 min 20 s | 32 s | 8 | 3 | Line 4's picked picture was missing from the cut. "Use the plan" did nothing. The agent answered from the plan, not the cut. The cut was 16:9. |
| Export → end screen | ~30 s | 4 s | 3 | 0 | 1080×1920, 19.2 s, with sound. "Untitled video.mp4". |
| **Total** | **5 min 17 s** | **1 min 23 s** | **24** | **4 (3 corrections)** | |

**Video 2**: "Plan your next video" → a new story (tea before Slack) → angle 1 → Storytime ("like your video · Untitled video") → 1 tiny question → kettle-style shoot → export.

| Step | Person | Waiting | Clicks | Chat | What happened |
|---|---|---|---|---|---|
| Plan → script and shots | ~1 min 10 s | 24 s | 6 | 1 | It started blank: no last video and no style. The cards were below the fold again. |
| Ready to edit → match | ~50 s | 2 s | 7 | 0 | 5 of 6 matched, with one B-roll to pick. |
| Make the cut → check | ~1 min 40 s | 9 s | 9 | 1 | 16:9 again, so I asked for vertical again. The agent said "no clips on the timeline yet" and only resized the canvas, so 5 "Layout differs" items needed 5 "Use the plan" clicks. |
| Export | ~20 s | 4 s | 2 | 0 | 1080×1920, 24.3 s, with sound. Also "Untitled video.mp4". |
| **Total** | **4 min 11 s** | **39 s** | **24** | **2 (1 correction)** | Faster than Video 1, but only because nothing broke on line 4. Nothing carried over. |

**Real footage** (`~/Movies/Prelaunch/`, read only): the brief's five spoken lines were pasted and used as the script ("Use it as my script"), then 11 clips and 4 stills were dropped.

| Step | Person | Waiting | Clicks | Chat | What happened |
|---|---|---|---|---|---|
| Paste → Use it as my script | ~40 s | 5 s | 2 | 1 | The agent offered angles anyway and showed a tool refusal to the person. |
| Ready to edit → match | ~1 min | 14 s (13 min of footage) | 5 | 0 | 1 matched, 2 to choose, 2 missing (C299 and C307 aren't in the folder, as in prompt 11). The hook offered 2 takes, not the brief's. |
| Cut → export | ~1 min 20 s | 18 s | 4 | 1 | 16:9 from vertical footage. "Make it 4:3" worked. 1440×1080, 7.7 s, with sound; it is only in `_cobble-test/`. |
| **Total** | **3 min** | **37 s** | **11** | **2 (1 correction)** | |

**The 10 worst moments**, ranked by the time or confidence they cost:

1. **Line 4's picture vanished from the cut** (V1). Two lines shared one screen recording, so the builder gave all of it to line 3. Then "Use the plan" was a dead button, and the agent first said line 4 was fine. That cost 3 chat messages, about 2 minutes, and trust in the check.
2. **Every cut came out 16:9** (V1, V2, real), even for a Reel plan and vertical footage. The person said it every time.
3. **The agent misread the project** (V2): "There are no clips on the timeline yet" with 6 clips on it. It only resized the canvas and left 5 letterboxed shots.
4. **The whole app scrolls up** (prompt 20's open bug, V1 twice): the header vanishes and an empty band appears at the bottom. The root is `overflow: hidden`, which code can still scroll.
5. **The cards land below the fold** (V1, V2): after "Picked formats" the person sees text and no cards.
6. **The second video starts from zero**: a blank start, every video called "Untitled video" (Home, exports, "like your video · Untitled video"), and the second export's end screen names the wrong file.
7. **"Changed without asking: the face was taken to be in the upper third"** was shown 3–4 times a video with no time on it. That's 7 meaningless "Fine" clicks across two videos.
8. **"Use it as my script" still asks for an angle** (real run), shows an internal "Not done…" refusal, and reminds the person of it later.
9. **The Export dialog is the pro one.** The first button, Quick Export, is "Match source 640×360", which would undo the vertical fix.
10. **Small truths wrong**:
    - a caption says "slack" for "Slack";
    - the hook's wanted take isn't among the 2 offered;
    - C290 and C296 were classed as B-roll;
    - the stepper ticks "Check the cut" before it's checked.

**Views a founder would want that don't exist yet:**
- a Film view: the lines one at a time, plus the shots still to get (the "Film" step ticks itself);
- a timeline before filming: how long each line runs and where B-roll lands;
- a storyboard with frames per line;
- a phone-sized preview with Instagram's overlays (the captions sat over the screen recording);
- a side-by-side of two takes in Check the plan;
- a side-by-side of the cut against the inspiration or the last video;
- a list of past videos with real names.
