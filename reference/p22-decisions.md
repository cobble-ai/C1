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
