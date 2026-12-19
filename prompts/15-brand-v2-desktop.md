/goal Restyle the Cobble Desktop browser app to brand v2 (docs/brand/brand.md) with no change in behaviour, add the mascot to its state screens, and write reference/p15-report.md with before/after screenshots and a NOT TESTED list.

# Prompt 15: Brand v2, Cobble Desktop (browser app)

## Before you start

Run this **only after prompt 13 is merged** (first run, Home with "Plan a video" / "I've filmed it", the path bar, the end screen). If p13 isn't merged, stop and say so in the report.

## Context

Cobble is moving to brand v2: near-black, off-white, one orange, ASCII and dither texture, and the existing mascot used for app states. Everything is in `docs/brand/`:
- `brand.md`: the rules. Read all of it first. It wins over anything else.
- `tokens.css`: CSS variables plus the `.dither` and `.dither-fine` classes. Import it once at the app root.
- `mascot/small/*.svg` and `mascot/large/*.svg`: six moods each.

This is a **visual** change. The app must do exactly what it did before. Don't touch the Cloudflare Pages / Access setup, the bridge, or the speech models.

Work on a branch `brand-v2`, in small commits.

## Steps

1. **Inventory.** Find every hard-coded colour, font, radius and shadow (CSS, inline styles, Tailwind config or theme files, canvas drawing code for the timeline). Write the list to `reference/p15-inventory.md`.
2. **Before screenshots** with Playwright at 1440×900: first run, Home, plan doc with chat, clips step, the cut/editor, Check against plan (both all-matched and a missing clip, using the sample), the end screen, settings. Save to `reference/p15-shots/before/`.
3. **Tokens.** Route every style through the variables in `tokens.css`. No hex values outside the token file when done. If the app uses Tailwind, map the theme to the variables.
4. **Fonts.** Self-host Nunito 900, Geist 400/500/600 and Geist Mono 400/500 (npm `@fontsource/nunito` and `geist`, or local woff2). No Google Fonts CDN. The display font stays one variable.
5. **Restyle** to brand.md:
   - `bg` page, `surface-1`/`surface-2` panels, surfaces before borders.
   - One solid-orange element per view: the main action ("Check against plan" in the editor, "Plan a video" on Home). Text on it is `on-accent`.
   - **Path bar:** done steps get an orange check, the current step is the solid orange pill, upcoming steps are muted.
   - **Editor and timeline:** footage on pure black, plain surfaces, orange only for the playhead, selected clip ring and the main action. No ASCII, dither or mascot here.
   - **Plan doc and chat:** plan sections show their timecode in `Geist Mono` and `accent`. The chat is the user's own Claude: label it "Claude", never give it the mascot as an avatar.
6. **Mascot**, only on states that already exist:
   - Home headline: `happy`, small, beside "What are we making?" (or the existing Home heading).
   - Empty recent videos: `happy`, sitting on the top edge of the empty card.
   - Processing (Continue to the cut, Make the cut): `focused`, sitting on the progress bar at the fill point.
   - Check against plan: `wow` when everything matched, `interested` when something is missing (next to the missing item's message).
   - End screen: `wow` on the corner of the finished-cut preview.
   Use `large/` above 96px and `small/` at or below. Example copy from brand.md section 6 only where a state has no copy yet.
7. **Dither.** `.dither` on the Home "Plan a video" card (right half only, never behind its text) and the end screen. Nowhere else in the app.
8. **Motion.** Brand easing and duration from `tokens.css`. The mascot settles onto the progress bar. Respect `prefers-reduced-motion`.
9. **Don't change:** behaviour, copy (apart from step 6), routes, deployment config, the bridge.

## Checks

- Build passes. Existing tests and the p11 end-to-end plan flow still pass.
- Add a test that checks WCAG contrast for the token pairs in brand.md section 2.
- Search for old colours (maroon `#4C1620`, amber values). None remain except `#EAE0CC` used as `bone`.
- After screenshots of the same views into `reference/p15-shots/after/`, plus 1280×800 versions of Home and the editor.
- Count solid-orange elements per view and list them.
- Lighthouse accessibility on Home: 95 or higher.

## Report

Write `reference/p15-report.md` with what changed per view (before/after paths), where the mascot appears, fonts added, a **NOT TESTED** list (Safari, Firefox, Windows, real Cloudflare deploy, reduced motion by hand), and open questions for Peter, including any UI text containing "takes" (flag it, don't change it).
