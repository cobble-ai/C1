# Prompt 18: decisions

Choices I made without asking, with the reason for each. Prompt 17's decisions still stand unless one here replaces it.

## The brief and the stages

1. **The brief lives on the plan: `VideoPlan.brief`.** It holds Story, Angle, Format and Hook. Each line is `{ text, by: "person" | "claude" }`, and the brief also stores `stage` (now) and `reached` (the furthest stage so far). Putting it next to the lines means one undo history, it is saved with the project, and `read_past_videos` can read the format of older videos. A new action, `plan/setBrief`, changes it. If a project has no plan yet, the action makes an empty one (no lines), so the brief exists before the first line. Undo removes that empty plan again.
2. **The parser, the plan text and the cut check ignore the brief.** `formatCobblePlan` writes only lines. `parsePlanText` never makes a brief. `compareCutToPlan` gives the same answer with or without one (unit tests cover all three). `plan/set` keeps the existing brief when the new plan has none, so pasting or rewriting lines never loses it. A broken brief makes the plan invalid, as a broken line does, and the project opens without a plan rather than crashing.
3. **The stage follows the choices, and the person can override it.** The first missing choice sets the stage: Angle, then Format & hook, then Script. With a draft already written, the stage stays at the furthest one reached. Clicking a done stage sets it by hand. Script moves to Shots on the first `plan_set_layout` after the draft, or when the agent calls `set_brief stage: "shots"`. "Done" means behind the furthest stage, or its choice is made.
4. **Ready to film shows from the Script stage on.** It is orange only when no gaps are left. With gaps it is a quiet "1 gap left" button, which still offers Fill it in / Film anyway. This is my reading of "Ready to film appears once there are no gaps left", together with prompt 17's gap count.
5. **The stage strip shows only when there is a brief.** "Write it yourself" and a pasted script have no brief, so no strip appears and nothing is held back. A pasted script "skips to Script as today".
6. **Before the Script stage the dock shows the brief only.** The dock opens beside the chat as soon as there is a brief. Its expand-to-page button and the length appear only once there are lines.

## The cards

7. **Angle and format cards sit in the chat thread, after the agent's cards.** They use the same slot as prompt 17's craft choices (`AgentPanel`'s `after`), sorted by time. So a card shows below all the run cards, not between them. That is fine for the short runs these stages make. Threading cards between runs would mean changing the shared agent panel, which I didn't do.
8. **Picking a card saves it, then tells the agent.** Picking an angle saves it to the brief and sends "Angle 2: …". Picking a format saves the format and the hook as the person left it, and sends "Format: X. Hook: "…"" (with "(I changed it)" if they edited the hook). "Mix them" and typed answers ("2 but funny") go to the agent, which saves its version with `set_brief`. Typing in the chat closes the open cards, as it closes an open choice.
9. **Going back reopens the last cards.** Clicking a done stage opens that stage's last cards again to pick from. If there are none (the page was reloaded; cards are not saved), the agent is asked for new ones.
10. **The rewrite question covers both the angle and the format.** A new angle or format, from a card or from editing the brief, asks first if a draft exists. "Rewrite" asks the agent to rewrite and keeps any line the person wrote. "Keep my lines" saves the new choice and tells the agent not to rewrite. Story and Hook edits save straight away.

## Holding the order, and honesty

11. **The order is enforced by the editor, not only the playbook.** When a plan has a brief, `plan_set` and `plan_insert_line` are refused until angle, format and hook are all chosen. The refusal tells the agent what to offer next. "Just write it" doesn't lift this by itself: the agent must first save its picks with `set_brief` (`claudesPick`). This makes "0 lines before choosing" something the editor checks, not something we hope the agent does. `offer_formats` is also refused before an angle is picked.
12. **"Claude's pick" is checked as well.** `claudesPick` is refused unless the person said just write it. After they say it, any brief line the agent fills that the person never chose is labelled Claude's pick, even if the agent forgot to list it. The story is never Claude's pick.
13. **Sources are checked against the person's own things.** A "past-video" source must name one of their saved projects. An "inspiration" source must name an item on their board. Otherwise the call is refused with "Never claim research you did not do". With neither, every card can only say "a common format".
14. **"Truly different" gets a cheap check.** Two angle titles that share three quarters of their words are refused as "one idea worded twice". A real difference in kind is judged in the proof by hand.
15. **"Your usual" needs the last 3 saved videos with the same format**, read from their briefs. That card comes first. If no card has that format, the agent is told so and nothing is shown.
16. **"Just write it" is recognised when typed.** It counts at the start of a message ("just write it", "Just write it please", "ok, just write the script") on the start box or in the chat. Typed first with a story after it ("just write it: …"), the rest is saved as the story.
17. **"I already have an idea" is a toggle on the start.** It changes the heading to "What's the idea?" and the link to "Something happened instead". The idea is saved as the angle (the person's choice), so the strip opens at Format & hook. The story stays empty.

## Agent, playbook, bridge

18. **Prompt 17's "at most 3 questions before the first draft" is gone** from the context, the tool descriptions and the playbook. It is replaced word for word by "Don't write script lines until the person has picked an angle and a format and hook, unless they say just write it." The other two rules are in word for word too. The three-question limit stays in the code as a backstop: after 3 questions with no lines, the agent is told to go on with angles or formats, not to draft.
19. **Every message carries the stage.** Each message on the Script screen now includes the brief and a "Now at …" line saying what to do in this stage. That way a reply such as "Angle 2: …" moves the agent on without extra words. The fact rule from prompt 17 is now sent in every message, not only the first.
20. **The stand-in agent ignores "lineId and gapId" in the instructions.** It used to take the first "lineId X" anywhere in the prompt. The longer context now says "lineId and gapId", so it read the word "and" as an id. It now takes a real id (one with a hyphen or a digit), and prefers one in the person's own request.
21. **The bridge version is a build stamp: the package version plus a hash of the sorted tool names.** This came from the subagent's part. Adding a tool makes an older bridge "out of date", which is exactly the 20 Dec bug. A bridge that sends no stamp is out of date too. The editor loads its copy of the stamp code only when it pairs (179 kB, 52 kB gzipped, within the bundle size limits). On a local site the restart command isn't printed, because it contains the token; the button copies it.
22. **At most 2 subagents: I used 1.** It ran in a worktree and handled part 6 (the bridge version check). I did everything else, because parts 1–5 touch the same files.

## Not done on purpose

- No ideas feed, no research overnight, and no placeholder for either (the prompt says not before 15 Jan).
- No new steps in the path bar: the stages live inside Plan.
- No mic test with real speech. The mic is prompt 17's, unchanged.
