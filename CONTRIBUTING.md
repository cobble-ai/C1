# Contributing to Cobble Desktop

Thank you for helping. These are the rules that keep Cobble working for the people who use it.

## Set up

```sh
pnpm install
pnpm cobble          # the editor and the local companion
```

Use a Chromium browser. Copy `.env.example` to `.env.local` only if you need one of its options. The defaults run everything locally, with no keys.

## Before you send a change

- **Tests for everything.** Add or update tests beside the code (`*.test.ts`), and an end-to-end test in `apps/web/e2e/` for anything someone clicks. Say which tests you ran. A test you did not run is not a pass.
- **Run the suite.**
  - `pnpm --filter @openreel/web test`
  - `cd packages/core && pnpm exec vitest run`
  - `cd packages/agent-bridge && pnpm exec vitest run`
  - The Cobble end-to-end tests: `cd apps/web && OPENREEL_E2E_PORT=<a free port> pnpm exec playwright test -c playwright.audit.config.ts e2e/cobble e2e/agent-bridge`
- **Agent tools.** A new tool goes in `packages/agent-bridge/src/tools.ts` and gets a handler in `apps/web/src/agent-bridge/`. It also needs plain words in `agent-work.ts`. If it changes how the agent should work, update both `skill/SKILL.md` and `AGENTS.md`; they hold the same playbook.
- **Words people see.** Keep them short and plain. Say "clips" or "footage", never "takes". Only black, white and grey text in the interface.
- **No secrets.** Never commit keys, tokens or passwords, not even in tests: use obviously fake values. Configuration comes from environment variables; add each new one to `.env.example` with a placeholder value.
- **No network by default.** Nothing may call out unless the person configured it or asked for it. `e2e/cobble-local-only.spec.ts` must keep passing.
- **Licences.** Add each new dependency to `LICENSES.md`. Nothing under GPL or AGPL.
- **Agent logins.** Never take, store or forward someone's Claude, ChatGPT or Cursor login or token.

## Sending it

Open a pull request against `main`. Describe what changed, why, and which tests you ran. Keep one change per pull request.
