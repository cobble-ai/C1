# Prompt 22: Claude on the hosted site, and the Cobble canvas

PR #1 was merged, so both parts start from `origin/main`. Decisions are in `p22-decisions.md`.

## Part A: founders can use Claude on the hosted site

**Why it broke** (decision 3).
- `hostedEditor()` was true only on https, and never on 127.0.0.1. So prompt 21's `wrangler pages dev` check saw the `pnpm cobble` screens.
- On the real https site, Set up Cobble, the first run and Home's pill were right. But two later Connect buttons, the agent panel's chip and the Script header's chip, opened a popover that copied `pnpm --filter @openreel/agent-bridge start`. That command has no agent runner. The start box points at the header chip.
- The one-file bridge was fine all along (27/27 bundle checks). Nothing pointed people at it.

**Every entry point now, on a hosted address:**

| Entry point | Before | Now |
|---|---|---|
| First run, Connect step | hosted steps on https only | hosted steps |
| Set up Cobble (on its own, and Help menu) | hosted steps on https only | hosted steps |
| Home's pill | opened Set up Cobble | the same |
| Agent panel chip | copied the `pnpm` command | opens the hosted setup (44 px) |
| Script header chip and start box | copied the `pnpm` command | opens the hosted setup (44 px) |
| Out-of-date line | download plus copy | opens the hosted setup, with "out of date" |

- No `pnpm`, `claude mcp add` or "&lt;your cobble folder&gt;" appears on any of them (e2e).
- The command is shown with the token masked. Copy announces "Command copied".
- The steps say:
  - "Waiting for the bridge…";
  - "Bridge running, looking for Claude Code…";
  - "Claude Code isn't installed or signed in" (with the one-line fix);
  - "Connected · Claude Code".
- After 20 s, they say what's missing.

**The stranger test** (the production build under `wrangler pages dev`, a fresh Chrome profile, the real Claude Code on Sonnet 5.5).

| Try | What happened |
|---|---|
| 1 | Connected without trouble. Then transcription failed: **the live models bucket serves 1 of its 15 files**, so 0 matched and the talking clips read "B-roll". A reload then **lost the planned video**: auto-save never ran before the editor. Both are written up below. |
| 2 (final build) | First run, then download (the SHA-256 matched), then the copied command run in an empty folder. It paired by itself and ticked all three steps. Then story, angle, format, two tiny questions, Ready to edit, 5 clips, and Continue. Continue read "Transcribing… 0 of 3" and went on by itself. All 6 lines matched, the cut was vertical in plan order, and the export is 1080×1920 with sound (−22.7 dB). The file is named from the plan. |

- **Try 2's numbers:**
  - person-time 3:50 (3:30 by prompt 21's model, plus 20 s in Terminal);
  - waiting 1:55: 32 s of agent, 77 s of first transcription including the model download, and a 3 s export;
  - 21 clicks, 1 chat message, 0 corrections.
- For comparison, prompt 21's dev Video 1 had no first run and no Connect: 3:53 person-time and 0:39 waiting.

**Stuck moments:**
1. **Models missing on the live site.** The bucket needs `scripts/upload-models.mjs` run with Peter's R2 token. Until then, no hosted transcription. To go on with the test, the site was built against a local proxy to the same files.
2. **A reload lost the video.** Fixed: auto-save now runs on Script, New video and Plan. `p22-reload-keeps-plan.spec.ts` fails without the fix and passes with it.
3. **"Chrome is blocking this site"** showed before Connect, although the page paired. Fixed: it now shows only after a failed Connect.
4. **Connect was never needed.** The page pairs by itself once the bridge runs. That's fine; noted only because the step says to press it.

**The leftovers:**
- **The token** is in no text or attribute on the page (e2e checks `outerHTML`). Tests read it from the e2e build's hook.
- **Continue** waits for transcription, with "Continue anyway". The plan says "Transcribing… n of m" in place of "0 matched".
- **The Export dialog's** first choice is "Your video · 1080×1920". "Match source" sits below, with a quiet button.
- **The Connect chip** is 44 px. `cobble-plan-a11y` passes.
- **The deploy guard** refuses a project name that isn't in `wrangler pages project list`, and names `cobble` when given `cobble-390`. It prints the deployed and live addresses (5 unit tests). Nothing was deployed.

**Checks (all PASS, all run):**
- `pnpm typecheck`;
- `pnpm test` (web 3966, core 7510, every package);
- `check:i18n:ui`;
- `node --test scripts/pages-project.test.mjs scripts/check-deploy.test.mjs` (8);
- the bundle check (27/27);
- e2e:
  - `p22-hosted-connect` 3/3 (with `VITE_COBBLE_HOSTED=1`);
  - `cobble-hosted-setup` 3/3 (on the hosted e2e build under `wrangler pages dev`);
  - journey, sample tour, new video, plan flow, plan view, `cobble-plan-a11y`, `p21-founder-fixes` and `p22-reload-keeps-plan`: 21 passed, 5 skipped (gated on env).
