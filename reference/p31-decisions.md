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
- **A new moment starts when the camera goes somewhere, or when somebody walks in or sits down.** A moment longer than 20 seconds is looked at more than once. Six moments a clip at most.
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

**How it was tested**
- **`docs/taste/` is in git.** Everything made from your footage stays out of it, in `~/Movies/Prelaunch/_cobble-test/p31/`.
- **The words of the 23 clips were heard once by Cobble,** and given back to it for the repeat runs. One full run listened for real, for the times in the report.
- **C is made from the Prelaunch clips A and B don't use,** plus two screen recordings. The external drive wasn't mounted.
- **Three ways to make A, set the way a person would:** "You like to be on screen most of the time" and "no zooms"; "You like a lot of B-roll"; and the pacing of a studied reel.
- **The three good reels** came through Cobble's own logged-out feature: 1 profile and 3 reels of the day's 10 and 5. Their words and pictures aren't in the repo.
