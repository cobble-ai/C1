# Sid: building Cobble Desktop with Peter

Welcome in. This page is for you; `WORKING-TOGETHER.md` (next to it) has the rules for you and your agent. Have your agent read both before it changes anything.

## What Cobble Desktop is, right now

It's an editor that runs in the browser, driven by the person's own Claude Code through a small "bridge" on their computer. The edge is that **the creator's plan reaches the edit**:

1. **Plan:** what happened → angle → format and hook → script → shots. Claude asks tiny questions and never makes things up. You can paste reel or profile links for inspiration.
2. **Film.**
3. **Ready to edit:** drop the clips. Cobble matches them to the plan and builds the cut.
4. **Check the cut** against the plan, then export.

**The goal until Fri 15 Jan:** at least 3 of 5 early-access founders edit a **second** real video without being asked. Every change should help someone get to that second video.

The private site is at `https://cobble-390.pages.dev`. Peter adds your email to its sign-in list.

## Set up on Windows (about 30 minutes)

1. **Install:**
   - Node 22 (nodejs.org, the LTS installer);
   - Git for Windows;
   - pnpm (`npm install -g pnpm`);
   - Claude Code, signed in;
   - Chrome or Edge.
2. **Get the code:**
   ```sh
   git clone https://github.com/cobble-ai/C1.git cobble
   cd cobble
   pnpm install
   ```
3. **Run it:** `pnpm cobble` starts the editor and the bridge together. Open the address it prints in Chrome.
4. **Pair:** follow the setup screen. If anything on Windows breaks, that's useful: write down exactly what you saw. Windows has barely been tested, so you're the first real tester.
5. **Point your agent at the rules:** start every session with "Read `docs/team/WORKING-TOGETHER.md` and `CLAUDE.md`, then …".

## How your work reaches the app

1. Make a branch: `git switch -c sid/<topic> origin/main`.
2. Do the work, with your agent if you like.
3. Run the checks (`pnpm typecheck`, `pnpm check:i18n:ui`, `pnpm test`) and take screenshots for anything visual.
4. Push the branch and open a pull request. The template asks for what changed, the checks you ran, screenshots, and "What Peter does now".
5. Peter reviews and merges. Only `main` gets deployed, and only Peter deploys.

You can't break the live app from a branch, so try things freely there.

## Where you help most (pick any)

1. **Windows.** Get Cobble running end to end on your PC: setup, pairing, a plan, Ready to edit, a cut, export.
   - Fix what's yours to fix (docs, scripts, Windows paths).
   - Write up the rest as issues with exact steps.
   - Several founders may be on Windows, and nobody has tried it yet. **This is the most valuable thing right now.**
2. **Words.** Every screen's copy: the start, the stage cards, empty states, errors, the early-access guide (`docs/early-access-setup.md`) and message (`docs/early-access-message.md`). You know how creators talk.
3. **Brand in the app.** Mascot moments, polish that follows `docs/design/`, and light mode once the tokens move to `docs/design/tokens/`.
4. **The founder kit.** A sample shoot and plan that shows Cobble at its best, and the "founding creators" onboarding.

**Ask Peter before starting:** the bridge, the plan and cut logic, the agent's playbook, dependencies, deploys. `WORKING-TOGETHER.md` lists them all.

## When you're stuck

Message Peter with the branch name and one line. A draft pull request with a question in it works too.
