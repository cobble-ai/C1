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

**Documents**
18. `FOUNDER-SESSION.md` asks founders to open Cobble once the day before, so the model is already downloaded.
