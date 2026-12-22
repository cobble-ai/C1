# Prompt 21: decisions

Peter was asleep, so I decided these myself.

1. **"Ask Peter first" areas.** Prompt 21 tells me directly to change the cut builder, the plan code and the Check the cut flow. `WORKING-TOGETHER.md` defers to Peter's direct instructions, so I went ahead. Everything stays in a draft PR that only Peter can merge, and the PR lists every "Ask Peter first" area I touched.
2. **Base.** `origin/main` and `origin/start-box` are both at c72028a0, so main already has prompt 20. I cut the branch from `origin/main`. I unset its upstream so a bare `git push` can never reach main.
3. **Step 0: typecheck was red on main** (16 errors, all in `packages/core`). I fixed all of them:
   - Four `src/eval/*.test.ts` files import the root `eval/` folder, which is outside core's `rootDir`. I left them out of core's `tsc` with an `exclude`; vitest still runs them.
   - `code-overlay.test.ts` read `.error` on a union. It now narrows with `"error" in frame`.
   - `plan-clip-kind.test.ts` passed `text`, which `ClipWord` doesn't have. I removed it.
   - None of these fixes changes product code.
