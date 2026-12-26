# 10 · Components

Intent and key numbers. The code holds the exact implementation.

## Buttons

| Kind | Look | Use |
|---|---|---|
| Primary | `accent` fill, `on-accent` text, 600 weight, `radius-l`, 52 tall (44 in dense Tool) | The one main action per view (C1) |
| Secondary | `surface-1` fill, `line` border (light) or `surface-2` fill (dark), `text` | The other way in |
| Quiet | Text only, `text` or `accent-text` | Undo, See all, Skip |
| Danger | `danger` text (quiet) or `danger` fill with `on-danger` text (confirm step only) | Delete, Discard |

- **U1 Always** one primary per view. **U2 Never** a disabled primary as the only button; explain what's missing instead.
- **U3** Pressed: darken fills 8%, scale 0.98, `dur-instant`. Focus: 2px `accent` ring with a 2px gap.

## Inputs

- `surface-1` fill, `line` border in light, none in dark; `radius-m`; 44 tall.
- **U4 Always** a visible label (or an accessible one for chat boxes). Placeholder text is an example, never the label.
- **U5** Error state: `danger` border plus a line of `danger` text below. Never only red.

## Chips and toggles

- Chips: `radius-s`, `surface-2`; selected = `accent` 2px ring or `accent` fill with `on-accent` text (one selected-fill group per view).
- Toggles: platform-native where it exists (iOS switch tinted `accent`).

## Progress

- **U6** Moment progress: a dotted fill (`dither-dot`) on a `surface-2` track, `ease-linear`, the mascot riding the fill point.
- **U7** Tool progress (export, upload in a toolbar): a plain 2px `accent` line. No dots in Tool mode (X3).
- **U8** Steps (path bar): done = muted with an `accent-text` check; current = solid `accent` pill; upcoming = muted outline. Moves left to right (P6).

## Timeline

- Clip blocks `surface-2`, `radius-s`; selected clip: 2px `accent` ring; playhead: 2px `accent`, full height, `ease-linear`.
- Captions and music tracks: `line` blocks, thinner.
- **U9 Never** texture or display type on the timeline. The mascot may sit on its top edge while Cobble edits, clear of clips, ruler and controls (K13).

## Chat

| Speaker | Look |
|---|---|
| The person | `surface-2` bubble, right-aligned |
| Cobble | No bubble, left-aligned text. Its face is the label (K4), so its name isn't repeated |
| Cobble (system actions, e.g. "I cut 5 silences") | A result row: `accent-text` check icon, the result in `text`, an Undo quiet button |

- **U10 Always** one mascot in the chat, where Cobble is now, carrying the state: no spinner, no second status icon. **U11 Always** results with real numbers (V2) and an Undo.

## The slot and the box

Home's start, and the pattern for any screen that opens with "what now?".

- **One slot asks, one box answers.** The slot holds the only display type on the screen: one question from Cobble, on one line (36px, down to 26px for a long one). The box right under it is where the answer goes.
- The question is always a question (V17). When it changes, only the words change: the box, the taps and everything under them stay where they are.
- Idea rows are questions too: 8 words at most, 16px, normal weight, 56px high. ✕ on hover or focus means "not this one", for good.
- Under an asked question: 2 or 3 taps, only when they are honest kinds of answer ("A friend", "Family", "A customer"), never a guess, and a quiet "Ask me something else". Escape goes back.
- A reel an idea came from is one card: its thumbnail and three beats of three words at most. No sentences.
- The send arrow is the view's one orange. With an empty box it is dimmed.

## Cobble's line

The one place Cobble says something outside the chat: the mascot, one line of up to 20 words, then two or three taps.

- The mascot sits on the edge of the box or card the line belongs to (K2).
- Every question has 2 or 3 taps, plus **Type it** and **Skip**. Skipping saves nothing.
- An idea shows its source small: a thumbnail and "@handle", or the person's own words. Tapping it shows the rest.

## Cards and lists

- Cards: `surface-1`, `radius-xl`, 20–28 padding; media well inset with nested radius (L4).
- Lists: rows on `bg` separated by space (dark) or a `line` divider (light dense lists). Row height 56–72.

## Toasts

- `surface-2` (dark) / `text` with `bg` text (light, inverted for visibility), `radius-l`, bottom of screen, one line plus one quiet action. 4 s, then gone. Never stack more than one.
