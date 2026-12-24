# Prompt 22: decisions

Peter was not asked anything. Each decision below says what I chose and why.

## Part A: hosted Connect and the leftovers

1. **Start.** PR #1 (`t3/p21-founder-run`) was merged into `main` (52ad942a). So Part A starts from `origin/main`, and its pull request goes into `main`.
2. **Step 0.** Typecheck passed on the start commit. The only failures in the first `pnpm test` came from my own half-written `hosted.test.ts`, which was being edited while the suite ran. Nothing in the start commit was broken.
3. **Why hosted Connect broke.** Two causes.
   - `hostedEditor()` was true only on https, and never on 127.0.0.1. Prompt 21's check served the production build with `wrangler pages dev` on http://127.0.0.1. So every screen there took the `pnpm cobble` path: `claude mcp add`, "&lt;your cobble folder&gt;", "Looking for pnpm cobble…".
   - On the real https site, Set up Cobble, the first run and Home's pill would show prompt 12's `HostedSetup`. But two Connect buttons never went to it. Both were added after prompt 12: the agent panel's chip, and prompt 20's compact chip in the Script header, which the start box points at. Their Connect opened a popover whose copy button wrote `connectCommand()`. That always returned `pnpm --filter @openreel/agent-bridge start`, which has no agent runner.
   - So the setup screens, the first run and Home's pill were right on https. The panel chip, the header chip and the start box were wrong everywhere.
4. **What "hosted" means now.** Any http(s) address that isn't this computer counts as hosted. So does a production build served from this computer, because `wrangler pages dev` serves the real site. Three things stay local: `pnpm cobble`'s dev server (`VITE_COBBLE=1`), e2e builds (`VITE_OPENREEL_E2E=1`), and the desktop app (its own scheme). `VITE_COBBLE_HOSTED=1/0` still forces it either way.
5. **One way to connect.** On a hosted address, the chip's Connect and the out-of-date line's "Restart the bridge" both open the same hosted setup. The chip shows no popover, command or token. `connectCommand()` itself returns the `node cobble-bridge.mjs` command when hosted, so nothing can copy `pnpm` there.
6. **The bundle.** `cobble-bridge.mjs` already had `AgentRuns`: it finds Claude Code and Codex and runs them with Cobble's tools on the allowed list. It also has prompt 18's build stamp, sent on pairing. `scripts/test-bridge-bundle.mjs`: 27 passed, 0 failed. The bundle was fine; the page never pointed people at it.
7. **Plain-words states.** These are `connectStep()` in `services/hosted.ts`:
   - "Waiting for the bridge…";
   - "Bridge running, looking for Claude Code…";
   - "Claude Code isn't installed or signed in", with the one-line fix (the install line or `claude`) and Check again;
   - "Connected · Claude Code";
   - "out of date".
   
   After 20 s on waiting or looking, the line says what is missing. Every other line already named its problem.
8. **The pairing token.**
   - The screen-reader-only `agent-bridge-token` element is gone.
   - The hosted command is shown as `COBBLE_BRIDGE_TOKEN=•••••• node cobble-bridge.mjs …`.
   - Copy, or selecting the text and copying it by hand, puts the real command on the clipboard. "Command copied" is announced.
   - Tests read the token from the e2e build's hook (`__openreelE2E.bridgeToken()`), which only `VITE_OPENREEL_E2E=1` builds have. `eval/variations.mjs` now starts its editor with that flag.
9. **Continue before transcription.**
   - While clips are being transcribed, Continue reads "Transcribing… 2 of 5". Pressing it waits, and the screen goes on by itself when transcription finishes. A quiet "Continue anyway" goes now.
   - The plan's counts read "Transcribing… n of m. Lines find their clips as each one finishes." until something matches, so "0 matched" never means "not transcribed yet".
10. **The pro Export dialog.**
    - The project's own preset was already selected first, but it was named "Project settings", and a "Match source" card with an orange Quick Export sat above everything.
    - Now the first choice reads "Your video" (with its size, 1080×1920 for a vertical video) and is the default.
    - "Match source" moved below the presets, with a quiet "Export at the source size" button. That leaves one main action, the dialog's own Export.
11. **The 44 px chip.** The Connect / Restart button is now a 44 px transparent target, with the 24 px chip drawn inside it. Negative margins keep the line's height.
12. **The deploy guard** (the prompt asks for it; WORKING-TOGETHER's deploy area).
    - `deploy-cobble.mjs` now runs `wrangler pages project list` with the person's own Wrangler session. It never logs in.
    - It refuses when `COBBLE_PAGES_PROJECT` isn't one of the listed projects. When the name is a project's address (`cobble-390`), it names the right project.
    - After the upload it prints the deployment's address and the live address.
    - The dry run doesn't call Cloudflare, so it only says it would check.
    - The parser is unit-tested in `scripts/pages-project.test.mjs` (`node --test`, like the other script tests). Nothing was deployed.
    - `DEPLOY-WEB.md` says the project is `cobble` and `cobble-390` is only its address.
13. **The founder driver** has `COBBLE_FOUNDER_BRIDGE=none`, so the stranger test runs no companion from the repository: only the downloaded file.
14. **Bridge port in the stranger test.** The page's default bridge port is 47321, which the standing rules keep free. The stranger test opens the page with `?bridgePort=47420`, and the page's command then carries `--port 47420`. That's the one difference from a real stranger.
15. **The models bucket is nearly empty.**
    - On the stranger test's first try, transcription failed. `https://pub-b2856c75df2b46d9a505377060517b36.r2.dev/models/` serves 1 of the 15 files `scripts/upload-models.mjs` mirrors (whisper-tiny's `config.json`). Every whisper-large-v3-turbo file, the editor's default, answers 404.
    - The downloaded bridge has no whisper.cpp, so on the live site no browser can transcribe today.
    - Uploading needs Peter's R2 token, so I didn't. It's the first thing in his "do now".
    - For the rest of the test, I built the site with its model address on a local proxy. The proxy forwards to the same files on Hugging Face (public, no login) and adds the CORS header the bucket gives `cobble-390.pages.dev`.
    - The bridge's message for a missing speech engine no longer says to run `pnpm cobble`.
16. **A reload lost the whole video** (stranger test, first try).
    - Auto-save only started when the editor mounted. So a video planned on Script, New video and Plan was never saved, and a reload brought back a blank project, which auto-save then kept.
    - Prompt 21 saw this once and blamed the dev server (its decision 17). That was wrong.
    - Auto-save now starts on those screens once the project is open. `p22-reload-keeps-plan.spec.ts` fails without the fix and passes with it.
    - The stranger test was then redone from the start: fresh profile, empty folder, and the build with the fix.
17. **"Chrome is blocking this site"** showed before Connect was pressed, in both tries. The headless profile answered "denied" to the permission query, yet the page paired. The line now shows only after Connect was pressed and nothing paired.
18. **Person-time for the stranger test.**
    - It uses prompt 21's model (`eval/founder-stats.mjs`) for the clicks, the three first-run screens and the Connect steps.
    - The model has no step for the Terminal, so I added 20 s by hand: open Terminal, paste, Enter.
    - The stats script now takes the export's file as the first download after Export. The bridge download had been read as the export.
19. **The stranger test's clips.** As in prompt 21 (decisions 4 and 18), the agent wrote a new plan, so the shoot was generated from it: retakes, a false start, a screen recording and B-roll. Footage is synthetic, so the shots in `reference/p22-shots/` contain nothing real.

## Part B: the canvas

20. **Where a canvas is saved.**
    - On the project as `project.planCanvases`, beside `videoPlan`, not inside it.
    - Plan undo restores whole `videoPlan` snapshots. A canvas inside the plan would go back whenever a plan edit was undone.
    - Beside the plan, a canvas has its own undo (title and page, per canvas, this session) and the plan keeps the editor's undo.
    - A template canvas stores only the template id, so it always draws with the current template. A custom canvas stores its page.
21. **"View", not "canvas", in what people read.** The tab, the + menu ("Make a view…"), the `@` group ("Views") and the agent labels ("Making a view") all say view. The tools keep the prompt's names (`canvas_*`). The editor already has `edit_canvas`, which sets the frame size; the new web module is `view-tools.ts` so the two never mix.
22. **Templates are canvases.** The six templates are HTML pages in the same sandbox, with the same `window.cobble` as Claude's own. `canvas_templates` with `source` returns a template's HTML to start from. A subagent wrote the six pages against the contract in `canvas-types.ts`, in a worktree. I checked and merged them.
23. **What counts as a change from the person.**
    - A canvas's script can post anything at all, so every message is checked in `canvas-validate.ts`: one of four calls, a fixed shape, lines that exist, and length limits.
    - A change to the plan also needs the browser's user activation in the editor. A click or key inside the sandboxed frame activates its parent; a script alone can't.
    - So a canvas Claude wrote can't rewrite the person's lines by itself on load. It changes the plan only when the person clicks or types in it.
24. **`ask` fills the chat box; it does not send.** A canvas never talks to Claude by itself. The person reads the words and presses send.
25. **"Done" ticks are per line.** The Shot list template ticks a line, and Film view's "Got it" ticks the line it shows. Ticks are kept in the plan's checklist under `line:<id>`, through `setShot(lineId, {done})`, so the four calls stay four. The older Shot list tab keeps its per-shot ticks.
26. **Print and PDF.** The sandbox has no `allow-modals`, so a canvas can't open a print dialog. Print and PNG both use the canvas's own picture (the one `canvas_look` returns), drawn inside the sandbox. Print then prints that picture from a page of ours, and "Save as PDF" is in Chrome's print dialog. A printed canvas is therefore a picture, not selectable text.
27. **`canvas_look` draws inside the sandbox.** The runtime serialises the page into an SVG `foreignObject`, with images redrawn as data URLs and the token values carried over, and posts back a PNG. When the canvas isn't on screen, `canvas_look` mounts it off screen at the width asked (390 for a phone, 720 by default).
28. **Images in a canvas.** Reel frames and clip thumbnails are sent as Blobs. The canvas turns them into its own `blob:` URLs, because an opaque-origin frame can't load the editor's blob URLs. Reel frames are only the reel's cover through the bridge; Compare uses the reel's transcript split into timed pieces.
29. **Navigation.** The sandbox blocks top navigation, popups and forms. A canvas that navigates its own frame is detected by its second load: the frame is emptied, and the view shows "This view tried to leave its page, so Cobble stopped it." Chrome sends that one request before it's stopped. This is in NOT TESTED / known gaps, along with WebRTC, which CSP doesn't cover.
30. **The offer after the shots stage.** It is made once per video, through the chat's context, only when the video has no view yet: "Want a storyboard or a Film view for the shoot?" with script_offer_choices. Which videos were offered is remembered on this device.
31. **"Save as my template"** keeps the page on this device (localStorage), not in the project. A canvas made from it on another video gets its own copy, so deleting the template later doesn't break it.
32. **The stand-in agent** gained `$canvasId`: the last view id a tool named in its reply. A playbook can then make a view and look at it in one run.
