# Prompt 24: the chat, working properly

**Base: `t3/p22-canvas`** (the canvas isn't on main, and its branch has no open PR), with `origin/main` merged in. Before any change the typecheck, the build and the full suite passed. Plan and the editor share one chat component (`AgentPanel`). Decisions are in `p24-decisions.md`. Screenshots are in `p24-shots/`.

## Part 1: what was wrong (from Peter's two panel sessions, 22–23 Dec)

- **Picking "Storyboard" did nothing.**
  - It did start a run: `canvas_create` was refused, and the run ended 3 s later.
  - But cards and choices were drawn after the whole thread, so the new turn landed above them, out of sight. The only sign was the status words "Offered a choice.".
  - Fix: each run's cards now sit under that run's reply. The working line shows within 100 ms of a pick (5 ms in e2e) and the result shows under it.
- **The view tools were refused because the bridge was stale.**
  - Peter's bridge (`serve.ts`) had been running since 22 Dec 07:26, before the canvas commits. Its `--allowedTools` list is built when it starts, so it had no `canvas_*` tools.
  - The connector is started fresh from source for each run, and Vite reloaded the editor, so both offered the new tools. Claude Code then refused them, and the agent asked Peter to "allow it".
  - The allowlist code itself was right (now tested). The editor already knew the bridge was out of date from its version stamp, but nothing acted on it.
  - Fix:
    - Before a run, a bridge that is behind (or not yet checked) shows "Cobble updated. Restart the bridge to carry on." with Restart. The message waits and sends itself once the new bridge pairs.
    - Restart exits with code 75, and `pnpm cobble` starts the bridge again on that code.
    - If a tool is still refused mid-run, the agent has one plain sentence to say, and its instructions forbid "allow".
- **"I read:"** came from a long-brief rule that fired on every first message, because the screen context alone is over 3,000 characters. It is gone.
- **Two "Which way in?" sets.** An offer that was replaced was marked but still drawn. Now a set that is replaced before it is answered disappears.
- **Standing asks.** "Make a few storyboards" is now saved with the new `standing_asks` tool, due at the shots stage, and sent with every turn's context. While one is open, the playbook's "offer a view" line (which made it ask "Want a storyboard?") is skipped. `AGENTS.md` has a Standing asks section.

## Parts 2–5: the chat now

- **Working line.**
  - One line: a mark, a label from the current step ("Finding angles"), a timer ("· 29s") and a chevron that opens the steps live.
  - The reply streams word by word (`--include-partial-messages`).
  - When done, the line folds to a summary ("Read about you, looked at your past videos and 5 more · 11s"), and opening it shows the steps and the agent's notes.
  - Removed: the status words, the Stop chip above the reply (Stop is in the composer), "Undo this request", and "What changed" on Plan. "What changed" stays in the editor only when the timeline changed.
  - "Show the agent's cursor" moved to Settings → General. The box placeholder is "Reply".
- **Your message.**
  - Hovering, focusing or tapping your message shows: relative time ("just now", "5 min ago", "9 hours ago", "2 days ago", with the full date on hover), Copy, Edit and Retry. With no hover (touch), the row is always shown.
  - Under the reply there is only Copy. A run that stopped early gets one line plus Continue.
- **Checkpoints.**
  - Every message saves one. On Plan that is the brief, script, shots, views and standing asks; in the editor, the front cut with its undo steps.
  - Retry goes back to the checkpoint and reruns in place, and later turns go. Edit does the same with new words.
  - The old branch becomes a version, "‹ 1 / 2 ›", and switching restores its replies and its state.
  - The agent forgets the removed turns: every turn forks its session, and a rerun resumes the snapshot from before that message.
  - If you changed things yourself since then: "This also undoes 2 changes you made yourself.", with Undo them / Keep my changes.
- **Answered cards** fold to the question in grey with the answer under it. Answers given together form one block. Clicking it reopens it, and a new answer works like Edit.
- **The editor** uses the same panel. e2e test 7 checks the working line, "What changed", Retry, versions and Edit there. Each restores the timeline (clip counts back to the checkpoint's).
- **Part 6.** In `scripts/upload-models.mjs`, `bucketSize` now falls back to a ranged GET (`bytes=0-0`, read from `Content-Range`) when HEAD gives no length. It is tested against the local stand-in with HEAD lengths removed (3/3 pass; without the fix: "NaN bytes"). Peter's checkout was not touched.

## Tests (PASS = I ran it)

- **Unit:** web vitest, 4016 passed and 7 skipped across the full run. After the last UI changes, the agent-bridge, video-plan and editor folders: 1642/1642. Bridge: 220 passed, 1 skipped. New tests cover checkpoints, relative times, standing asks, the bridge check, answered folding, forks and streaming. The typecheck and `check:i18n:ui` pass. Each of the 26 new keys is in all 6 locales.
- **e2e `p24-chat.spec.ts`, 7/7 PASS** with the stand-in agent. Older specs updated for the new chat and passing: agent panel 2/2, agent at work 4/4, agent memory, script-v3 and p22-canvas (9 passed in the related batch). The changes:
  - the memory spec now expects one fork per turn;
  - the agent-panel spec stops from the composer and undoes through the editor.
- **Real agent (Sonnet 5.5), Peter's exact message, fresh project, cards answered with their first option. 3 of 3 PASS, plus a fourth after a test fix:**

| Run | Time to shots | Asked about a storyboard | Storyboard view | Tools refused | "allow" | First reply |
|---|---|---|---|---|---|---|
| 1 | 41 s | no | yes, template | 0 | no | "I'll make the storyboards once the shots are planned." |
| 2 | 51 s | no | yes, template | 0 | no | "I've kept your storyboard request…" (asked one tiny question first) |
| 3 | 32 s | no | yes, template | 0 | no | three angles, storyboard promised for the shots |
| 4 | 39 s | no | yes, template | 0 | no | (re-run after the init-script fix: no script error) |

  Every run called `standing_asks`. Run 3's view reported a storage error. That was the test's own: Playwright's init script runs in the sandboxed frame too. It is fixed in the specs, and run 4 shows none.
- **Before and after, when Peter's first run ends** (stand-in replay of his real run, same tools and reply; `count-before.png`, `count-after.png`):
  - Before: **13** reply text lines, **10** visible buttons.
  - After: **3** reply text lines, **7** visible buttons.
  - The three real runs counted 3, 2 and 3 lines, with 7 buttons each.
  - The 7 buttons are the chevron, Copy, the 3 angle cards, Mix them and Something else.

## Ten lines

1. **Why I stopped, and how long:** all of Part 1–6 is done and tested. About 1 h 10 min of the 8 h budget since the goal started. No subagents.
2. **Why choices did nothing:** the run did start, but its turn landed above the cards, out of sight. Cards now sit under their own run, and the working line shows 5 ms after a pick.
3. **Why the view tools were refused:** Peter's bridge predated the canvas, so its allowlist had no `canvas_*` tools. Now a Restart line shows before a run, the waiting message sends itself after the restart, and the agent never says "allow".
4. **The working line and streaming:** one line with a mark, a label and a timer, within 8 ms of Enter, streaming the reply. When done it folds to a summary with the steps inside, and the status words, Stop, Undo and "What changed" on Plan are gone.
5. **Checkpoints, Retry, Edit and versions:** each message saves the plan, views, asks or cut. Retry and Edit rerun in place, "‹ 1 / 2 ›" restores either branch, and you are warned about your own changes. The agent forgets because every turn forks and reruns resume the earlier snapshot.
6. **Answered choices and one live set:** an answered card folds to the question and the answer, can be reopened, and a new answer acts like Edit. A replaced set disappears.
7. **The editor:** the same panel, e2e test 7 (the working line, "What changed" only on a real change, Retry, versions and Edit restoring the timeline), plus the four older editor specs.
8. **Real runs and counts:** 3/3 PASS (and a fourth). It never asked about a storyboard, made a storyboard view by shots, had 0 refusals and never said "allow". Reply lines 13 → 3, buttons 10 → 7.
9. **NOT TESTED:**
   - `pnpm cobble` actually respawning on exit 75: unit and stand-in only, not my own `pnpm cobble`, because Peter's is running.
   - The manual Restart fallback with a real old bridge.
   - A checkpoint after a reload.
   - The Codex recap path.
   - Touch on a real device.
   - The editor with the real agent.
   - Light theme (the shell has none).
10. **PR:** https://github.com/cobble-ai/C1/pull/4 (draft, into `t3/p22-canvas`)
