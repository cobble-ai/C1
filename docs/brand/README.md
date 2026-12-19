# Cobble brand v2 kit

## What's here

- `docs/brand/brand.md`: the brand rules (colour, type, texture, mascot, motion, copy, checks, switch-over checklist).
- `docs/brand/tokens.css`: CSS tokens and the dither classes.
- `docs/brand/mascot/small/` and `large/`: the mascot in six moods (vector redraws; swap in the original vector if you have it).
- `prompts/14-brand-v2-ios.md`: iPhone app.
- `prompts/15-brand-v2-desktop.md`: Cobble Desktop browser app (run after p13 is merged).
- `prompts/16-brand-v2-website.md`: cobble.video (the ~/website repo).

## How to use it

1. Get Sid's yes, then write the date on the `APPROVED:` line in brand.md. Pick the display font (Nunito is the default; Bricolage is a one-line swap).
2. Copy `docs/brand/` into each repo (iOS, browser app, website), and the matching prompt into that repo's `prompts/` folder. Renumber if the repo uses its own numbering.
3. Run all three on the same day (website and iOS first, then submit the iOS build for review), and do the rest of the switch-over checklist in brand.md section 11 that day.
4. Review each `reference/pNN-report.md` in the PM chat before anything ships.
