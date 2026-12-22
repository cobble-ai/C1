# 08 · The mascot

Cobble: "a chill little cobblestone who does the boring part of your edit." Files: `assets/mascot/`.

## Personality

Calm, a bit sleepy, quietly competent. Never hyper, never sarcastic, never needy. It reacts; it doesn't perform.

## Moods

| Mood | App state | Example headline |
|---|---|---|
| `happy` | Welcome, empty states, first run | "No videos yet" |
| `focused` | Working: listening, matching, cutting | "Making your cut" |
| `wow` | Done, everything matched | "Your cut is ready" |
| `interested` | Needs you: a missing clip, an unclear plan | "The loop has no clip yet" |
| `sleepy` | Idle, free limit reached, offline | "That's your 3 free AI videos" |
| `neutral` | Brand use: about, profile pictures, stickers | — |

## Files

`assets/mascot/{small,large}/{mood}.svg` (dark mode) and `{mood}-light.svg` (light mode).
- **small** (up to 96px): flat body, thicker face lines.
- **large** (120px and up): thinner face lines, dither shading on the lower body.
- **light** versions: an ink outline around the body, because bone vanishes on light backgrounds (1.2:1).

## Rules

- **K1 Always** the mascot reacts to a state; it never decorates (P2).
- **K2 Always** it sits on something real: the progress bar at the fill point, the top edge of an empty card, the corner of the finished-cut preview, the end of a usage meter, the top of a phone frame. Never floating in empty space.
- **K3 Always** one per view. **Never** in Tool mode, the editor, or over footage.
- **K4 Never** the face of the chat. In Cobble Desktop the chat is the person's own Claude; the mascot never becomes its avatar and never "speaks" in chat.
- **K5 Never** speech bubbles or first-person lines from the mascot. Copy is Cobble's voice; the mascot only reacts.
- **K6 Always** small files at 96px and below, large above. Two sizes in practice: about 56–84px beside UI, about 140–200px on empty and done screens.
- **K7 Always** light-mode files in light mode.
- **K8 Never** recolour it, add accessories, change its shape, or draw it in other styles (3D, realistic, line art). The only alternative rendering is the ASCII version, for Stage only.
- **K9** Orange appears on the mascot only in the `wow` bursts.
- **K10** Motion: one small move per state, then still. Lands on the progress bar with a short settle; moves along with the fill (`ease-linear`); a small hop on `wow`. No blinking loops, no idle sway (M8).
- **K11** On iOS, the mascot's landing pairs with a light haptic (M15).
- **K12 Prefer** the mascot to a generic icon on every Moment screen; **avoid** it anywhere a person is concentrating.
