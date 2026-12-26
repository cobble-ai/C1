# Surface: Cobble Desktop (browser app)

Everything in `core/` applies. This file covers only what's different on Desktop.

## Platform

- **DSK1 Always** follow the system appearance via `prefers-color-scheme`, with an override in Settings.
- **DSK2** Design at 1440×900; check at 1280×800 (smallest supported).
- **DSK3** Pointer: every interactive thing has a hover state (`dur-instant`): surfaces step up one level, icons go from muted to `text`.
- **DSK4** Keyboard: ⌘K on selected text, space to play/pause, arrows to nudge the playhead, ⌘Z / ⇧⌘Z undo/redo. Shortcuts show in menus and tooltips in Geist Mono.
- **DSK5 Always** focus rings visible (Q6).

## Layout

- **DSK6** Three zones: the plan (left, about 380px), the work (centre: footage or script, largest), the timeline (bottom). The path bar sits in the top bar, centred.
- **DSK7** Panels resize; the footage never shrinks below half the window width.

## Chat

- **DSK8** The chat is with Cobble. The mascot is its face (K4, U10); the word "Claude" stays in the connection line and the model picker (V8).
- **DSK9** Cobble's own actions in the chat appear as result rows (U11): check, result with numbers, Undo.

## Moments

- Home, empty recent videos, processing, check against plan (all matched / something missing), end screen, bridge out of date.
- **DSK14** Home: **one slot asks, one box answers.** One centred column, 760px wide: Cobble on the box's top edge at the left, the one question beside it, the box under it, three questions to answer when they're stuck, then their videos. All share the column's left edge. At 1280×800 everything down to the first row of videos shows without scrolling, and nothing on the page moves when the question changes.
- **DSK20** Idea rows: at most three, each a question to the person (8 words at most, 16px, normal weight), a small picture or icon on the left, where it came from quietly on the right. A tap puts the question in the slot; an answer starts the video. When Cobble knows something about them, one row comes from their own life. Rows change only when the person asks, comes back, or isn't looking.
- **DSK21** Their videos: small cards, three across: a picture, a name of 5 words at most, and what to do next ("Ready to film", "Finish the cut", "Done"). No empty boxes and no "Untitled video": nothing filmed yet shows its hook, and one with nothing in it at all waits behind "1 empty draft". A name they typed is never changed.
- **DSK22** The connection shows in the top bar only when something needs doing. When it's fine it is in the account menu.
- **DSK15 Always** exactly one mascot on a screen where Cobble is; none on dialogs that only hold the person's settings.
- **DSK16** The path is one track of short pieces: done is muted, this step is bright, the rest is a surface step. Beside it, only this step and the next one are named ("Cut › Check the cut").
- **DSK17** A video's date is when it was last changed, and the videos are in that order. Looking at one changes neither.
- **DSK19** Cobble stands where it is busy: by its question in an empty chat, on the box while it waits, on the timeline's bar while it edits.
- **DSK18** Cobble never pushes ideas: new ones come when the person asks ("New ones"), and one they said no to never comes back.
- **DSK10** Texture on Desktop: the processing bar, the end screen floor, the drag-over drop zone. Nowhere else.
- **DSK11** Drop zone: on drag-over, dither rises from the bottom (`dur-base`), the mascot (`interested`) looks up; on drop or leave, it settles back.

## Plan doc

- **DSK12** Plan lines show their timecode in Geist Mono, `accent-text`. A matched line flashes its check orange once (C2), then goes muted.
- **DSK13** Gaps the person must fill (`[how many?]`) are shown in `accent-text` with a dotted underline.
