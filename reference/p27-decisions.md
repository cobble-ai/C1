# Prompt 27: decisions

**Base and footage**
1. The branch starts from `t3/p26-ideas` (e79a3599), so it contains prompt 26. The pull request goes into that branch.
2. The external drive wasn't mounted. Everything was made on a generated shoot: a drawn speaker, a drawn app and a drawn desk, with spoken words. No real footage was used.

**How made clips are drawn**
3. A made clip is the editor's existing code overlay with a `made` part added (name, who wrote it, fields, where the numbers came from). No second system, no new dependency. The old overlay tools still open old videos.
4. The code returns an SVG. It runs in the sandbox built for overlays: an iframe with no origin, a worker with no network or page, and a time limit for each frame. I chose SVG over a canvas because the same settings always give the same text, so frames that are the same are drawn once, and the words can be measured for the review.
5. Preview, playback and export use the same painter, at the project's size and frame rate.
6. Frames are kept by code, settings, length, frame rate and size. Moving a clip redraws nothing. Identical frames share one picture, and only the drawn part is kept. The limit is 512 MB, oldest out first.
7. Speed: five seconds at 1080×1920, 30 fps, takes 0.15 to 0.45 s for each template. Drawing first and exporting second added 37% to an export, so the drawing now runs beside the export: 2 to 6% in four measurements.
8. A made clip after the last shot (an end card) counts as part of the video's length, in the editor and in the exported file.

**How they look and where they go**
9. The look follows the video's captions, else the person's style, else plain white. Never Cobble's colours. "Orange" changes the words of a title, and the bars, lines or number of a chart.
10. With no place given, Cobble tries the template's place, then others lower down, until the face is clear in every shot the clip runs over. With no length given, it stays long enough to read twice.
11. There is no face detector. The face is taken to be where the layouts take it to be, so the check can be wrong by a little either way.

**Numbers**
12. The code checks figures, not only the playbook. A figure must be in the person's words, the plan, the transcript, what Cobble knows, or its own measurements. "Six hours" also allows 360 minutes. Otherwise the clip is refused and Claude has to ask.
13. The Edit panel says where the numbers came from. A figure typed there becomes "You typed it here."

**Claude's own clips**
14. Claude has to name the fields, or the clip is refused. It appears first as a 1-second preview in the chat; Claude or the person adds it.

**Side by side, beside your last video, Make it**
15. Side by side uses the split layout that was there. New: turn it, swap it, and move or zoom each half in the Inspector or by asking. Two clips at most.
16. The last finished video is kept on this computer (the newest two, up to 600 MB each) when an export finishes, with its numbers. Without one, the person picks a file, and only its length is known.
17. A graphic made for a plan line is saved with the plan. A rebuild puts it back, and removes that line's "Still to film" marker.

**Real-agent runs**
18. One practice run isn't counted: my test wiped the graphics between asks, which confused Claude. Then came two runs, fixes, and two more. The report gives both pairs. "First time" means the thing asked for needed no second change and ended with no measured problem. Moving an earlier graphic out of its way doesn't count against it.
