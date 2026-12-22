# Surface: website and marketing

Everything in `core/` applies. This file covers the website (cobble.video), the App Store page, link previews and social. All of it is **Stage** mode.

## Site

- **WEB1 Always** follow `prefers-color-scheme`, with a toggle in the footer. Both modes designed and checked.
- **WEB2** Breakpoints: 375, 768, 1280, 1440. Design mobile first.
- **WEB3** Page order: hero → how it works (3 cards) → pricing → founders → FAQ → final CTA → footer. One spacing step between sections (L3).
- **WEB4** Container max 1200px; body text max 640px (T7).

## Hero

- **WEB5** One column: headline (display-xl) → one line → one primary button → proof line (avatar + real numbers). The product below: a phone outline (R7) showing the editor mid-edit (R6), the mascot sitting on its top corner (K2), a dither floor under it (X10).
- **WEB6** The ASCII moment: a few readable command lines ("cut the pauses", "add my b-roll") break into characters and fall into the dither floor. Plays once on load (M14).
- **WEB7** QR code: desktop only, small, as a note under the button. Never a third column. Never brighter than the headline (tint the light squares bone or `surface-1`; test that it still scans).

## Sections

- **WEB8** Feature cards: media well → title → one line (card anatomy). One dotted track with a travelling playhead behind the three media wells is the section's only texture (X5).
- **WEB9** Pricing: two cards side by side (same kind of thing, L9). The recommended plan is marked with a 2px `accent` ring, not a fill.
- **WEB10** Footer: links and small print on plain `bg`; the giant lowercase wordmark with dither behind the wordmark only (X2).
- **WEB11 Never** an email address on the site. No feedback form, no "send link to my phone" (decided 16 Dec).
- **WEB12 Always** every download link goes straight to the App Store page.

## App Store

- **WEB13** Screenshots: one idea per screenshot, a headline (display, 2 lines max) on top, the phone outline below on a dither floor. Real UI, current brand (R4, R9). Make a light-mode set and a dark-mode set if the App Store allows; otherwise dark.
- **WEB14** Preview video: real footage, real edits, no texture over the screen recording.

## Link previews (Open Graph, 1200×630)

- **WEB15** `bg`, the headline in the display font, the large mascot or the phone, a dither floor. One of each. Readable at 300px wide.

## Social

- **WEB16** Posts follow Stage rules: one idea, one texture moment, real product or footage. Dot-matrix digits for counters (the downloads series).
- **WEB17 Never** texture over the founders' faces or anyone's footage in posts (P1, X4).
- **WEB18** Profile pictures: the split-stone mark or the `neutral` mascot on `bg`. Same image on every platform.
