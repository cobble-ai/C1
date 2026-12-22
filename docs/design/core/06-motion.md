# 06 · Motion

Motion explains cause and effect: *you did this, so that happened*. It is never decoration.

## Feel

Things **snap together like clips landing on a timeline**. Quick, decisive, then still. No floating, no drifting, no bounce.

## Tokens

| Token | Duration | Use |
|---|---|---|
| `dur-instant` | 100 ms | Hover, press, toggles |
| `dur-fast` | 180 ms | Small moves (chips, checks, menus) |
| `dur-base` | 240 ms | Most transitions (panels, cards, screen content) |
| `dur-slow` | 360 ms | Large moves (full-screen changes, sheets) |
| `dur-stage` | 600–1200 ms | Stage choreography only (website hero, launch, done moments) |

| Token | Curve | Use |
|---|---|---|
| `ease-snap` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | Default: things arriving and settling |
| `ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | Things leaving |
| `ease-linear` | linear | Playheads and progress only (time moves at constant speed) |

## Rules

- **M1 Always** a thing animates only because its state changed (P2).
- **M2 Always** duration grows with distance and size: small and near is fast, large and far is slower.
- **M3 Never** more than one thing moving that the person didn't start (P3).
- **M4 Prefer** horizontal motion for progress and moving between steps (P6). Forward = right, back = left.
- **M5 Always** stagger in reading order, at most 30 ms between items and at most 5 items. Beyond that, animate the group as one.
- **M6 Always** interruptible: if the person acts mid-animation, jump to the end state and respond to them.
- **M7 Never** move text while it's being read, and never move or zoom the person's footage for effect.
- **M8 Never** loop. No idle animations, no pulsing, no breathing. Loading shows progress or a static state with words.
- **M9 Never** bounce, elastic or overshoot springs. Settles are short and damped.
- **M10 Always** exits are faster than entrances (about 70% of the duration).
- **M11 Always** respect reduced motion: show the end state with no movement, or a 100 ms cross-fade at most.
- **M12 Prefer** one choreographed beat per Moment (the mascot lands on the progress bar; the preview pops in with the dither floor rising), then stillness.
- **M13** Playheads and progress move with `ease-linear`. Everything that arrives uses `ease-snap`.
- **M14** Stage choreography plays **once** per visit (hero, feature track), triggered by load or scroll into view.

## Haptics (iOS)

- **M15 Always** pair a light haptic with a *snap* event: a clip landing on the timeline, a plan line matching, "cut ready".
- **M16 Never** haptics on scroll, on every tap, or for decoration.
- **M17** Success = one light tap. Error = the system warning pattern. Nothing custom beyond that.

## Sound

- **M18 Never** UI sounds. The person's audio is the only sound in Cobble.
