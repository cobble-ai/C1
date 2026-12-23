# Prompt 24: decisions

Decisions made without asking, as the goal said, with the reason for each.

1. **Base: `t3/p22-canvas`, with `origin/main` merged in.** `t3/p23-shoot` did not exist yet (the goal runs 24 first), and the canvas is not on main (its branch has no open PR; PR #2 is merged). Merging main in brought PR #2's merge commit, and it went in clean. Before any change, the typecheck, the build and the full suite all passed.
2. **A separate worktree** (`~/.t3/worktrees/cobble-desktop/t3-p24-chat`). Peter's main checkout has his own uncommitted `scripts/upload-models.mjs` fix and his running `pnpm cobble`. Neither was touched.
3. **Every turn forks its session.** Every run after the first passes `--resume <previous> --fork-session`. Each reply's session id is then a fixed snapshot of the conversation up to that reply.
   - Retry and Edit resume the snapshot of the turn before the message. The first message gets a fresh session.
   - This is how the agent forgets removed turns. They are never in the session it resumes. Nothing is edited, summarised or asked to be ignored.
   - Codex has no fork. It gets a fresh session that starts with a short recap of the turns kept.
4. **Checkpoints are taken in the page, just before a message is sent.**
   - On Plan, each checkpoint holds the brief (angle and format), the script and shots, the views and the standing asks. In the editor it holds the front cut, including its undo and redo stacks.
   - They are kept in memory. The plan, views and standing asks also go to localStorage (`cobble-chat-checkpoints:<project>`, the newest 40), so a checkpoint survives a reload. The editor's cut and its undo steps are too big to keep, so they don't. Nothing goes in the saved project file, so the project format does not change.
5. **Versions.** Retry or Edit puts the old branch, made of that message and every later turn, aside as a version. Each version keeps its own end state, so ‹ 1 / 2 › restores both the replies and the plan or timeline.
6. **"This also undoes 2 changes you made yourself."** The count is the undo entries since the checkpoint that the agent didn't make (its groups start with `agent-`).
   - "Keep my changes" reruns from the same session snapshot without restoring anything, so the person's own edits stay.
   - It is asked only when there are such edits.
7. **The working line's mark doesn't spin.** Design rule M8 says no looping animation. The mark is a ring with one quarter drawn, which turns 90° each time a step starts, so it moves because the work moved. When done it becomes a check; when failed, the alert icon. The timer ticks every 250 ms while a run works.
8. **Streaming** uses Claude Code's `--include-partial-messages`. Only top-level text deltas are shown, not tool or subagent output. I checked it against the installed CLI (2.1.336).
9. **"I read:" is dropped**, not moved inside. Its trigger was any prompt over 3,000 characters, and the screen context alone is longer than that, so it fired on every first message. The working line's steps already show what was read.
10. **"What changed" shows only in the editor, and only when the timeline did change.** It never shows on Plan.
11. **Restart.** The page sends `bridge-restart`. The bridge exits with code 75, and `pnpm cobble` (`scripts/cobble.mjs`) starts it again on that code only.
    - A bridge too old to know the message doesn't answer. After 6 s, the line says how to restart by hand.
    - A bridge whose version hasn't been checked yet counts as behind, so a message never goes to a bridge that might refuse its tools.
12. **A refused tool, said plainly.** The agent's instructions now give it one sentence to say ("Cobble was updated, so the bridge needs a restart. Press Restart in the chat and I'll carry on."), and they forbid asking the person to allow, grant or approve anything. The chat shows the Restart line on such a run.
13. **Standing asks live in the page's state, not the project file.** They are kept in localStorage per project, with at most 5 open. The agent reads and writes them with the new `standing_asks` tool, and each one is sent with the screen context. Peter's "make a few storyboards" becomes one, due at the shots stage. With any standing ask open, the playbook's "offer a view" line is skipped. That offer was what made it ask "Want a storyboard?".
14. **A typed reply answers the open cards.** This was already the behaviour ("2 but funny"). With prompt 24 the answered card folds to the question and what was typed. A card set that was never answered and is replaced by a newer one disappears. So only the newest set is ever live.
15. **An answered question also shows the person's message.** A pick still sends a message (it carries the Copy, Edit and Retry row). The folded question above it stays as the record of what was asked. Hiding one of the two would lose either the row or the question.
16. **Reopening an answered block and picking again acts as Edit on the message that answered it.** If nothing gets sent, nothing changes.
17. **"Show the agent's cursor" moved to Settings → General → "Claude in the editor"**, with the same default (on) and the same localStorage key.
18. **AgentStatus was deleted.** It was the status words, "Undo this request" and the cursor checkbox, all three of which the prompt removes. The editor's own undo still takes back a whole request in one step (e2e).
19. **"1 day ago"**, not "yesterday". It is the same pattern as the other relative times and easier to translate. The full date shows on hover and through `title`.
20. **ChatPanel (the upstream "AI Editor") is left alone.** It is a different chat from the agent panel that Plan and the editor share.
21. **The Cobble shell has no light theme**: the chat is dark in both of the app's theme modes. So the design check was of the dark shell only. The old editor's light theme was not touched.
22. **The before/after count uses the stand-in agent on both sides.** It replays Peter's real first run (session `2b64f102`, 22 Dec): the same tools, his real reply (with its "I read:" lines on the old side). The old side is a scratch checkout of `t3/p22-canvas` at `8704cd43`. It shares this worktree's `node_modules`, so its workspace packages come from this branch, but the chat UI is the old one. The real runs also count the new side.
23. **The real runs' storage error was the test's own.** Playwright's init script ran in every frame, and the sandboxed view has no storage. The p24 specs now run it only in the top frame. The product never touched storage there. A fourth run, after the fix, had no script error.
