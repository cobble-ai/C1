# Prompt 20 decisions

Decided without asking, as the goal said. Newest at the bottom.

1. **Branch.** `start-box` was cut from `reels`. Its first commit is the start-box work from after prompt 19, which had not been committed: one chat box, the sidebar collapsed by default, and the models bucket's CORS set to `cobble-390.pages.dev`.
2. **One box component.** `PlanBox` serves both the start and the chat, through new `composer` and `attachmentView` slots on the editor's `AgentPanel`. The editor's own chat keeps its old composer, paperclip included, because the Edit screen does import media on purpose.
3. **Where references live.** Files added on Plan become "references" in a store of their own (`usePlanRefs`), never in the project's media, so there is no path from that store to clips, the cut or the shots. A unit test checks that the media count and clip count don't change. A second test scans the box, start, chat, store and service code for any media-import call.
4. **References last for the session.** The files and their frames stay in this tab's memory. After a reload, a sent message still shows its attachment names, but the agent can't read them again. Keeping them would mean storing the person's files, which the brief didn't ask for.
5. **What Claude gets.**
   - The agent gets a new read-only tool, `read_reference`. An image comes back as one JPEG of at most 1280 px. A video comes back as its length, at most 8 frames (every 0.5 s for the first 3 s, then spread out) and a transcript with times from the in-browser transcriber, limited to the first 3 minutes.
   - The message itself carries one line naming the files (ref-1 …) and the rule that they are references, not footage.
6. **The rule is in four places:** `skill/SKILL.md`, `AGENTS.md`, the bridge's run instructions (`agent-runs.ts`), and the `read_reference` tool description.
7. **"Study as inspiration"** on a video attachment calls the existing dropped-file study (`studyFile`) and nothing else. The attachment then says "On your inspiration board".
8. **Dropping anywhere on Plan** attaches the files to the message being written. Without this, a dropped file would make the browser open it.
9. **Ready to edit's three states.** An empty line counts as a gap. A script with no written lines counts as "no plan". The button is quiet (not orange) in both of those states; once ready, it's the one orange action and goes straight to New video.
10. **Film stays reachable.** Removing "Ready to film" left no way into the Film screen from Plan, since only finished path-bar steps were clickable. The path bar's Film step is now a button while you're on Plan, as the prompt says ("the shot checklist stays in … the path bar's Film step").
11. **"I've filmed already" goes straight to New video,** without the "No plan yet" question. The person has just said they filmed, so asking whether to edit without a plan would be asking twice.
12. **The orange send button.** Send is orange only on the start screen, where Ready to edit is never orange because there are no lines yet. In the chat, send is a neutral fill, so Ready to edit or a card can be the one orange thing.
13. **"Script from a file" takes `.txt` and `.md` only.** The repo has no `.docx` parser. `fflate` is only there as a dependency of something else, so it doesn't count as "already in the repo".
14. **With no agent connected,** the start shows the same box. Sending a message then says to connect Claude Code, top right, while a pasted script still works (part 2).
15. **The header pill** is the same `AgentBridgeChip` in a compact form: "● Claude Code" when connected, otherwise "Connect" or "Restart the bridge", with the same popovers as before, so prompt 18's out-of-date message still appears there.
