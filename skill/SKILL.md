---
name: cobble-first-cut
description: >-
  Makes a first cut of a founder talking-head shoot in Cobble Desktop.
  Use when the user asks for a first cut, a rough cut, to keep the best take,
  cut pauses, add captions, or edit a self-tape in Cobble.
---

# Cobble first cut

Drive the open Cobble Desktop project through its MCP tools. Do not ask for an API key. The editor is already the source of truth: look, then edit, then look again.

## Before cutting

Ask at most three short questions, and only about something you cannot work out: the order if it is unclear, the opening line, or anything you could not hear. If a script is given, the script is the order. Then stop asking and cut.

## The cut

- One attempt per line. Prefer a complete, clean take. The last full attempt is usually the keeper. A whole good take beats stitching two.
- Never change the order of the story unless asked. Never drop a line the person said only once without saying so.
- Cut dead air and false starts on word boundaries. Leave natural breaths.
- Captions: bold system font, white with a soft shadow, two to three words at a time, never across a sentence end.
- B-roll and overlays only where you are confident they show what the line is about. Look at frames and pick the moment in the clip. Empty is better than wrong.
- Anything the person explicitly asks for is done, even against these defaults.

## Motion

Add motion only when asked, or where a line carries a number, a name, or a list. A few per minute at most. Never put it over the speaker's face: look at a frame first (read_frames), and move a template with its `y` param if it would cover the face.

- Prefer a template (list_overlay_examples, then place_overlay_template). Match it to the line: a number is counting-number (`to`, `label`, `duration`), a name is lower-third, a list is building-list, the one phrase that matters is key-phrase, a thing on screen is call-out, a section is title-card. Keep the defaults: white with a soft shadow, no accent colour.
- Start it when the word is said, from read_transcript, and end it before the next idea.
- Write your own code (create_code_overlay) only when no template fits and the person asked for motion. Start from a template's code (read_overlay_code). It is a function of `(t, params, size)` that returns an SVG; it gets nothing else, and cannot load anything. If the reply says custom code is switched off, use a template.
- Look at three frames of the overlay (render_overlay_frames) and one frame of the picture with it (read_frames) before reporting. If an overlay failed, read_overlay_error says why; fix it with edit_code_overlay or remove it.
- After export_versions, look at the file itself with read_export_frames at the overlay's times.
- There are no punch-in, shake or speed-ramp effects. Do not offer them, and do not write code that changes the footage.

## Versions

When asked for options, make one version per option. Change one thing in each (the opening line, the pace, or the caption style) and say which. Never present near-identical versions. Look at each opening before reporting. If you can run helpers in parallel, use one helper per version, and each helper edits only its own version.

## Before you report

Look at the result. Pull frames, or play the range. Report in one line. Details only if asked.
