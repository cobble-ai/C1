# Prompt 21: a founder's first two videos, end to end

## Run log

**How it ran.** The real app ran with the real companion (as `pnpm cobble` starts it) and the person's own Claude Code on Sonnet 5.5, driven one step at a time in Chrome by `eval/founder-drive.mjs`. Each video was filmed from the plan Cobble wrote (generated shoots: retakes, a false start, screen recordings, B-roll; decisions 4 and 18). The real-footage run used `~/Movies/Prelaunch/`, read only.

**How it was measured.** Waiting is measured. Person-time is a model (`eval/founder-stats.mjs`): 3 s a click, 8 s per pick, 4 characters a second typed, 6 s per agent reply, 10 s per new screen.

**Before** (run 1, no fixes):

| Run | Person | Waiting | Clicks | Chat | What went wrong |
|---|---|---|---|---|---|
| Video 1 | 5 min 17 s | 1 min 23 s | 24 | 4 (3 corrections) | Line 4's picked screen recording was missing from the cut, and "Use the plan" did nothing. The agent answered from the plan, not the cut. The cut was 16:9. The format cards were below the fold. The app scrolled itself up twice. |
| Video 2 | 4 min 11 s | 39 s | 24 | 2 (1 correction) | Blank start, nothing carried over. 16:9 again. The agent said "no clips on the timeline" with 6 on it. 5 × "Use the plan". "slack" in the captions. "Untitled video.mp4" again. |
| Real | 3 min | 37 s | 11 | 2 (1 correction) | Asked for an angle after the person's own script. A tool refusal was shown to the person. 16:9 from vertical footage. |

**The 10 worst moments.**
1. The missing picture, with a dead "Use the plan".
2. 16:9 every time.
3. The agent misreading the project.
4. The app scrolling itself up.
5. Cards below the fold.
6. Video 2 starting from zero, with every video "Untitled".
7. Untimed "face assumed" items, which cost 7 "Fine" clicks.
8. "Use it as my script" still asking for an angle, plus the refusal shown.
9. The pro Export dialog, whose first choice is "Match source 640×360".
10. Small truths wrong: "slack"; the hook's wanted take not offered.

**Views that don't exist yet:**
- a Film view, one line at a time;
- a timeline before filming;
- a storyboard;
- a phone preview with Instagram's overlays;
- two takes side by side;
- the cut beside the last video.

## After (run 3, the same driver and the same stories)

| Run | Person | Waiting | Clicks | Chat | Corrections |
|---|---|---|---|---|---|
| Video 1 | 5:17 → **3:53** | 1:23 → **0:39** | 24 → **20** | 4 → **1** (the story) | 3 → **0** |
| Video 2 | 4:11 → **2:59** | 0:39 → **0:37** | 24 → **15** | 2 → **1** (the story) | 1 → **0** |
| Real | 3:00 → **2:42** | 0:37 → **~1:04**¹ | 11 → **11** | 2 → **1** (the script) | 1 → **0** |

¹ About 45 s of transcription the driver waited through by sleeping, so it wasn't logged.

**What each run showed:**
- **Every export:** vertical 1080×1920, with sound (−23.4 to −27.3 dB). The end screen names the file and where it went. Each video is named from its plan ("Sixteen days from empty to shipped, and what I skipped.mp4").
- **Video 1:** the cut follows the plan's order and layouts (6 of 6). A shared screen recording is split, and the check says so, with the moment.
- **Video 2:**
  - It opens with "Last video: … · 20 s · Skip list countdown · exported 6 minutes ago".
  - The last format comes first as "your last one · like your last video".
  - Sonnet is kept, the cut is vertical without being asked, all 7 lines matched, and the captions read "Slack", with capitals, full stops and a break at every line.
- **Real run:** vertical from vertical footage, with no chat. 1 matched, 2 to choose, 2 missing, as before (C299 and C307 aren't in the folder). The new export is only in `_cobble-test/`.

**Screenshots** (1440×900, synthetic footage only, in `reference/p21-shots/`):
- `formats-*`, `check-*` and `next-video-*`, for Part 2;
- `home-streak-*`, `done-*` and `script-start-last-video-after`, for Part 3.

**Hosted check** (the production build from `deploy-cobble.mjs --dry-run`, served by `wrangler pages dev` on 127.0.0.1:5420; no deploy, no login). Video 1 came in at 3:47 person-time, 12 s waiting, 21 clicks, no agent. The differences:
- **The 4-step first run** shows (dev's test flag hides it).
- **Connect can't work for a hosted person.**
  - The first run and "Set up Cobble" show only `claude mcp add` with "&lt;your cobble folder&gt;" and "Looking for pnpm cobble…".
  - The bridge command is only in the chip's clipboard. That command (`pnpm --filter @openreel/agent-bridge start`) has no agent runner, so the panel waits on "looking for Claude Code or Codex" for ever.
  - I paired it exactly as that command says, then finished Video 1 without the agent: I pasted the same script and set 4 layouts by hand.
- **From Ready to edit on, it was identical to dev:**
  - transcription about 5 s;
  - 6 of 6 after the same 2 picks;
  - the same 2 changes at the same moments;
  - the same export (1080×1920, 19.8 s, −23.6 dB).
  - The name was cut at 60 characters, so the file name ends in "…".

**Risks found on the way:**
- The pairing token sits in a screen-reader-only element, so a screen reader reads it aloud. The chip's own comment says it is never shown.
- In dev, a hot reload at Check the plan once left a blank project under the same id, which auto-save then saved over the real one (decision 17).
- "Continue" works before transcription starts, and Check the plan then says "0 matched · 5 missing" for about 40 s.

**Checks:**
- `pnpm typecheck`, `pnpm check:i18n:ui` and `pnpm test`: see the PR.
- e2e, run here: `p21-founder-fixes` (new, 2/2), `p21-second-video`, plan-flow, plan-check, journey, new-video, agent-panel and plan-view all pass.
- `cobble-plan-a11y` fails on "Connect an agent" (28 px). That chip is unchanged by this branch.

## Ten lines

1. **Why I stopped:** all four parts were done, in about 1 h 45 min (03:00 to 04:45 NZDT), well inside the 7 hours.
2. **Video 1:** person-time 5:17 → 3:53, waiting 1:23 → 0:39, clicks 24 → 20, chat 4 → 1, corrections 3 → 0.
3. **Video 2:** person-time 4:11 → 2:59, waiting 0:39 → 0:37, clicks 24 → 15, chat 2 → 1, corrections 1 → 0. It is faster than Video 1 (2:59 against 3:53), and 0 corrections from Ready to edit to export.
4. **Real footage:** person-time 3:00 → 2:42, chat 2 → 1, no corrections; vertical, with sound, exported only to `_cobble-test/`.
5. **Fixed:**
   - the shared picture and the dead "Use the plan";
   - 16:9 (new videos take the last export's shape, vertical first);
   - the agent misreading the cut (the canvas tool re-lays out and reports);
   - the app scrolling up;
   - cards below the fold.
   - Also: captions, video names, untimed "face assumed" items and the refusals shown to the person.
6. **Not fixed:**
   - hosted Connect (in `packages/agent-bridge/` and the setup copy; Peter decides the hosted bridge);
   - the pairing token in a screen-reader element (agent-bridge area);
   - the pro Export dialog (a design call);
   - "Continue" before transcription;
   - "Use it as my script" now offers format cards instead of angles.
7. **Video 2 carries over:**
   - the last-video line, which opens that video;
   - the style and the model;
   - the last format first;
   - the canvas;
   - style notes (at most 5, deletable, read by the agent and the cut builder);
   - the streak, "I posted it" and "faster than the last", which goes into Export my numbers.
8. **Hosted check:**
   - the first run shows;
   - the agent can't be connected with what the page offers;
   - everything from Ready to edit to the exported file matched dev.
9. **NOT TESTED:**
   - Video 2 and the real run on hosted;
   - style notes learned from a real person's hand edits across videos (unit and e2e only);
   - a streak across real weeks;
   - Codex and Cursor;
   - light mode;
   - the e2e suite outside the plan specs.
10. **Draft PR:** https://github.com/cobble-ai/C1/pull/1
