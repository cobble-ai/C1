# Prompt 31: decisions

What was decided without asking, and why. Cobble's taste itself is in `docs/taste/README.md`, in numbers.

**Where it starts**
- **The branch starts from `t3/p30-home`.** Its report is finished and it isn't merged, so this one builds on it. Merge prompt 30's pull request first.
- **Your main checkout wasn't touched.** Everything was made and run in separate folders of the repo.

**The judge**
- **It lives in the first-time viewer,** which already watched without knowing the plan. The numbers it can measure come from the timeline and the drawn frames. Claude gets the frames, the captions, the words and the sound, and no plan.
- **Check the cut keeps its four parts.** A fifth would say the same things twice.
- **Cobble measures every cut by itself.** What's wrong with the pictures goes back to Claude twice at most. The best of the rounds is kept, and it's one undo.
- **After you ask for a change, only what that change touched is looked at,** and never undone against your words.
- **In a finished video brought in as one file,** quick cutting all the way through is taken as meant. Without that, good reels were marked down for their style.

**What is seen**
- **Your own Claude chooses B-roll by what it shows.** It looks at one small picture of every moment of every clip, all in one go, once per clip, and only once there's a plan. Faces, light and shake are measured on your computer.
- **A new moment starts when the camera goes somewhere, or when somebody walks in or sits down.** A moment longer than 10 seconds is looked at more than once. Six moments a clip at most.
- **Clips of you talking are looked at where the cut uses them,** because that's where it matters whether your head is in the picture.
- **A dark room with a lamp on is fine as a picture.** What the lamp shines on counts, not the average.
- **Claude picks the moment, the computer picks the second.** Each picture starts where the same moment is calm for as long as it's up.
- **Never used as a picture:** dark, shaky, cut-off, sideways and blown up, somebody setting up the camera, somebody talking under other words, or a number that isn't the one being said.
- **When your own shot can't be seen** (against a window, head out of the frame), Cobble covers it with whatever comes nearest, even above a third of the video.
- **No footage for a line:** the face stays, with a push or a second framing. Cobble asks for one missing thing, once.

**Framing and light**
- **Faces sit on the upper third,** 30% of the height in a medium shot, from the footage's own pixels, never past 1.15 times.
- **A face counts as dark by its middle value,** so a window behind it doesn't make it bright. A dark or dim shot gets its shadows lifted a little. Dark skin in good light is left alone.

**Words**
- **Captions step aside** while a title or a graphic is up, and while the words can be read in the picture itself, such as 1000 Users on the blackboard. Nothing is deleted: they come back if you move the title. A text up for longer than 8 seconds is a name in the corner and doesn't stop them.
- **Titles, bars, lines, lists, quotes and progress** are made only when you ask. The first cut has none.
- **Captions and made clips use Geist,** which was already in Cobble.

**Taste that sticks**
- **"Always" is a line in your style notes,** with the others: read it, edit it, delete it in What Cobble knows. "Just this video" stays with the video.
- **Easy shots:** every line of a script gets one thing to film that takes a minute, on the shot list.
- **A person always comes first.** While Cobble took its second look at a cut, pressing Enter did nothing. Now the look stops and their message goes. Found by the 12 asks.
- **After a new title or number, the pictures under it are left alone.** Cobble had started to change the zoom of a clip nobody mentioned.
- **A made clip's words stand still long enough by themselves,** up to 0.3 s earlier and at most 2.5 times quicker. When they still can't, the tool says so at once and says where there's room.
- **In a dark room the lit part fills the frame,** inside the clip's own pixels.
- **Captions may get up to 20% smaller, all of them together,** when no height keeps them off every face at their own size. A size you ask for stays.
- **A face filmed very low, in a clip with few pixels, is left as you filmed it.** Lifting it part of the way only made it soft and took the captions' room.
- **No word lies across a pause.** The listener sometimes gave a word a second of silence, and the cut kept it.

**The exam, every attempt**

| | Rows found | A, B, reels (made, out of 5) | What was changed |
|---|---|---|---|
| 1 | A's; B's answer was cut off | A 2 | Longer answers allowed |
| 2 | B weak on rows 5 and 6 | A 2, B 2 | B's shots weren't measured: fixed |
| 3 | 8 of 8 | A 2, B 2; reels cut off | Answers for long videos |
| 4 | not asked again | reels 3, 4, 4 | Nothing |
| 5, today's judge | 8 of 8 | A 2, B 2; reels 4, 3, 4 | Nothing |

- **The third reel in attempt 5 was judged after midnight.** The Mac restarted and lost the files, and the day's 5 reels were used up. The limit is Cobble's own, so it was kept.
- **It says "after fixes" for A and B, never "yes".** That was taken as "not to be posted as it is".

**The rounds**
- **Five, the most allowed.** Two things kept coming back after each: dark pictures of a desk, and the app that is talked about and never shown. The first is mostly your lamp. The second needs a screen recording.
- **"A lot of B-roll" and "paced like a reel" gave the same video.** Two different asks, the same pictures: the script is 10 seconds long and there are three usable clips. One file was kept.

**Three people who had never seen it** (stand-ins played by Claude, with nine of your clips)
- **The first one had no Claude, and that was my test's fault,** not Cobble's. So two more were sent, the last one after the fixes. For that one, play worked to the end after a change.
- **Five things are fixed:**
  - Play stayed black, with the time standing still. Opening one 4K clip made the memory look full, the preview got smaller and started again, and so on without end. It's older than this prompt.
  - Taking a silent shot out took the speaker's captions with it, when the shot had words of its own.
  - Check the cut asked twice about a clip Cobble had swapped, once to keep it and once to undo it, and one of the buttons did nothing.
  - Check the cut kept asking about a picture that had already been taken out.
  - Captions sat on a low face in a small clip. An older test found this one.
- **Three are left as they are,** and are in the report: captions don't move when you delete a clip by hand and close the gap, one shot can come back many times when you give it few clips, and Check the cut has a lot of cards.
- **These fixes came after the last videos were made.** The videos are from the version before them. Captions there were already off every face.

**The Mac**
- **It restarted at 19:21 and emptied the temporary folder.** Scripts and jobs were put back from the session's own record, and round 4 was run again.
- **The disk filled up because every run kept a browser profile with your clips in it.** Each run now deletes its own, and nothing starts under 20 GB free.

**How it was tested**
- **`docs/taste/` is in git.** Everything made from your footage stays out of it, in `~/Movies/Prelaunch/_cobble-test/p31/`.
- **The words of the 23 clips were heard once by Cobble,** and given back to it for the repeat runs. One full run listened for real, for the times in the report.
- **C is made from the Prelaunch clips A and B don't use,** plus two screen recordings. The external drive wasn't mounted.
- **Three ways to make A, set the way a person would:** "You like to be on screen most of the time" and "no zooms"; "You like a lot of B-roll"; and the pacing of a studied reel.
- **The three good reels** came through Cobble's own logged-out feature: never more than the day's 10 profiles and 5 reels. Their words and pictures aren't in the repo.
- **The 12 asks were run five times,** 60 asks in all, with fixes in between. Only the last run is in the report's line 8.
- **Seen and left alone:** exports come out far larger than the 14,000 kbit/s asked for. That was so before this prompt.
