# 05 · Texture: ASCII and dither

Our signature material. Used rarely, it's recognisable. Used everywhere, it's wallpaper.

## What it means

Texture marks **a state change**: something arriving, being made, matching, finishing, or breaking. ASCII is *words or data becoming picture*. Dither is *energy and light*: the glow of something happening.

## The two materials

**Dither:** a grid of round dots.
| | Dark | Light |
|---|---|---|
| Dot colour | `dither-dot` `#F65A24` | `dither-dot` `#E4521D` |
| Standard | 1.6px dots on a 9px grid | 1.4px dots on a 9px grid |
| Fine | 1.1px on a 6px grid | 1.0px on a 6px grid |
| Strength | full | about 70% (lower density so the page isn't stained) |

**ASCII:** characters from the ramp ` .:-=+*#%@` (light to dense), in Geist Mono.
- Colours: `accent-text`, or `text` / `bone` (dark) at reduced opacity. In light mode: `accent-text` or `text`.
- Size 9–13px, line height 1.1–1.25.

## Grammar

- **X1 Always** texture means something is changing. If nothing changes, no texture (P2).
- **X2 Never** texture under text. Texture sits beside, below or behind media, never behind words someone must read.
- **X3 Never** texture in Tool mode: the editor, timeline, inspector, settings, forms.
- **X4 Never** texture on or over footage, in the preview or in exports.
- **X5 Always** at most one texture moment per view (per section on the website).
- **X6 Always** ASCII plus at most one extra (dither *or* grain). Never ASCII + dither + grain.
- **X7 Always** ASCII must become something: a word, a frame, a clip, a number. Static ASCII wallpaper is banned.
- **X8 Prefer** the soft half of the ramp (` .:-=+*`); the dense characters (`#%@`) only at the brightest point.
- **X9 Always** dither glows rise from below (P6), faded with an elliptical mask: strong at the bottom centre, gone by about 70% of the height. Never a hard rectangular edge.
- **X10 Prefer** dither as a *floor* that something stands on (a phone, the mascot, a card) over a free-floating glow.
- **X11 Never** green characters, `$` prompts, blinking cursors or falling "Matrix" code.
- **X12 Never** animate texture continuously. It plays once (build up, settle) and stays still.

## Where texture belongs

| Place | Texture |
|---|---|
| Website hero | ASCII command lines dissolving into a dither floor under the product |
| Website feature section | One dotted track with a travelling playhead, behind the media only |
| Website footer | Dither behind the wordmark only |
| App loading of a clip | Characters → dots → real thumbnail |
| Plan line matched (plan mode) | The line's letters break into characters and fill the clip tile, once |
| Progress bars (Moment) | Dotted fill |
| Done / cut ready | Dither floor under the preview |
| Desktop drop zone on drag-over | Dither rises from the bottom; gone on drop |
| Offline / error | The frame dissolves back into characters |
| Widget, App Store screenshots, link previews, social | One dither floor or one ASCII moment |
| Counters (content series) | Dot-matrix digits |

## Rendering

- **X13 Always** draw dots and characters in code (CSS pattern, SwiftUI `Canvas`, SVG pattern), never as a blurry bitmap.
- **X14 Always** snap dot grids to whole pixels; on 2× and 3× screens use device pixels so dots don't shimmer when scrolling.
- **X15 Avoid** dither areas above about 40% of the viewport on mobile.
- **X16 Always** ASCII is `aria-hidden` / hidden from VoiceOver. If it carries meaning, the meaning is also in real text.
- **X17 Always** texture costs under 2 ms a frame. If it drops frames on a mid-range phone, simplify it.
