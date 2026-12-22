# Prompt 21: decisions

Peter was asleep, so I decided these myself.

1. **"Ask Peter first" areas.** Prompt 21 tells me directly to change the cut builder, the plan code and the Check the cut flow. `WORKING-TOGETHER.md` defers to Peter's direct instructions, so I went ahead. Everything stays in a draft PR that only Peter can merge, and the PR lists every "Ask Peter first" area I touched.
2. **Base.** `origin/main` and `origin/start-box` are both at c72028a0, so main already has prompt 20. I cut the branch from `origin/main`. I unset its upstream so a bare `git push` can never reach main.
3. **Step 0: typecheck was red on main** (16 errors, all in `packages/core`). I fixed all of them:
   - Four `src/eval/*.test.ts` files import the root `eval/` folder, which is outside core's `rootDir`. I left them out of core's `tsc` with an `exclude`; vitest still runs them.
   - `code-overlay.test.ts` read `.error` on a union. It now narrows with `"error" in frame`.
   - `plan-clip-kind.test.ts` passed `text`, which `ClipWord` doesn't have. I removed it.
   - None of these fixes changes product code.
4. **The founder run's clips.** A person films the plan Cobble writes, so each video's clips were made from its own plan, with the generator behind the eval shoots (`eval/make-plan-shoot.mjs`, run on a copy of its answer key outside the repo). Video 1 copies the plan shoot's pattern: retakes, a false start, a screen recording, B-roll. Video 2 copies the kettle shoot's: Kathy's voice, a later retake, a false start, a line said once, three B-roll files. The prebuilt shoots were filmed for other scripts, so matching them to a new plan would only show "missing".
5. **Person-time is a model.** The driver clicks in milliseconds, so person-time uses fixed costs (`eval/founder-stats.mjs`): 3 s a click, 8 s per pick, 4 characters a second typed, 6 s per agent reply, 10 s per new screen. Waiting is measured.
6. **How the app ran.** The companion and editor were started the way `pnpm cobble` starts them, but on free ports (5410, 47410) with their own session file. That leaves the person's `.cobble/config.json` and running Cobble untouched. `VITE_OPENREEL_E2E=1` was on, so the run could read the project's state; it changes nothing the person sees.
7. **The real-footage plan.** It is the five spoken lines of Peter's "1 day until launch" brief (`eval/real/`, gitignored), pasted as a script. The export was renamed inside `_cobble-test/` to `p21-founder-run-real.mp4`. No screenshot, frame or words from it is in the repo or the report.
