# 04 · Layout and structure

## Space

- Spacing scale (px): 4, 8, 12, 16, 20, 24, 32, 48, 64, 96, 128.
- **L1 Always** use the scale. No 13s, no 37s.
- **L2 Prefer** generous space on Stage (sections 96–128 apart), tight space in Tool (8–16 between controls).
- **L3 Always** one spacing step between all sections of a page. Uneven gaps read as broken.

## Shape

| Token | Radius | Use |
|---|---|---|
| `radius-s` | 8 | Chips, small controls, clip blocks |
| `radius-m` | 12 | Inputs, buttons in Tool |
| `radius-l` | 14 | Primary buttons, list rows |
| `radius-xl` | 20 | Cards |
| `radius-2xl` | 28 | Feature cards, hero media |

- **L4 Always** nested corners: inner radius = outer radius − padding. A 20 card with 12 padding holds an 8 image.
- **L5 Never** mix sharp and rounded corners on one surface.
- **L6 Always** touch targets at least 44×44.

## Structure: one job per view

- **L7 Always** one job per screen or section. If you can't name it in five words, split it.
- **L8 Always** reading order: **what it is → proof → action**. Headline, then the evidence (product, number, quote), then one button.
- **L9 Prefer** one column. Use two columns only when the two sides are the same kind of thing (two prices, before/after). Never three different things in three columns.
- **L10 Always** one alignment line per section. Don't centre the headline and left-align the text below it.
- **L11 Prefer** the product (screenshot, video, live UI) as the largest element in any section that explains a feature.

## Anatomy

**App screen (Tool):** top bar (back, title, one action) → the work area (footage or document, largest) → controls (timeline, tools) → nothing else. Settings and secondary actions live behind a menu.

**App Moment (empty, loading, done, needs-you, limit, error):** headline (display-m) → one line of explanation → the thing the mascot sits on (progress bar, card, preview, meter) → one primary button, one secondary at most.

**Card:** media well (top, `radius-xl` − padding) → title → one line → optional action. Text never sits on the media.

**Website section:** headline → one line → the product → one action (optional). Never more than one button per section except the hero (primary + optional QR note).

## Density

- **L12** Tool screens may be dense. Stage screens never are.
- **L13 Avoid** more than about 7 items competing in one view (count every separate block the eye lands on).
- **L14 Always** check at the smallest size first: 375px wide (web), iPhone SE width (iOS), 1280×800 (Desktop).
