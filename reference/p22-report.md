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

## Part B: the canvas (views of the plan)

**How it works** (decisions 20–32).
- A view is a dock tab next to Script, Shot list and Inspiration. Make one from the + menu's "Make a view…" (the six templates, your saved ones, and "Describe your own…"), or ask Claude.
- `@` lists the video's views. The views are saved on the project beside the plan. Each has its own undo, and can be renamed, duplicated, deleted (with Undo), printed or saved as PDF, saved as PNG, or kept with "Save as my template".
- The plan stays the only copy. The view is sent the plan again after every change. Its edits are ordinary plan actions on the Script screen's undo.
- **Safety:**
  - The view runs in `sandbox="allow-scripts"` with no same-origin. The CSP is `default-src 'none'`, with images only from `blob:` and `data:`.
  - The editor checks every message: four calls, a fixed shape, lines that exist, and length limits.
  - A change also needs the person's own click or key, so a page Claude wrote can't edit the plan by itself.
  - `ask` fills the chat box; it never sends.
- **Agent tools:** `canvas_templates`, `canvas_create`, `canvas_update`, `canvas_read` and `canvas_look`. They are registered with the plan tools and labelled "Making a view". `canvas_look` is a PNG the view draws of itself inside the sandbox.
- **Playbook:** a "Views" section in AGENTS.md. Claude offers "Want a storyboard or a Film view for the shoot?" once, after the shots stage.

**The six templates** (shots: `p22-shots/canvas-*.png`):
- **Shot list:** a table you can edit, with a saved done tick per line.
- **Storyboard:** a drawn 9:16 frame per shot, and an "Inspiration" card for a studied reel.
- **Film view:** one line, big, with "Got it → next", arrow keys, "2 of 6", and phone width.
- **Timeline:** A-roll and B-roll rows on a ruler. Drag or Alt+arrows reorders the plan.
- **Phone preview:** the captions, with Instagram's buttons as dashed safe zones.
- **Compare:** the plan beside a studied reel or the last video, lined up by second.

A subagent wrote them against the contract; I reviewed them in the app.

**Real agent (Sonnet 5.5, Video 1's plan; shots `p22-shots/real-agent-*.png`):**

| Ask | What it made | Right? | Looked first? |
|---|---|---|---|
| make me a storyboard | the Storyboard template (10 s) | yes | yes, then offered Film view |
| a shoot-day checklist I can tick on my phone | its own page: 3 prep ticks and 6 shot ticks that save (16 s) | yes; it said the prep ticks don't save | yes, at 390 px |
| show my hook in three caption styles | its own page, started from Phone preview's source: Classic, Loud, Box (16 s) | yes | yes |

**Found and fixed on the way:**
- A plan change made while a view was open didn't reach it, because the store's change notice doesn't always carry a new plan object. The view now compares the plan's content.
- Loading the view tools eagerly broke the Inspiration tab's tests through import order, so they load lazily now.

**Known gap:** a view that navigates its own frame is caught on its second load and stopped ("This view tried to leave its page"). But Chrome sends that one request first; the e2e saw it reach 127.0.0.1. WebRTC isn't covered by CSP either. Both are untested beyond that and listed below.

**Checks (all PASS, all run):**
- `pnpm typecheck`;
- web `vitest` 3999 passed / 7 skipped, including 33 new canvas tests;
- `pnpm test`: core 7510, agent-bridge 219, agent 719. Desktop's `ingest-copy-checksum` timed out twice under load and passes 13/13 alone;
- `check:i18n:ui` and `check:i18n`;
- e2e:
  - `p22-canvas` 4/4: the six templates; edit and undo; the stand-in agent's own view, `canvas_look`, save as template and video 2; security. The security test made 0 requests to the listener, left the plan unchanged, left the URL and localStorage unchanged, and leaked nothing into the chat box;
  - `script-v2`, `p20`, `cobble-plan-a11y` and `p22-reload-keeps-plan`: 11 passed, 2 skipped.

## Ten lines

1. **Why I stopped, and how long:** both parts are done and checked. The clock here isn't reliable (the session log starts 10 Dec; the commits all sit on 23 Dec, 13:01–14:2x), so I can't give a measured time. By the work done it stayed inside the 8 h budget.
2. **Hosted Connect:** `hostedEditor()` needed https and never matched 127.0.0.1, and two Connect chips copied a `pnpm` command with no agent runner. Every entry point now opens the one hosted setup, with the token masked and steps that say what's missing.
3. **Stranger test:** 3:50 person-time and 1:55 waiting. Stuck on the live models bucket (1 of 15 files) and on a reload losing the plan (fixed). The real Claude Code paired by itself and wrote the plan.
4. **Leftovers fixed:** the token is out of the page; Continue waits for transcription; the export's "Your video" comes first; a 44 px chip; a deploy guard for the project name.
5. **PRs:** Part A https://github.com/cobble-ai/C1/pull/2 · Part B https://github.com/cobble-ai/C1/pull/3 (draft, into Part A's branch)
6. **Canvas:** a sandboxed HTML view of the plan with four checked, undoable calls that need the person's own click. No network, storage or editor access. Known gap: self-navigation leaks one request before it's stopped.
7. **Templates:** Shot list, Storyboard, Film view, Timeline, Phone preview, Compare. All open, edit the plan through the API, and work in light and dark.
8. **Real agent:** storyboard from the template, a phone checklist and three caption styles as its own pages. All three were right, and Claude looked with `canvas_look` before replying each time.
9. **NOT TESTED:** on Windows; in the desktop app's window; the Print/PDF and PNG buttons (built, never clicked in a test); WebRTC from a nested frame; views of very long plans (60 lines); Codex as the agent.
10. **First thing to try:** on Part B's branch, open a video at the shots stage and type "make me a storyboard", then + → Make a view… → Film view on your phone-width window.
