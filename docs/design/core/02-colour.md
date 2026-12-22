# 02 · Colour

Colour carries meaning. Learn the meanings, not just the swatches. Exact values live in `tokens/`.

## What each colour says

| Colour | Means | Typical use |
|---|---|---|
| **Orange** (`accent`) | *Act here. This just changed. This is now.* | Main button, playhead, selection, progress fill, checks, the cut point |
| **Text / muted** | *Information.* Muted means settled, secondary or done | Copy, labels, finished steps |
| **Bone** (`bone`) | *Cobble's own voice* | The mascot, brand headlines on Stage screens (dark mode) |
| **Danger red** (`danger`) | *Something is wrong or will be destroyed* | Errors, delete, failed export |
| **Surfaces** | *Where things sit* | Backgrounds, cards, raised areas |
| **Footage black** | *The person's video lives here* | Behind video, in both modes |

## The palette, both modes

| Token | Dark | Light |
|---|---|---|
| `bg` | `#121110` | `#F5F4F1` |
| `surface-1` (cards, panels, inputs) | `#1A1817` | `#FFFFFF` |
| `surface-2` (raised, hover, clip blocks) | `#232120` | `#ECEAE6` |
| `line` | `#2E2B29` | `#D9D6D1` |
| `text` | `#F3EFEA` | `#171514` |
| `text-muted` | `#A39E98` | `#625C57` |
| `accent` (fills) | `#F65A24` | `#F65A24` |
| `accent-text` (orange text and icons) | `#F65A24` | `#B8410F` |
| `on-accent` | `#121110` | `#171514` |
| `danger` | `#F0646A` | `#C62F36` |
| `on-danger` | `#121110` | `#FFFFFF` |
| `bone` | `#EAE0CC` | `#EAE0CC` (mascot only) |
| `ink` | `#2A1206` | `#2A1206` |
| `footage-bg` | `#000000` | `#000000` |
| `dither-dot` | `#F65A24` | `#E4521D` |

Contrast (checked): main text 16.5:1 in both modes; muted 7.1:1 dark, 6.0:1 light; dark text on orange 5.8:1 dark, 5.6:1 light; orange text 5.8:1 dark, 5.0:1 light.

## Rules

- **C1 Always** one solid-orange fill per view (P3). Everything else orange is small: a playhead, a 2px ring, a check, a progress fill.
- **C2 Prefer** orange on the thing that just changed over grey. Once it has settled, let it fall back to `text-muted`. (A matched plan line flashes its check orange; a finished step turns muted.)
- **C3 Never** white text on orange. Text on orange is `on-accent` (dark) in both modes.
- **C4 Never** orange for errors or destructive actions. Orange means *go*. Errors use `danger`, always with an icon and words, never colour alone.
- **C5 Never** two orange things a person could confuse for "the main action". If there's a second action, it's a secondary button.
- **C6 Always** separate with surfaces before lines: `bg` → `surface-1` → `surface-2`. Use `line` only where surfaces can't do it (inputs, dashed empty areas, dividers in dense lists).
- **C7 Always** `accent-text` for orange text and icons, `accent` for fills. In dark they're the same; in light, text needs the deeper orange to stay readable.
- **C8 Avoid** muted text below 13px on `surface-2`; contrast drops close to the floor.
- **C9 Always** `footage-bg` (black) behind video, in both modes. A light-mode editor still frames footage in black.
- **C10 Never** brand colour in anything the person exports or posts.
- **C11 Never** pure black (`#000`) or pure white (`#FFF`) as a page background. Footage areas excepted; light-mode cards may be white on the off-white `bg`.
- **C12 Avoid** warming the neutrals further. If you can call a background "brown" or "cream", it has gone too far (maroon and beige-editorial are where we came from).
- **C13 Never** Claude's terracotta, green "terminal" text, purple, or rainbow accents.
- **C14 Always** check every new colour pair in both modes against the targets in `11-quality.md`.

## Light mode specifics

- **C15** Light mode is not dark mode inverted. Surfaces go *lighter* as they rise (`bg` off-white → `surface-1` white). Raised = whiter.
- **C16** Bone disappears on light backgrounds (1.2:1). In light mode, brand headlines use `text`, and the mascot uses its light-mode files (ink outline). See `08-mascot.md`.
- **C17** Dither dots in light mode use `dither-dot` (slightly deeper orange) at lower density (see `05-texture.md`) so the page doesn't look stained.
