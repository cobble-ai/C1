# Prompt 13 report: a start, a middle and an end

Started 22:39 NZDT. Each decision is one line in `p13-decisions.md`, and the full clean-up list is in `p13-cleanup.md`.
I did not log in, deploy or publish anything. No real footage appears in the shots or the commits.

## Journey on arrival (Step 0)

On arrival the unit suite passed (web 3955, core 7480, desktop 873, agent 719, agent-bridge 167), and so did the production build (21 s).
`packages/core`'s typecheck was already failing in two test files (`code-overlay.test.ts`, `plan-clip-kind.test.ts`); I did not touch core.
A fresh profile was walked with no agent and with a fake one (`cobble-journey-before.spec.ts`, 44 shots in
`p13-shots/before/`, notes in `p13-shots/before/NOTES.md`):

- **First open:** the "Set up Cobble" screen asked for `<your cobble folder>` paths and `pnpm cobble`. Skip was the only way on,
  and the screen never came back.
- **Home:** "New project" and "New video" sat side by side with no hint of how they differ. "No projects yet. Start a new one."
- **New project:** it dropped the person into the full editor under upstream's "Welcome to OpenReel" tour, with no plan and no way to reach Script.
  Script had no button anywhere for a new project.
- **Status line:** with the agent ready, Home said "Paired · no agent found yet" while the editor said "Connected · Claude Code".
  With no agent it changed between "No agent connected", "● No agent connected" and "● Connecting".
- **The end:** "Export finished · Smart render: 0% copied", with no file location and no next step. Home's card still said "No picture yet".

## Before and after

| | Before | After |
|---|---|---|
| First open | `before/01-first-open-noagent.png` | `after/01-first-run-welcome.png`, `02-…about`, `03-…connect`, `04-…style` |
| Home | `before/02-home-noagent.png` | `after/05-home-empty.png`, `after/15-home-two-videos.png` |
| Start of a plan | `before/03b-editor-tour-noagent.png` (the editor under the tour) | `after/06-script.png`, `after/07-film.png` |
| Plan | `before/07-plan-noagent.png` (step pills) | `after/09-plan.png` (path bar) |
| After export | `before/12-after-export-noagent.png` | `after/14-after-export.png` (the end screen) |
| Agent status | `before/02-home-agent.png` | `after/16-pill-not-connected.png`, `17-…connecting`, `18-…connected` |
| Sample shoot | (straight into the editor) | `after/30-sample-new-video.png` … `30-sample-done.png` |

## What was built

- **First run (Part 1):** four screens: Welcome, About you, Connect Claude Code and Style.
  - Each can be skipped, and "Skip setup" skips the rest.
  - A reload resumes on the same screen. Answers are kept in the local `cobble-profile`, with `firstRunDone`.
  - "Run setup again" is in Settings.
  - Connect embeds the existing setup steps and has "Do this later".
  - Style is "Drop 1–3 videos you're proud of". It runs the existing style analysis and saves "My style".
  - The agent gets `read_profile`, and AGENTS.md and skill/SKILL.md read it first when scripting.
- **Home (Part 2):**
  - **Header:** one pill and a profile menu (Your style, Settings, Setup, and Sync only when sync is configured).
  - **Greeting:** "Hi Peter" and "What are you making today?".
  - **Cards:** "Plan a video" and "I've filmed it". The drop zone is in the second card, and a drop anywhere still works.
  - **Small entries:** "Open a blank editor" and "Try the sample shoot (about 2 minutes)".
  - **Grid:** stage labels with one next-step button each. Search appears past 8 videos, and an empty grid says "Your videos will show up here".
- **Pill mapping:**
  - **Claude Code connected ✓:** the bridge is paired, and an agent has checked in or the Claude Code check says ready.
  - **Connecting…:**
    - the first time the bridge is connecting;
    - paired while Claude Code is being checked;
    - paired with no answer yet, for up to 6 s.
  - **Claude Code not connected · Connect:**
    - the bridge is offline, refused (another tab) or an impostor (something else on the port);
    - the quiet retries after the bridge was not found;
    - paired, but Claude Code is missing, signed out, or has not answered after 6 s.
  - Connect opens the setup screen. The pill listens to the agent check itself, so Home and the editor now agree.
- **The path (Part 3):** `projectStage()` (`video-plan/project-stage.ts`) is the single source for the stage label, the button and the bar.
  - The bar (Plan → Film → Clips → Check the plan → Cut → Check the cut → Export) shows on Script, Film, New video, Plan, Making the cut and the editor.
  - Finished steps are ticked and clickable. It replaces prompt 11's step pills.
  - For "I've filmed it" and the sample, Plan and Film read "optional" instead of missing. A blank editor shows no bar until it has a plan.
  - Film has the shot checklist, "I've filmed it: add clips" and "Copy shot list". Script gained "Ready to film".
- **The end screen (Part 4):** after an export from a video that shows the bar, Cobble goes to `/project/:id/done`. The screen has:
  - the file playing with the sound off and "Your video is ready";
  - where the file went (Downloads, or Reveal in folder on desktop), with Download;
  - "N plan items still open" with Review;
  - an optional question: "Compared with how you usually make a video, this was…", with Much faster, A bit faster, About the same and Slower.
    The answer is saved locally with the date, the video's length and the minutes from New video to export. Settings has "Export my numbers" (JSON).
  - "Plan your next video" (same style, opens the script) and "Back to Home".

  On Home the video then reads Exported, with "Plan the next video".
- **The sample shoot (Part 5):** "Try the sample shoot" makes "Sample shoot" with the 4 sample clips (1.7 MB) and their words, and opens New video with the sample plan pasted.
  - The plan has a Pick one (the end line) and a face-top-screen-bottom layout.
  - The flow then runs New video → Plan → Make the cut → editor → Export → end screen.
  - There are 5 coach marks, one per screen, each with "Got it" and "Skip the tour" (a small new TourMark).
  - No agent is needed. The automated run takes 12–15 s. A person reading each mark would take about 2 minutes (my estimate, not measured).
- **Clean-up (Part 6):**
  - **Removed:**
    - upstream's Learn path (the lesson hub and lessons);
    - the AI, Pro and agent onboarding sheets and their host;
    - the old coach marks;
    - "Learn OpenReel…" and "Reset onboarding" from the menus;
    - the auto-starting "Welcome to OpenReel" tour on the web;
    - 7 desktop specs that only tested the removed screens.
  - About 7,600 lines are gone. `#/welcome`, `#/templates` and `#/recent` already went Home.
  - **Kept:** TemplateThumb (Templates uses it), the onboarding store (agents and the desktop main process read it), agent-flip,
    project-intent, and the native "Connect an AI Agent…", which now opens Cobble's setup.
  - **Copy:** 11 Cobble strings now say "video" instead of "project".

## Tests (all run)

- **Unit:** `projectStage` on every combination, the path for both kinds of video, the numbers export, the pill mapping and the new Home.
  On the merged main, `pnpm test` passed: web 3834, core 7480, desktop 873, agent 719, agent-bridge 167, plus the other packages. The web typecheck and the i18n check also passed.
- **e2e, fresh profile, no agent** (`cobble-journey.spec.ts`, 6 tests):
  - first run, filled once (with a reload) and skipped once;
  - Home;
  - the whole loop from Plan a video to Plan your next video, and Home's stage and button on both videos;
  - a returning person;
  - every pill state, driven through the bridge.
- **e2e, sample shoot** (`cobble-sample-tour.spec.ts`, 2 tests): the tour with all 5 marks, and Skip the tour.
- **Production build:** `cobble-journey` and `cobble-home` against the production build under `wrangler pages dev`: 19/19 PASS.
- **All Cobble e2e specs on the merged main:** 76 passed, 10 skipped (env-gated), 0 failed (9.8 min).
- **Fixes the e2e run found:** the path bar's steps are now 44 px tall (the a11y spec), plus two specs that still used the old labels.

## NOT TESTED

- The first run and the end screen inside the Electron desktop app, including Reveal in folder. Only the web was run.
- The style step with real videos. e2e only checks that the step shows and can be skipped; the analysis is the existing, tested one.
- Live Claude Code. The connected pill state was driven by the bridge, and the real-agent specs (`real-*.spec.ts`) were not run.
- The 2-minute estimate for a person doing the sample tour.
- Screen readers, beyond the a11y spec's checks.

## An account, and when it would be worth it

An account is worth it only when something must live off the computer. That means one of these: a person working on two
machines, handing a video to a collaborator, or Cobble keeping the numbers across reinstalls. Before that, it would need:

- a reason the local profile and style can't cover;
- a place to keep data that Cobble owns (it has none today; sync is the person's own service);
- sign-in that never touches their Claude login;
- a way to delete everything;
- a privacy note saying what leaves the computer (today: nothing).

Until one of those needs is real, the local profile and the "Export my numbers" file do the job without an account.

## Summary

1. I stopped because every part was finished. It ran from 22:39 to 23:50 NZDT, about 1 h 10 min, well inside the 6-hour limit.
2. The three most confusing things on arrival: two ways to start ("New project" and "New video") with no hint of the difference and Script hidden from both; the agent status telling three stories (Home "no agent found yet" while the editor said "Connected"); and an export that ended on "Smart render: 0% copied" with no file and no next step.
3. The first run has four skippable screens (Welcome, About you, Connect Claude Code, Style), resumes after a reload and is redone from Settings. The style step is included, because style learning already existed.
4. Home: one pill, a profile menu, a greeting, "Plan a video" and "I've filmed it", small entries for the blank editor and the sample, and a grid of videos with a stage and one next step each. The pill reads connected ✓, Connecting… or not connected · Connect.
5. The path bar shows on Script, Film, New video, Plan, Making the cut and the editor, all from `projectStage()`. Plan and Film are optional for "I've filmed it" videos, and a blank editor has no bar until it has a plan.
6. Every export from a planned or filmed video ends on `/done`: the video, where the file went, open plan items, an optional speed question (exportable as JSON), and "Plan your next video", which opens a new script and closes the loop on Home.
7. The sample shoot is the real flow with 5 coach marks and Skip the tour, and no agent. It takes 12–15 s automated and about 2 minutes for a person (estimate).
8. Removed: upstream's Learn path, the AI, Pro and agent onboarding sheets and their host, the old coach marks, three menu items, the auto "Welcome to OpenReel" tour, and 7 old desktop specs (about 7,600 lines).
9. NOT TESTED: the desktop app's first run and end screen, the style step with real videos, live Claude Code, the 2-minute estimate, and screen readers.
10. First thing to look at: open the site fresh and press "Try the sample shoot". The screen slot on its line 1 says "Pick the picture", because `broll-screen.mp4` is classed as B-roll, not screen.
