# What we learned from cooked.

[cooked.](https://github.com/nextwork-projects/ai-video-editor-cooked) is an open-source (MIT) set of editing instructions and checks for a coding agent, by NextWork. We read commit `e77b99c` in full where it was about pictures, movement, judging and taste. We didn't install it or run anything from it. No text or code was copied: the ideas below are rewritten for how Cobble works.

## What we took

| Idea | Where it lives in Cobble |
|---|---|
| **An order for what to show.** The person's own pictures first, then the real thing, then the real thing marked up. Words on a plain ground last, or never. | Rule 1, the visual plan's check |
| **Never two things to read.** Captions wait while a title is up. | Rule 2, done by code in every cut |
| **Land on the word.** A picture that comes late, or early, is a fault with a number. | Rule 4: at most 0.15 s before its word |
| **Land, then hold still.** Nothing floats or drifts once it has arrived. | Rule 5, every template |
| **A push has a shape.** Eased both ways, about the head, at least 0.8 s, never a jump. | `slow_push` |
| **Leaving is quicker than arriving,** at about two thirds of the time. | Every template: 0.5 s in, 0.33 s out |
| **Room for the phone's own buttons.** | The safe area in the measured check |
| **Plan the pictures on paper and have the plan checked before anything is built.** | `visual_plan` |
| **A judge says what it sees before it sees the checklist.** Then it answers fixed questions, with a time and something it can point to. No evidence, no finding. | The watcher in Check the cut |
| **Two rounds of fixing, then a person looks.** | The check after a cut |
| **A correction is about something behind it.** Do it, ask once how far it goes, keep it as one line. | Just this video / Always |

## What we changed

- **Their pace is for fast YouTube edits:** about nine zooms a minute. Peter's complaint was "too fast". We use one push per long shot at most, 6 to 12% closer rather than 18%, and never one on every line.
- **They removed bar and line charts.** Ours stay, for when someone asks for a chart. Cobble doesn't suggest them for two numbers any more.
- **A card may be up for 1.2 s there.** Here anything with words is still for at least 1.5 s, and 0.4 s a word.
- **Their judges look at stills from the project.** Ours gets the finished picture and what is said, at word times, and never the plan. Everything a computer can count is counted first.
- **Their styles are config files.** Ours is the Style screen and What Cobble knows, which a person can read and delete.

## What we left, and why

- **The renderer** (Remotion, GSAP): licences of their own, and we have a renderer.
- **Website captures, stock lookups, downloads, logins.** Cobble uses the person's own footage. When something is missing it asks for it.
- **Sound effects and music on cards.** Not what this was about, and nobody asked for it.
- **Cutting people out of their background, 3D, parallax, animated type.** They make a talking video look made.
- **Its hooks and its long run of steps with many agents.** A stranger waits minutes, not an hour, for a first cut.
