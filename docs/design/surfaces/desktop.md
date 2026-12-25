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
- **DSK14** Home: one tile for the next video (Cobble's idea on top, the box where a video starts under it, Cobble on its edge), and the person's own videos big beside it. At 1280×800 both are visible without scrolling. On a narrow window the tile comes first. Ideas never push the videos down.
- **DSK15 Always** exactly one mascot on a screen where Cobble is; none on dialogs that only hold the person's settings.
- **DSK16** The path is one track of short pieces: done is muted, this step is bright, the rest is a surface step. Beside it, only this step and the next one are named ("Cut › Check the cut").
- **DSK17** A video's date is when it was last changed, and the videos are in that order. Looking at one changes neither.
- **DSK19** Cobble stands where it is busy: by its question in an empty chat, on the box while it waits, on the timeline's bar while it edits.
- **DSK18** Two noes in a row and Cobble stops offering. The next idea is the person's to ask for.
- **DSK10** Texture on Desktop: the Home "Plan a video" card (right half, never behind text), the processing bar, the end screen floor, the drag-over drop zone. Nowhere else.
- **DSK11** Drop zone: on drag-over, dither rises from the bottom (`dur-base`), the mascot (`interested`) looks up; on drop or leave, it settles back.

## Plan doc

- **DSK12** Plan lines show their timecode in Geist Mono, `accent-text`. A matched line flashes its check orange once (C2), then goes muted.
- **DSK13** Gaps the person must fill (`[how many?]`) are shown in `accent-text` with a dotted underline.
