# 07 · Rendering and imagery

How things are drawn, and how the product and footage are shown.

## Depth

- **R1 Never** drop shadows, glass blur or inner glows. Depth comes from surface steps (`bg` → `surface-1` → `surface-2`).
- **R2 Prefer** a 1px `line` border only where a surface step is too weak (light mode inputs, dashed empty areas).
- **R3** Overlays (sheets, menus) sit one surface step up and dim what's behind with `bg` at 60% (dark) or `text` at 20% (light). No blur.

## Showing the product

- **R4 Always** real UI from the current build, in the current brand. Re-capture screenshots when the UI changes.
- **R5 Always** a real person's real footage in any product image (ours or a consenting creator's). No stock video.
- **R6 Prefer** showing the product mid-action (the chat saying "I cut 5 silences", a clip snapping in) over an idle screen.
- **R7** Device frames: **phone outline only**. A rounded rectangle in `surface-2` with the screen inside, no realistic hardware, no reflections, no notch art beyond a simple shape. Desktop: a plain window with three dots, no browser chrome.
- **R8 Always** crop screenshots to the part that tells the story. No full screens with tiny unreadable text; zoom in.
- **R9 Never** fake UI made for marketing, mock data dressed as real, or screenshots from a different brand era (old colours, teal).
- **R10 Always** UI text readable at the size it's shown. If it isn't, crop tighter or show less.

## Footage

- **R11 Never** filters, colour grades, overlays or brand colour on the person's footage, in the app or in marketing.
- **R12 Always** footage on `footage-bg` black, letterboxed if needed. Never stretched, never cropped silently.
- **R13** Thumbnails: real frames, chosen from the most expressive moment (a face, a gesture), not the first frame.

## Icons

- **R14 Always** outline icons, 1.8px stroke at 24px, round caps and joins. Scale the stroke with the icon.
- **R15 Never** filled, duotone or emoji icons. iOS may use SF Symbols in Tool UI at regular weight where they match (see `surfaces/ios.md`).
- **R16** Icons are `text` or `text-muted`. Orange only for the active or selected state.

## Illustration

- **R17 Always** the mascot is the only illustration. No spot illustrations, people drawings, abstract shapes or 3D objects.
- **R18** The `>` crack from the mascot may be used alone as a small brand glyph (links, notifications, list markers on Stage).

## Logo and wordmark

- **R19 Always** the wordmark is lowercase "cobble" in the display font.
- **R20** The split-stone mark is for app icons and profile pictures. It sits on `bg` (dark) or `bg` (light), never on footage or texture.

## Exports and outputs

- **R21 Never** brand colour, texture or the mascot in exported videos. The free tier's small mark is monochrome white at low opacity, bottom corner, nothing else.
