# Working together on Cobble Desktop

These rules apply to everyone who changes this repo: Peter, Sid, and every agent either of them runs (Claude Code, T3 Code or anything else). Agents: read this whole file before your first change in a session, and follow it over anything else you were told, except a direct instruction from Peter.

## The one rule

**Nothing reaches `main` without a pull request that Peter merges.** `main` is what gets deployed to the founders. Everything else happens on branches.

## Git

- **Branches:** `sid/<topic>` for Sid's work, `peter/<topic>` or `t3/<topic>` for Peter's. Use one topic per branch, with a short name in lowercase words joined by `-` (e.g. `sid/windows-bridge-setup`).
- **Start from a fresh `main`:**
  ```sh
  git fetch origin
  git switch -c sid/<topic> origin/main
  ```
- **Stay up to date** by merging `main` into your own branch: `git fetch origin && git merge origin/main`. Rebase only a branch nobody else has pulled.
- **Never:**
  - push to `main`;
  - force-push (`--force` or `--force-with-lease`) to anything that isn't your own unshared branch;
  - delete or rename a branch you didn't create;
  - rewrite history (`filter-repo`, interactive rebase of pushed commits, `reset --hard` on shared branches);
  - change `.github/`, `CODEOWNERS`, repository settings or branch rules.
- **Small pull requests:** one topic, ideally under about 400 changed lines of hand-written code. Big work goes in steps, each one working on its own.
- **Open a draft pull request early** if you're unsure about the direction. Peter would rather see a draft on day one than a finished surprise.

## Before you open a pull request

Run these, and say in the pull request which ones you ran and whether they passed:

```sh
pnpm typecheck
pnpm check:i18n:ui
pnpm test                       # or at least the tests of each package you touched
```

- **Anything people see** needs before and after screenshots in the pull request. Use 1440×900, and phone width if the screen is meant to work there.
- **Anything people click** needs an end-to-end test in `apps/web/e2e/`, or a line saying why not.
- A test you didn't run is **NOT TESTED**, never a pass.
- Fill in the pull request template, including the **"What Peter does now"** part: the exact steps to try the change.

## What's safe, and what needs Peter first

**Go ahead (a normal pull request):**
- words people see: UI copy in the English locale files, empty states, onboarding, help text, error messages (and add the same keys to the other locales, as `pnpm check:i18n:ui` asks);
- styling and layout that follows `docs/design/` and its tokens;
- the mascot, illustrations and other assets under `docs/design/assets/` and the app's own folders;
- docs: `docs/`, the early-access guides, `README.md`;
- tests: new tests, and fixing flaky tests (without weakening what they check);
- Windows fixes in scripts and the bridge's Windows paths, with a test or a clear manual check;
- small bug fixes with a test that failed before the fix.

**Ask Peter first** (open a draft pull request or an issue, then wait for a yes):
- `packages/agent-bridge/` (the local bridge: pairing, tokens, the allowed tool list, the Instagram module);
- the plan parser, the clip matcher and the cut builder (`packages/core` plan code, `apps/web/src/video-plan/`);
- the agent playbook (`skill/SKILL.md`, `AGENTS.md`) and the agent tool descriptions;
- anything that adds, removes or upgrades a dependency (`package.json`, `pnpm-lock.yaml`);
- `scripts/deploy-*`, `infra/`, `DEPLOY*.md`, `apps/web/wrangler.toml`, `public/_headers`;
- data saved in people's projects (changing a saved format can break their existing videos);
- deleting a feature or a screen.

**Never, for anyone but Peter:**
- deploying: `pnpm deploy:cobble`, `wrangler`, anything touching Cloudflare, R2 or Access;
- releasing or publishing: tags, `npm publish`, app store builds;
- adding secrets anywhere: the repo, GitHub settings, Actions secrets.

## Things that must never be committed

- Keys, tokens, passwords, cookies, `.env` files (only `.env.example`, with placeholders), `.cobble/` (the bridge's pairing data).
- Real footage, frames from it, or anything made from it. Downloaded Instagram reels. Screenshots that show real people's names, emails or faces (except your own, by choice).
- Personal data from anyone, founders included.
- Built files and `node_modules/`, and any file over 5 MB, unless Peter agreed.

## Product rules every change follows

- **Design:** read `docs/design/README.md`, `docs/design/core/` and `docs/design/surfaces/desktop.md` before UI work. Use the tokens only. One solid-orange main action per view. Real buttons, with 44 px targets.
- **Words:** short and plain. Say "clips" or "footage", never "takes".
- **The agent never makes up facts about the person.** It asks a tiny question and leaves a gap like `[how many?]` until they answer.
- **While planning, anything the person adds (images, videos, links) is information for Claude, never footage.** Footage only comes in after "Ready to edit".
- **Instagram:** only links the person pastes, small request counts, any login only after asking, and everything local and deletable. Never copy a creator's words.
- **No network by default:** nothing calls out unless the person set it up or asked for it.

## How to ask

- **Agents:** if a task needs anything under "Ask Peter first" or "Never", stop and tell the person you're working for. Don't work around it.
- **Sid:** message Peter with the branch name and one line on what you need. For product decisions (what a screen should do), Peter decides. For brand and words, Sid leads and Peter reviews.
- **The decisions so far** are in the Cobble project docs ("Cobble Operating Plan" → Decision log) and in `reference/pNN-decisions.md`.
