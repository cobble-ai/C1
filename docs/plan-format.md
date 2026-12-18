# The Cobble plan format

A video plan is the script of a video, line by line, with the shot for each line. Cobble reads a plan from almost any pasted text. The Cobble plan format is the one that reads back exactly: what you paste is what you get.

```
COBBLE PLAN
HOOK | "I tried to edit this video with AI." | face-close
1 | "It got three things wrong." | face-top-screen-bottom | screen: the editor timeline
2 | "First, it cut my best line." | screen-only
3 | "Then it picked the wrong music." | broll-over-voice | laptop, typing
END | "Link in bio." | face-close
```

## Rules

- The block starts with a line that says `COBBLE PLAN` (Markdown `#`, bold or a code fence around it are fine). It ends at the first blank line or the first row that is not a plan row.
- One row per line of the video, in the order of the video. The cut keeps this order.
- Each row is cells separated by `|`:
  1. **Label:** `HOOK`, `END`, or a number. Numbers are for reading only; the order of the rows is the order.
  2. **Words:** what is said, in double quotes. A quote inside is `\"`, a backslash is `\\`. `""` is a silent shot.
  3. **Layout:** one of the ids below.
  4. **Shot note** (optional): anything about the shot ("laptop, typing", "Stripe dashboard"). It runs to the end of the row and may contain `|`.

## Layouts

| Id | What it is |
| --- | --- |
| `face-close` | The speaker, close up. |
| `face-full` | The speaker, full frame. |
| `face-top-screen-bottom` | The speaker in the top half; a screen recording or B-roll in the bottom half. On a 16:9 canvas the halves are left and right. |
| `screen-only` | A screen recording fills the frame; the speaker's voice plays under it. |
| `broll-over-voice` | B-roll fills the frame; the speaker's voice plays under it. |
| `custom` | Anything else, described in the shot note. Cobble places the words but does not build the layout. |

## Getting a plan from Claude or ChatGPT

The paste box has **Use with Claude or ChatGPT**. It copies this instruction; paste it into the chat before you ask for a script:

> When you write a video script for me, end your answer with a Cobble plan: a plain-text block, not a table, exactly in this shape: … (the block above) … One row per spoken line, in order, numbered 1, 2, 3 between HOOK and END. Put the words I will say in double quotes. The layout is one of: face-close, face-full, face-top-screen-bottom, screen-only, broll-over-voice, custom. After it, an optional note about the shot. Nothing else inside the block.

When a pasted text has a Cobble plan block, Cobble reads only the block and ignores the rest of the answer.

## Pasting anything else

Without a block, Cobble reads the text with fixed rules (no model):

- numbered and bulleted lists; labels like `HOOK:`, `Hook –`, `END:`, `Outro`, `CTA`, `Line 3:`, `[POINT 1]`;
- Markdown tables with a column for the words (Line, Script, VO, Dialogue…) and one for the shot (Shot, Visual, B-roll…);
- text from Google Docs and Notes (curly quotes, non-breaking spaces, stray bullets);
- typical chat answers: headings, bold, a `Script:` part, `[B-roll: …]` brackets, and a `B-roll` part that points at lines (`Line 2: laptop, typing`). Parts called Hook options, Notes, Caption, Hashtags and the like are left out, and Cobble says so.

The words are the quoted part of a line. Without quotes, they are the sentence before the shot description.

Shot phrases map to layouts through a fixed table (`packages/core/src/video-plan/plan-layout-phrases.ts`): "close-up", "talking head", "to camera" → `face-close`; "full frame", "wide" → `face-full`; "face top, screen bottom", "split", "me on top", "screen below" → `face-top-screen-bottom`; "screen recording", "screen only", "show the app" → `screen-only`; "B-roll", "cutaway", "over voice" → `broll-over-voice`.

Cobble never guesses a layout and hides it:

- a shot phrase not in the table makes the line `custom`, keeps the phrase as its shot note, and is listed as something to check;
- a line with no shot gets the style's default layout (`face-close` without a style), marked *suggested*;
- with no line marked as the hook or the end, the first line is the hook and the last is the end, and Cobble says so.

With an agent connected, **Tidy with my agent** asks your own agent to turn messy text into a plan through the `plan_set` tool. Without an agent, the rules above are the whole path.
