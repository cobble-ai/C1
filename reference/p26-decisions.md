# Prompt 26: decisions

**Base and footage**
1. The branch starts from `origin/main` (1b466ecf), which contains prompt 25.
2. The external drive wasn't mounted, so no real footage was used. The tests use the repo's fixture video and made-up shoots.

**Memory**
3. Memory lives in the browser's storage (`cobble-memory`), next to the projects. The bridge keeps only the creators and what it found (`~/.cobble/buddy/buddy.json`), because the bridge does the looking. If the bridge is off, saving or removing a creator waits and is sent when it's back.
4. The rules are checks in the code as well as lines in the playbook. `remember` needs the person's exact words from this chat, and the saved line may only use those words.
5. A tapped card isn't the person's words: Claude wrote it. What they type, and their answers to tiny questions, are. A "no" is never saved.
6. The sensitive check covers health, money, relationships, and other people beyond a first name. When unsure it holds back. "Remember that" lets the line through, for that message or the next one only.
7. A deleted line leaves only hashed words, enough to recognise and refuse it. It comes back only if the person says "remember that" again.
8. "Videos you made" means exported, or marked as posted. Their numbers come only from trial results the person entered.
9. Claude can show What Cobble knows as a view, read-only. Edit and Delete are in Settings. The view's data goes only to Cobble's own page, never to a page Claude wrote.
10. "Forget everything" keeps the videos themselves and today's research count, so it can't be used to reset the limits.

**Research**
11. Logged out, a profile page shows no likes. One reel page gives one reel's numbers, so opening any reel counts as one of the day's 5 studies. A creator's "usual" therefore needs a few days: it's stated only from 6 other reels up.
12. The first check of a creator treats at most 3 reels from the last 14 days as new. Everything older becomes their usual.
13. A page Cobble can't read any more also stops the day, the same as a login wall or a rate limit.
14. One measured reason at most for "why did it do better": more comments per like than usual. If nothing stands out, it says so.
15. A comment counts as a question if it has a question mark and isn't the creator's own. Who wrote it isn't kept.
16. Web search works on this Mac, so idea runs may search, at most twice, only on topics of the person's past videos. A web source must be an address the search really returned.

**Ideas**
17. Every idea is checked before it's kept: real sources, no claim about the person that the sources don't say, no number the sources don't have, no 5 words in a row from a creator, at most 16 words, and no "this is working" without numbers that say so. The last two came from the first real run.
18. The "where it came from" line is written by Cobble from the facts, never by Claude.
19. Idea runs happen only while Home is open, at most twice a day, and never during a chat. There's a switch in What Cobble knows. Codex isn't used for them, because it can't be limited to a few tools.
20. "Not for me" is saved as a preference line, so it can be seen and deleted. It blocks ideas that share 60% of its words.
21. An idea starts a video as Claude's words, marked "Claude's pick", never as the person's story.
22. At most one nudge a day. "It's been N days" shows from 5 to 30 days, once per video. After 30 days it stays quiet.

**Found on the way**
23. "Plan this" lost its first message while the new screen paired with the bridge again. It now waits.
24. The design's spacing steps (`--space-*`) weren't in the app. I added them to `app-tokens.css`, value for value.
25. The first official real runs offered "how you built it" ideas without asking for the steps, which the person had never told Cobble. An idea that promises a how, a why or steps is now refused unless it carries a tiny question. I then ran three more, and the report gives those and says what the earlier ones got wrong.
26. `memory_read` now says a line was "said in the chat while planning" a video. "In" made Claude think it was in the video itself.

**Tests**
27. Three later rules came from reading the runs: "your last video" must be the newest one; "keeps …" needs their own words; a past video may be cited by the id `memory_read` shows. The last of these runs was reviewed before the "keeps …" rule existed.
28. The live check and the three real-agent runs are separate. The live check asked Instagram once. The agent runs use a copy of what it found, and the test's Instagram client refuses every request.
