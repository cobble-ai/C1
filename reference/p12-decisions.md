# Prompt 12 decisions

- Part 0: Budget clock starts 18:47 NZDT; no new work after 22:47.
- Part 0: "Full suite" before a merge means what prompt 11 used: tsc, every package's vitest, the tool coverage and i18n checks, and the Cobble e2e specs (cobble-*.spec.ts). The upstream e2e set (618 tests, most failing before prompt 11) is not a merge gate.
- Part 1: Pages project renamed to `cobble`; package names stay `@openreel/*` so upstream merges still apply.
- Part 1: The `SHARE_SERVICE` binding and `functions/api/shares` are removed: nothing Cobble uses needs them (share links were upstream's media-share service).
- Part 1: `functions/api/proxy` stays: it points at no upstream service, only forwards a person's own key to ElevenLabs, OpenAI or Anthropic when they use those optional features, and is never called in the plan flow.
- Part 1: Upstream hosts (`api.openreel.video`, `openreel-3pq.pages.dev`) are gone from the build. Collaboration, cloud templates and share links use `VITE_COBBLE_CLOUD_URL`; with it unset (our deploy) the Collaborate button is hidden, cloud templates list nothing and a share link says it isn't available.
- Part 1: Analytics were already a no-op (useAnalytics); nothing to remove.
- Part 1: The browser speech models already came from huggingface.co, not the `openreel` R2 bucket. The model host is now the build setting `VITE_COBBLE_MODEL_BASE`; dev server and desktop app fall back to Hugging Face, a web build without it says "Speech models aren't set up on this site".
- Part 1: Bucket layout keeps Hugging Face's `<model>/resolve/main/<file>` under `models/`, so the worker's path template is unchanged.
- Part 1: The mirror includes the large model's 16-bit encoder (1.27 GB) besides the q4 files infra doc listed, because the worker asks for it on GPUs with 16-bit shaders; 15 files, 2.13 GB.
- Part 1: `scripts/upload-models.mjs` uses R2's S3 API with SigV4 written in plain Node (no AWS SDK) and streams multipart uploads, because three files are over wrangler's 315 MB upload limit. Credentials come only from the environment (an R2 API token the owner makes).
- Part 1: CORS, not CORP: Transformers.js fetches in CORS mode, so the bucket needs `Access-Control-Allow-Origin` for our origin; CORP is only checked for no-cors loads and R2 can't set it. Proven locally (models load with CORS and no CORP; without CORS they don't).
- Part 1: CORS origins are exact (`https://cobble.pages.dev`), never `*`; preview addresses are not listed, so models load only on the production address.
- Part 1: Headers add `X-Robots-Tag: noindex, nofollow` and `Permissions-Policy: loopback-network=(self), local-network=()` (the bridge is loopback only; LAN access is not wanted); plus a `robots.txt` that disallows all.
- Part 1: `_redirects` (`/* /index.html 200`) is removed: Pages flags it as an infinite loop and ignores it, and the app uses hash routes.
- Part 1: The hosted-build e2e runs the production build (`vite build`) with `VITE_OPENREEL_E2E=1` for the test hooks, served by `wrangler pages dev` (OPENREEL_E2E_PAGES_DIST), with the model base pointed at a local stand-in on 127.0.0.1:48611 that sends R2's headers.
- Part 1: Bug found only in the built site: `plan-actions.ts` registers the plan/* handlers on import but was outside core's `sideEffects` globs, so the production bundle dropped it and Continue failed with "Unknown action type: plan/set". Added to `sideEffects`, with a test that every module registering handlers is listed.
- Part 1: The e2e specs reach app modules by `/src/...` paths that only the dev server serves. For the production e2e build, `src/e2e-modules.ts` (only when VITE_OPENREEL_E2E=1 and not dev) gives the bundle's own module instances, and `scripts/e2e-module-shims.mjs` writes shims at those paths into the dist. Normal builds have neither.
