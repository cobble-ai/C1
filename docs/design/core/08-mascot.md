# 08 · The mascot

Cobble: "a chill little cobblestone who does the boring part of your edit." Files: `assets/mascot/`.

## Personality

Calm, a bit sleepy, quietly competent. Never hyper, never sarcastic, never needy, never guilt-tripping. It reacts; it doesn't perform.

**Cobble is someone, and this is its face** (Peter, 25 Dec 2026). Where Cobble speaks, works, waits or finishes, the mascot is there: Home, the chat, the editor, review, export.

## States

The look comes from what is really happening, from one place in the code, so every screen agrees. Six drawings, seven states:

| State | When it is true | Look |
|---|---|---|
| idle | Connected, nothing going on. On Home it is awake without a connection too: it can still ask and start a video | `neutral` |
| listening | The person is typing or speaking to it, or dragging clips over | `interested` brows, eyes toward the box |
| thinking | A message was sent and no step has started | `neutral`, eyes up |
| working | A step is running: editing, reading, building, exporting | `focused` |
| needs you | It asked something and waits | `interested` |
| done | It finished, until the next thing happens (4 s at most in Tool) | `wow` on Moments; `happy` in Tool |
| stuck | A run failed, stopped early, or an export broke | `focused` with a flat mouth, no joke |
| asleep | The bridge is off, anywhere but Home | `sleepy` |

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
- **K3 Always** at most one per view, and **never** over footage. In Tool screens it is small (28 to 44px) and sits on an edge of the interface: the chat box, the timeline, a panel.
- **K4** The mascot is Cobble's face in the chat. One, where Cobble is now, never one per message.
- **K5** Cobble may speak as itself ("I", "me") in the back and forth: short, plain lines (V12). Labels, settings and errors stay in the third person ("Cobble"). **Never** a cartoon speech bubble with a tail, and never a line it can't back up (P7).
- **K6 Always** small files at 96px and below, large above. In practice: 28–44px in Tool screens, 56–84px beside UI on Moments, 140–200px on empty and done screens.
- **K7 Always** light-mode files in light mode.
- **K8 Never** recolour it, add accessories, change its shape, or draw it in other styles (3D, realistic, line art). The eyes, brows, mouth, tilt and position may move between the drawn moods; the body and the crack never change. The only alternative rendering is the ASCII version, for Stage only.
- **K9** Orange appears on the mascot only in the `wow` bursts.
- **K10** Motion: one small move per change of state, then still. Under reduced motion it changes without moving. Lands on the progress bar with a short settle; moves along with the fill (`ease-linear`); a small hop on `wow`. No blinking loops, no idle sway (M8).
- **K11** On iOS, the mascot's landing pairs with a light haptic (M15).
- **K12 Prefer** the mascot to a spinner, a status icon or a sentence that says the same thing.
- **K13 Never** let it cover a control, move the layout, or cost a frame of playback or export. It takes its own space or overlaps only empty space, and ignores the pointer unless it is itself a labelled button.
- **K14 Never** fake a state. No "thinking" while nothing runs, no "done" for something that failed (P7).
