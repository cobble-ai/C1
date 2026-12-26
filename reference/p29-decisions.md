# Prompt 29: decisions

**Base and footage**
1. The branch starts from `t3/p28-soul`, so its pull request into `main` also shows prompts 27 and 28 until those are merged.
2. Footage: `~/Movies/Prelaunch/` was there. No drive with `cobble-fixtures` was plugged in. Everything real was read in place. Exports went only to `~/Movies/Prelaunch/_cobble-test/`. Contact sheets and transcripts for judging were kept in `/tmp` and deleted at the end.
3. The 11-minute clip, the clip with two people talking and the long talking clip were made from the real picture and other sound, because the folder has none. They stayed in `/tmp`.
4. "Mac asleep during an import" was simulated by freezing Chrome, the bridge and the dev server for 45 seconds, then letting them go.
5. Every run with real Claude used `claude-sonnet-5-5` (Sonnet 5.5), the newest Sonnet `claude` offers here, in Claude Code 2.1.336.

**What the real clips changed**
6. **Sound that starts late in the file** (5 of 21 camera clips). Cobble lines it up when the clip is added and says so on the clip. The fact is saved with the clip (`metadata.soundLinedUp`), an optional field old projects don't need.
7. **A mumbled last word stays in.** When the plan's last word isn't in the transcript but there is a voice right after, the cut keeps it. Losing half a word is worse than keeping one that's unclear.
8. **The first cut comes out at one level** (−14 LUFS), without a button. It only touches the clips it just placed, and it's one undo with the cut. A very quiet voice gets up to 24 dB. Past that the noise is worse than the quiet.
9. **The hook the person picked goes in word for word.** The app refuses a script that opens with anything else, and refuses to offer a hook that's too long to use.
10. **A video never takes a camera's file name.** It takes the first words of its plan.
11. **A pasted script is kept on this computer** until the plan is saved, for the last ten unfinished videos. Home goes back to the clips, not to an empty plan.
12. **Captions show the number the plan has** ("16"), whatever the transcript wrote.

**Faces**
13. MediaPipe's face detector, in the browser, on the person's computer. Library and both models are Apache-2.0. Models are 0.9 MB together and ship with the site.
14. A dark head against a window is looked for a second time with the shadows lifted. A weak find counts only in a clip where someone talks, and only when it agrees with itself in half the frames.
15. When no face is found in a talking clip, the usual place is assumed and Claude is told it's a guess.

**Graphics**
16. **The older graphic makes room for the new ask.** The twelve asks showed what was still wrong first time: two graphics on top of each other, with Claude asking what to do about it. The tools now say where there's room and which one moves.

**Facts**
17. A feeling the person didn't say is a made-up fact too, also about the future ("I don't know if I'll hit it"). Answers offered to a question must be ones anybody could give, never a made-up name or event.

18. **An idea says what is filmed and where it came from, and nothing else.** An independent reader found made-up facts in ten rounds of real ideas (7, 4, 5, 3, 2, 1, 3, 1, 1, 1; the eleventh had 0), so instructions weren't enough. Now the app refuses, by code: a title with what, why or how in it (it promises an answer nobody gave), a question that takes something for granted, a thing or place the person never named, what an old video held, he or she, when they work, and "nobody else has this". The line that gave a reason is gone from the card. Two were about a reel's shape, picked from a fixed list, so the card no longer describes a reel. It gives the length only: the checker found that Cobble's own count of the cuts was wrong for two reels out of three.
19. A box that dims goes under every other graphic and never darkens a face. With no room left in the cut, a new graphic goes after the last shot, as an end card.

**The first ten minutes**
20. **With no script, the person's own Claude puts the first draft in order, once, by itself.** It uses a little of their plan. It can only use what was said: lines nobody said are taken out. "Back to the first draft" undoes it.
21. A clip with one whole sentence counts as Talking, however quiet the rest is. B-roll that has a sentence can give at most two lines to the draft.
22. The shortest clips are heard first, so most of the list is done early.
23. Clearing a line's words on the plan removes the line. There's also a button for it, with Undo.
24. A line whose clip you took out of the cut isn't "Missing" any more. Cobble offers to leave it out of the plan too.
25. Claude's connection stays on while the plan is open. Before, it went to sleep between New video and the editor.

**When something goes wrong**
26. "Something wrong?" makes a report from fixed phrases, numbers and versions only. Unknown errors keep their type and words from a fixed list. Nothing is sent.
27. A 429 from Claude is said as "you've reached your plan's limit", a 529 as "Claude is busy".
28. Phones and browsers without video tools see what to use instead, and can still go on.

**Found by the second stranger**
29. **A taken port is no dead end.** `cobble-bridge.mjs` starts on 47321 or the next of four others, and the page looks at all five. The bridge that proves it holds this tab's secret is the one. The page sends nothing to any other. `--port` still means that port and no other. This touches `packages/agent-bridge/`, which is on the "Ask Peter first" list.
30. **Words with no time get one.** The browser's listener sometimes puts every word of a sentence at one moment, and a line of the cut was 0.04 s long. Such words are spread over the sound they came from. A word no longer carries the pause before it, and "Thank you." heard over a quiet room is thrown away.
31. **No guess at the time left until a sixth of the sound is heard and 20 s have passed.** It said 97 minutes, then 201. The real wait was 6.
32. The notes about proxies and low memory only show with the extra panels on. Exports were never affected.

**Found by the third stranger**
33. **Changing the plan doesn't change the video, and Cobble says so.** Claude added a line to the plan and told the stranger it was in the video. Every plan tool now answers that the video is still the same and which tool puts it in, and the chat shows "Only the plan changed. The video is the same."
34. A line you or Claude put in by hand counts when it's heard, so Check the cut no longer calls it missing.
35. **Continue when heard** can be pressed while clips are still being added. It goes on by itself.
36. **Nothing sits on your footage unless you ask for it.** The dropped-frame counter and the false colour button ("FC") moved to the preview's menu.
37. **Make the cut waits quietly while the lines are being put in order.** The button says "Make it now" and isn't orange until the plan is still.

**Found by the fourth stranger**
38. **Captions doubled in size in the middle of playing, over the person's face.** When the computer is short of memory the preview gets smaller, and letters were still drawn at full size. Now captions, titles and shapes shrink with the picture. Captions had the same fault in an export of another size than the video: too big at 720p, too small in 4K. Fixed too.
39. **The last clip is waited for.** For a moment it looked finished before it was heard, so New video went on without it and the plan never drafted itself.
40. When the download is done, the screen says "Getting ready to listen. This can take 2 minutes." It stood still at "1611 of 1611 MB" before.
41. Time left counts half a minute per short clip, because that's how the listener works. It said 8 minutes when 2 were left. Early on it now adds half again, because the fifth stranger saw it go from 2 minutes up to 3.

**Documents**
42. The old screenshots in `docs/early-access/` were out of date and nothing used them any more, so they're gone. The guide is words only, half as long.
43. `FOUNDER-SESSION.md` asks founders to open Cobble once the day before, so the model is already downloaded.

**Tests**
44. **The older specs were brought up to date, not deleted.** Prompts 9 to 28 moved buttons and hid panels, so most failures were tests looking in the old place. Where a spec is about an OpenReel panel, it turns the extra panels on first. Real faults the specs found were fixed in the app.
45. Two actions prompt 28 kept on the footage now live in the preview's menu, and the three "finding" buttons are looked for under the first-time viewer: the generated cut has no sound problem left to show.

**Late, from the fifth stranger and the seventh round of ideas**
46. **B-roll over a 4K clip played the clip underneath, with a box saying it was hidden.** A 16 GB Mac has room for one 4K clip at a time, and the one nobody sees sometimes got it. Now a clip hidden by a full-frame one gives up its place, and so does a clip that just ended. When two 4K clips really must show together (side by side), Cobble makes light copies of both.
47. **More kinds of made-up fact are refused by code:** "your plugin question" when they never said they had one, "Have you started the tiles?" when all they said is that a hotel asked, "Do you sew the bags by hand?" when they only said they make them, and "Taking wool to the shop" when nobody said who took it. "Not yet" becomes a plain "No" when no other answer says no.
48. The whole browser set ran once, split over three copies of the same commit to finish in time. Only the ideas code, tests and documents changed after it. What failed was run again alone, and what still failed was run on prompt 28's code too.
49. Two failures are left as they are: the Light theme (the chat and shell have never had one, see prompt 24) and the old sound reference. Drawing a new reference without knowing what changed would only hide it.
