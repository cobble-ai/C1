# Prompt 12 report: a private web version Sid can use

Started 18:47 NZDT. Every decision is one line in `p12-decisions.md`. Nothing was deployed, published or logged in to;
the Cloudflare steps are in `DEPLOY-WEB.md` for the owner to run.

## State on arrival (Step 0)

- **Production build:** `pnpm build` PASS (39 s, 889 files, 58 MB). The largest file is the 21.6 MB onnxruntime WASM,
  under Pages' 25 MiB limit.
- **Pointing at upstream OpenReel:**
  - `wrangler.toml`: project `openreel`, a `SHARE_SERVICE` binding to `openreel-cloud`, and comments about the
    `app.` / `motion.openreel.video` domains.
  - `functions/api/shares`: upstream's media-share proxy.
  - `config/api-endpoints.ts`: `https://api.openreel.video` (collaboration, cloud templates) and
    `https://openreel-3pq.pages.dev/api` (share links).
  - `openreel-r2-cors.json`, which allows `app.openreel.video`, and the web `deploy` scripts (`--project-name=openreel`).
  - The `openreel` R2 bucket was named only in `whisper-tiny-r2.md`. The worker already fetched models straight from
    `huggingface.co`.
  - Analytics were already a no-op.
- **What the bridge needed:**
  - `tsx` at run time: `bin/cobble-mcp.mjs` registers tsx, and `pnpm --filter … start` runs `tsx src/main.ts`.
  - The workspace packages `@modelcontextprotocol/{server,node}`, `ws` and `zod`.
  - The repo itself: AGENTS.md as the playbook, `.cobble/` for the session and the speech model.
  - Native modules: none required. `ws` can use the optional `bufferutil` and `utf-8-validate`.
- **How the headless agent starts** (`agent-runs.ts`):
  - It runs `claude -p --output-format stream-json --verbose --mcp-config <tmp>/mcp.json --strict-mcp-config --tools ""
    --allowedTools=<cobble tools> --permission-mode dontAsk --append-system-prompt <playbook>`, with the prompt on
    stdin. Codex runs with `codex exec --json`.
  - It finds `claude` through `PATH`, `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin` and `~/.npm-global/bin`.
  - macOS and Linux only in practice. On Windows, `execFile("claude")` does not find `claude.cmd`, a `.cmd` cannot be
    spawned without a shell, the long system prompt cannot pass through cmd.exe, and `HOME` is unset.
- **Bridge origins:** `--editor-origin` / `COBBLE_EDITOR_ORIGIN` (comma-separated) existed for `main.ts` (stdio mode). With
  none given, the default was `app://openreel` plus `localhost:5173`.
- **Setup screen:** only for `pnpm cobble`. It said "Looking for pnpm cobble…" and offered repo-path commands.

## Part 1: a production build that works from a real address (PASS)

- **Upstream removed:** the project is now `cobble` with no `SHARE_SERVICE`, no `functions/api/shares` and no upstream
  domains. Collaboration, cloud templates and share links need `VITE_COBBLE_CLOUD_URL`; without it they are hidden or say
  "…aren't available on this site". `_redirects` is gone because Pages flagged it as a loop. The old `deploy` scripts are
  replaced.
- **Hosts:** every Cobble spec ran against `wrangler pages dev` on the production build: 70 passed and 1 failed (a
  wording regex, since fixed). The only hosts the app contacted were the site, the model host and `ws://127.0.0.1` (the
  bridge).
- **Models:**
  - Set by `VITE_COBBLE_MODEL_BASE`. Without it the app says "Speech models aren't set up on this site". Hugging Face is
    used only in dev and the desktop app.
  - `scripts/upload-models.mjs` uploads the 15 files (2.13 GB) to R2 through the S3 API, with plain-Node SigV4 that
    passes AWS's published test vector.
  - **CORS, not CORP:** under COEP `require-corp`, a CORS-mode fetch needs only `Access-Control-Allow-Origin`. Tested:
    models load with CORS and no CORP, and fail without CORS.
- **Headers:** X-Robots-Tag noindex, nofollow; Permissions-Policy `loopback-network=(self)`; robots.txt disallows all.
- **Bug found by running it as production:** `plan-actions.ts` was outside core's `sideEffects`, so every `plan/*` action
  was dropped from the bundle. Fixed, with a test that fails without the fix.

## Part 2: the bridge as one file (PASS on Mac; Windows CI written, not run)

- **The file:** `cobble-bridge.mjs`, 1,436,036 bytes, built with esbuild. It needs no node_modules, checks for Node 22
  first, and embeds AGENTS.md. It ships at `/bridge/` with `SHA256.txt`.
- **Origins:** `--editor-origin` is repeatable and has no default. A wildcard, a missing origin and a wrong origin are all
  refused (tested).
- **Windows:** support for `claude.cmd` and npm shims, `--append-system-prompt-file`, and `taskkill`. The bundle test ran
  27/27 on Node 22.19 and 24.13; `bridge-windows.yml` was not run.
- **Setup screen on the hosted address:**
  - Steps: the browser (only outside Chrome or Edge), Claude Code, download with the SHA-256, and one command with Copy,
    then Connect.
  - Connect raises Chrome's Local Network Access prompt from the click. Blocked and allowed were both tested by making
    Chrome treat the local site as public.
  - A reload stays paired.
- **Bug fixed:** Ctrl+C hung while the editor was connected.

## Part 3 and 4: deploy docs and the page for Sid (written; the deploy itself is the owner's)

`DEPLOY-WEB.md`, `pnpm deploy:cobble`, `scripts/check-deploy.mjs` and `docs/early-access-setup.md` (with 3 screenshots
from the local production build) are written. The deploy script was tested with `--dry-run`: with no model address it
refuses, and with one it builds and prints the deploy command. `check-deploy.mjs` passes its 3 tests. The message to Sid
is in `docs/early-access-message.md` (73 words).

## Part 5: as Sid will (PASS)

**Setup:** a fresh Chrome profile, an empty temp folder, Node 22.19, `wrangler pages dev` on the hosted build, the bridge
downloaded from the site and started with the command shown on screen, and the real `claude`.

| Step | Time |
| --- | --- |
| Open the site | 0.9 s |
| Download | 0.1 s |
| Run the command | 0.2 s |
| Connect | 2.1 s |
| Drop clips and paste the plan | 3.6 s |
| Continue to an exported, checked cut | 9 s |
| Ask "What doesn't match my plan?" | 7.1 s |

**Result:** the agent used `plan_check` and answered from it ("5 of 6 lines match…"). The test found no stuck point. The
real risks are outside the browser: Node 22 must already be installed (Claude Code's native installer does not bring
it), and the file must land in Downloads. The page and the setup screen both say so.

## NOT TESTED

- **Anything on Cloudflare:** Pages, Access with one-time PIN, R2 CORS live, r2.dev rate limits, and `check-deploy.mjs`
  or `upload-models.mjs` against a real account. There is no account and no login, by rule.
- **Windows:** `bridge-windows.yml` is written and was never run. The npm-shim check needs Windows.
- **Chrome's prompt on a real public address:** emulated with `--ip-address-space-overrides`. Edge was not tried.
- **The browser step's message in Safari or Firefox:** not run.
- **The Node-version refusal on a real Node older than 22:** none installed. The check is unit-tested only.
- **A fresh machine with a first-time Claude Code sign-in:** the run used this machine's signed-in `claude`.

## Ten-line summary

1. Stopped because every part is built and tested, or marked NOT TESTED. It ran 18:47 to 19:40 NZDT, about 53 minutes, well inside 4 hours.
2. Upstream: the `openreel` project name, `SHARE_SERVICE`, the share function, `api.openreel.video`, `openreel-3pq.pages.dev`, the `app.openreel.video` CORS rules and the deploy scripts. All were removed, or now need `VITE_COBBLE_CLOUD_URL`.
3. Hosts: only the site itself, the model address (`VITE_COBBLE_MODEL_BASE`) and `ws://127.0.0.1` (the bridge). Verified across 71 specs on `wrangler pages dev`.
4. Models: R2 bucket `cobble-models`, 15 files (2.13 GB) via `upload-models.mjs`. CORS (exact origin) is enough and CORP is not needed under COEP. Locally they load with CORS and fail without it.
5. Bridge: one file, 1.44 MB, Node 22 or newer. Mac PASS (27/27 on Node 22 and 24, plus the Sid run). Windows CI written, not run.
6. Setup screen on a hosted address: 4 self-ticking steps and Connect, which raises Chrome's loopback prompt. Blocked and allowed were tested with the site treated as public; a reload stays paired.
7. Your commands: `pnpm wrangler login`; `pnpm wrangler r2 bucket create cobble-models`; `… dev-url enable`; `… cors set --file infra/cloudflare/cobble-models-cors.json`; `node scripts/upload-models.mjs`; `pnpm wrangler pages project create cobble`; `VITE_COBBLE_MODEL_BASE=… pnpm deploy:cobble`; set up Access; `node scripts/check-deploy.mjs https://cobble.pages.dev --models …`.
8. Cost: $0 at this scale (R2 free 10 GB and free egress; Pages free; Access free up to 50 users).
9. NOT TESTED: anything on Cloudflare, Windows, Chrome's prompt on a real public address, Safari or Firefox, a real Node older than 22, and a first-time Claude Code sign-in.
10. Most likely to trip Sid up: not having Node.js 22 installed, since Claude Code's installer doesn't bring it. Next after that, the file not being in Downloads when the command runs.
