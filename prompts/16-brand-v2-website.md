/goal Restyle cobble.video (the ~/website repo) to brand v2 (docs/brand/brand.md) without changing its copy, structure or buttons, add the mascot, ASCII and dither where the brand allows, and write reference/p16-report.md with before/after screenshots and a NOT TESTED list.

# Prompt 16: Brand v2, website (cobble.video)

## Context

The website moves from maroon/bone to brand v2: near-black, off-white, one orange, ASCII and dither texture, and the mascot. Everything is in `docs/brand/`:
- `brand.md`: the rules. Read all of it first. It wins over anything else.
- `tokens.css`: CSS variables plus `.dither` and `.dither-fine`.
- `mascot/small/*.svg` and `mascot/large/*.svg`.

This is a **visual** change to the current home page (the "Version C" layout). Keep the copy, the section order and how the buttons work:
- On phones: the App Store download only.
- On desktop: the download plus the "send the link to my phone" option.
- No email address anywhere; the footer keeps its feedback form.

Work on a branch `brand-v2`, in small commits.

## Steps

1. **Before screenshots** with Playwright at 375, 768, 1280 and 1440 wide (full page). Save to `reference/p16-shots/before/`.
2. **Tokens and fonts.** Import `tokens.css`. Route every colour, font and radius through it. Self-host Nunito 900, Geist 400/500/600 and Geist Mono 400/500. No Google Fonts CDN.
3. **Hero.** `bg` background. Headline in the display font (white, or `bone` if it reads better). One ASCII moment: a soft glow of characters (brand.md ramp, `Geist Mono`, `aria-hidden`, text colour at about 50% opacity) rising just above the product shot. Behind it, the `.dither` glow from the bottom of the section. The product shot or demo video stays the biggest thing on the screen.
4. **Middle sections.** Plain `surface-1` cards, surfaces before borders. No texture except **one** section that shows the idea "words become video" if such a section exists. If it doesn't, don't add one; note it in the report.
5. **Footer.** Big wordmark in the display font, `.dither` glow behind the wordmark only (never behind the links, form or small print), the feedback form restyled (labelled `textarea`, orange "Send" button with dark text).
6. **Mascot.** At most two places on the page: (a) `happy` beside or peeking over the edge of the product shot in the hero, (b) `sleepy` on the 404 page with a link home. Use `large/` above 96px. Don't put it in the nav.
7. **Buttons.** Exactly one solid-orange button visible per screen-height. Secondary buttons use `surface-1` with a `line` border.
8. **Link preview.** Regenerate the Open Graph image (1200×630): `bg`, the current headline in the display font, the large `neutral` or `happy` mascot, a dither glow from below. Update the meta tags if the file name changes.
9. **Motion.** Brand easing and durations; sections may snap in once on scroll. Respect `prefers-reduced-motion`.
10. **Don't change:** copy, section order, links, the App Store URL, analytics, the feedback form's endpoint.

## Checks

- Build passes. No layout overflow at 375px.
- Lighthouse on mobile: accessibility 95 or higher, performance not lower than before (note both numbers).
- WCAG contrast check for the token pairs in brand.md section 2.
- Search for old colours (maroon `#4C1620`, amber). None remain except `#EAE0CC` used as `bone`.
- After screenshots at the same four widths into `reference/p16-shots/after/`, plus the new OG image.
- Count solid-orange buttons per screen-height.

## Report

Write `reference/p16-report.md` with what changed per section (before/after paths), the Lighthouse numbers before and after, where the mascot appears, a **NOT TESTED** list (real deploy, Safari, link preview in X/iMessage/WhatsApp), and open questions for Peter. Flag any copy that uses the word "takes" (don't change it).
