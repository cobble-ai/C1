# Prompt 15: brand v2 in Cobble Desktop (report)

Branch `brand-v2`, cut from `main` at `b9c37736`. Prompt 13 is merged on `main` (`9ce2c45d`), so the restyle covers its screens. **Not merged. Not pushed yet** (see "Push", below). No Cloudflare deploy. The bridge, the models and Access are untouched.

## Undone first (the website instructions sent here by mistake)

**In this repo (cobble-desktop):**
- `prompts/16-brand-v2-website.md` removed in its own commit on `main`: `a6794af0` "Remove prompts/16-brand-v2-website.md: it belongs to the website repo, not this one." (It came in with the first "Add brand v2 kit", `0e1faa5f`. That commit also holds docs/brand, which stays.)
- An empty `brand-v2` branch had been started from the website prompt. It held nothing but that wrong start, so it was deleted. The `brand-v2` branch here now is a new one for prompt 15.
- No website copy changes, merges or restyle work were done in this repo. git status, the log and the branches show nothing else from that message.

**In the website repo (`~/website`): nothing reverted, on purpose.** The wrong work there: the `brand-kit` branch was merged into `main` locally (`127180f`), and a website `brand-v2` restyle was started. Another Claude session was live in that repo (its own `brand-v2`), and it had already pushed `main` at `127180f` and `brand-kit` at `8201aa7` to origin. Reverting would undo or collide with that session's pushed work, and there is no way to rewrite it without a force-push. So the website repo is left as it is. **Open question 1** asks whether you want `git revert -m 1 127180f` on the website's main once that session is done.

## Kit added (Part 2)

`b9c37736` "Add brand v2 kit" on `main`: `CLAUDE.md` with the brand line (force-added, because `.gitignore` ignores CLAUDE.md), the approval line in `docs/brand/brand.md` set to "APPROVED: Peter, 20 Dec 2026 (Sid to review)", and `prompts/15-brand-v2-desktop.md`. `docs/brand/` (brand.md, tokens.css, README.md, mascot small/ and large/) was already there from `0e1faa5f`, so it was not added again.

## Commits on brand-v2

| Commit | What |
|---|---|
| `b3934084` | Step 1–2: `reference/p15-inventory.md`, `apps/web/e2e/brand-shots.spec.ts`, before shots |
| `7f70714b` | Steps 3–4: tokens imported, fonts self-hosted, `--accent` → `--emph` rename, CSS routed through tokens |
| `f8a840cd` | Copy: takes → clips, chat labelled "Claude" (6 locales) |
| `389e5779` | Steps 5–8: restyle, mascot, dither, motion |
| `f0f5d7c9` | The rest of the UI colours (canvas, timeline, dialogs), the contrast test |
| `c95135ff` | After shots; the New video e2e expects the new error red |
| `6336ea19` | App icon and manifest in brand colours, orange count, Lighthouse report, inventory "after" section |

## What changed, per view

Shots are 1440×900 unless marked. Before: `reference/p15-shots/before/`. After: `reference/p15-shots/after/`. File names match.

| View | Before → after | What changed |
|---|---|---|
| First run (welcome, about, connect) | `01-first-run-welcome.png`, `02-first-run-about.png`, `03-first-run-connect.png` | `bg` page, Nunito 900 headline in bone, orange Start / Next (dark `on-accent` text), Geist UI text. The app mark is in brand colours (it was green). |
| Home, empty | `04-home-empty.png`, `04b-home-empty-1280.png` (1280×800) | Nunito "Hi" headline. The Plan a video card has the orange icon tile as its one solid orange, with dither in the card's right half, never behind the text. The empty "Your videos" card is `surface-1` with the happy mascot on its top edge. |
| Home, with a video | `13-home-with-a-video.png` | The same, plus the small happy mascot beside the headline (shown only when there are videos, so Home never has two mascots). |
| Script with chat | `05-script-with-chat.png` | Path bar (below). "Ready to film" is the solid orange action. Chat is titled "Write with Claude". |
| Clips (New video) | `06-clips.png` | "Continue" is solid orange. Surfaces instead of borders. |
| Plan doc | `07-plan.png` | Clip timecodes in Geist Mono and orange. "Make the cut" is solid orange. |
| Making the cut | `08-making-the-cut.png`, `08b-cut-ready.png` | Nunito headline in bone. A new orange progress bar with the mascot (focused while working, wow when done) sitting at the fill point. Ticks are orange. "Open the cut" is solid orange. |
| Editor | `09-editor.png`, `09b-editor-1280.png` (1280×800) | "Check against plan" is the solid orange main action, and Export is now secondary (`surface-2`). The playhead and the selected-clip ring are orange. The viewer is on `footage-bg` black. No ASCII, dither or mascot in the editor chrome. The chat panel is titled "Claude". |
| Check against plan | `10-check-open-items.png`, `10b-check-all-matched.png`, `11-check-missing-clip.png` | All matched: wow mascot beside "Matches your plan". Missing clip: interested mascot beside the missing line's "Cut: Not in the cut." |
| End screen | `12-end-screen.png` | Nunito headline in bone. Wow mascot on the preview's top-right corner. Dither under the preview, away from the text. "Plan your next video" is solid orange. |
| Settings | `14-settings.png` | Tokens only: surfaces, Geist, 10px control radius. |

**Path bar (all journey screens):** done steps have an orange check, the current step is the solid orange pill with dark text, and upcoming steps are muted. The bar is `surface-1` with no border.

## Solid-orange elements per view

Counted from the DOM at screenshot time (visible, not covered, with a background equal to `--accent`), in `reference/p15-shots/after/orange-count.txt`:

| View | Count | Elements |
|---|---|---|
| First run welcome / about | 1 | Start / Next |
| First run connect | 0 | Its only button is "Do this later", left secondary |
| Home (empty, 1280, with a video) | 1 | The Plan a video tile |
| Settings | 0 | |
| Script | 2 | Ready to film + the path pill |
| Clips | 2 | Continue + the path pill |
| Plan | 2 | Make the cut + the path pill |
| Making the cut (done) | 3 | Open the cut + the path pill + the 6px progress fill |
| Editor (1440 and 1280) | 2 | Check against plan + the path pill |
| Check (open, all matched, missing) | 2 | The Check button + the path pill |
| End screen | 1 | Plan your next video |

Small orange that isn't a fill (the playhead, ticks, timecodes, the 2px selection ring) is not counted. It is the "small orange" brand.md allows.

## Mascot locations

All mascots come from `docs/brand/mascot/` through `apps/web/src/components/brand/Mascot.tsx`: `small/` at 96px or less, `large/` above. They are decorative (`alt=""`, `aria-hidden`).

| Where | Mood | Size | File |
|---|---|---|---|
| Home headline (only when there are videos) | happy | 44 | `components/home/HomePage.tsx` |
| Home, empty Your videos card, on its top edge | happy | 72 | `components/home/HomePage.tsx` |
| Making the cut, on the progress bar at the fill point | focused, then wow when done | 44 | `components/video-plan/cut/MakingTheCut.tsx` |
| Check panel, all matched, beside the summary | wow | 44 | `components/video-plan/check/PlanCheckPanel.tsx` |
| Check panel, beside the first missing item | interested | 44 | `components/video-plan/check/PlanCheckPanel.tsx` |
| End screen, on the preview's corner | wow | 56 | `components/video-plan/DoneScreen.tsx` |

It settles onto its place with the brand easing (`cb-settle`; wow does a small hop). Under `prefers-reduced-motion` the global rule in tokens.css stops it.

## Fonts added

Self-hosted in `apps/web/public/fonts/brand/` (180 KB of woff2), declared in `apps/web/src/brand/fonts.css`, with no Google CDN:
- Nunito 900
- Geist 400, 500 and 600
- Geist Mono 400 and 500

Each comes in Latin, Latin Extended and Vietnamese subsets (the app ships a vi locale). Licences: OFL 1.1, with the texts next to the files and a section in `LICENSES.md`. The display font is one variable (`--font-display`). The old JetBrains Mono @font-face was removed.

## Checks

| Check | Result |
|---|---|
| Build (`pnpm build`) | passes |
| Typecheck, i18n keys (`scripts/check-i18n-keys.mjs`) | pass |
| Web unit tests (`vitest run`) | 594 files, 3827 passed, 7 skipped |
| WCAG contrast for the brand.md section 2 pairs | `apps/web/src/brand/brand-contrast.test.ts`, 18 tests pass. text/bg 16.5:1; text-muted/bg 7.1:1; on-accent on accent 5.75:1; accent on bg / surface-1 / surface-2 5.75 / 5.4 / 4.9:1; danger on every surface ≥4.5:1. It replaces `video-plan/plan-contrast.test.ts`, which tested the old palette. |
| p11 plan flow and Cobble e2e (plan-flow, plan-check, plan-cut, plan-view, plan-a11y, home, journey, new-video, script, sample-tour, agent-panel) | 41 run: 39 passed, 2 env-gated skips. One failure on the first run: the New video test asserted the old error red. It now expects `--danger` and passes. |
| Old colours | No maroon `#4C1620` or amber left in UI chrome. The app manifest had `#120C0E` / amber `#EC8E2D`, and `index.html` had `#120C0E`; both are now `#121110`. Bone appears only as `--bone`. Amber remains only in content (see the inventory). |
| Hex outside the token files | The UI-chrome literals went from 654 to 58, and each of the 58 is explained in `reference/p15-inventory.md` ("After the restyle"): the content colours people pick, black behind exported footage, translucent shadows over footage, test data, the theme-color meta tag and `--danger`. |
| Lighthouse accessibility, Home (production build, desktop) | **100**. Report: `reference/p15-lighthouse/home-accessibility.html`. The first-run welcome also scored 100. |

## Push

**brand-v2 is committed locally but not on GitHub.** Both ways to push failed:
- SSH: the key on this machine signs in as a different GitHub identity (a deploy key for another repo), so `PeterZZZNZ/cobble-desktop` answers "Repository not found".
- HTTPS through the logged-in `gh` account: GitHub refuses because the token lacks the `workflow` scope, and the branch contains `.github/workflows/bridge-windows.yml`.

To push, either run `gh auth refresh -s workflow` and then `git -c credential.helper='!gh auth git-credential' push -u https://github.com/PeterZZZNZ/cobble-desktop.git brand-v2`, or push with an SSH key that has access. The GitHub repo has no branches yet, so the first branch pushed becomes its default. You may want to push `main` first.

## NOT TESTED

- Safari, Firefox and Windows (Chromium on macOS only).
- A real Cloudflare deploy (not deployed, on purpose).
- Reduced motion by hand (the CSS rule is in place, but nobody watched it with the OS setting on).
- The Making the cut "focused" mascot mid-progress in a screenshot: the sample cut finishes in under 2 s, so the after shot shows the done state (wow, full bar).
- Light mode (brand.md: dark only for now; the light branches in canvas code were left working but not restyled).

## Open questions for Peter

1. **Website repo:** revert the brand-kit merge on the website's `main` (`git revert -m 1 127180f`) once the other session there is done? I left it because that session had already pushed on top of it.
2. **Logo:** brand.md says the split-stone logo stays, but the kit has no logo file. The app's mark (`public/favicon.svg` and the PNG icons) is the old sun-in-ring shape, recoloured orange on `bg`. Can you send the split-stone logo as an SVG?
3. **Error red:** brand.md has no token for errors. I added `--danger: #FF6369`. Is a red OK, or do you want errors in bone or orange?
4. **Path pill:** the prompt asks for the current step as a solid orange pill *and* one solid orange action per view, so journey screens and the editor have two solid oranges. Keep it, or make the pill an orange outline?
5. **Comment markers:** new review comments are saved into projects in amber (`#f59e0b`). Changing that changes saved data. Move them to bone?
6. **First-run connect step:** its only button is "Do this later", so the screen has no orange action until the agent connects. Is that right?

## Decisions I made

- **Branch base:** prompt 13 is merged on main, so `brand-v2` is cut from `main`.
- **Website repo left as it is** (see the top), instead of reverting another live session's pushed work.
- **CLAUDE.md force-added**, because `.gitignore` ignores it and you asked for it to be committed.
- **`--accent` → `--emph`:** the app already had a monochrome "accent" family (white buttons and focus). Because the brand tokens are unlayered, the brand `--accent` would have turned all of it orange. I renamed the app's family to `--emph` (35 files) so `--accent` means only the brand orange, used on purpose.
- **Status colours:** success and checks are orange, warnings are bone, info is muted text, and errors are the one extra colour, `--danger: #FF6369`. It is lighter than the first pick (`#E5484D`) so error text passes 4.5:1 on every surface; text on it is dark.
- **Tailwind:** the shadcn colours and Tailwind's built-in red, amber, green, blue, grey, white and black palettes resolve to brand tokens. Old utility classes all over the app therefore land on brand colours without touching each file. New `brand.*` colours, `font-display` and the radius names were added.
- **Content colours kept:** text styles, captions, looks, background generators, swatches, keyframe graph colours and other colours people put in videos are unchanged, because "Exported videos carry no brand colour". The one exception: the keyframe "opacity" colour was amber and is now `wheat`.
- **Canvas code** reads tokens through `cssVar()` (`src/brand/css-var.ts`), with CSS colour keywords as fallbacks, so no hex is needed there.
- **Source monitor:** its waveform used to read `--accent` and would have turned orange. It is now muted text, and its playhead line is orange.
- **Export is secondary in the editor** (`surface-2`), so "Check against plan" is the one main action, as the prompt says.
- **A progress bar was added to Making the cut** so the focused mascot has a bar to sit on (that screen had only a step list). It shows the share of steps done. No behaviour changed.
- **No mascot on "Continue to the cut"**: it has no bar and lasts a moment.
- **Check-panel mascots appear in the editor** (the check panel opens there). The editor chrome itself has none.
- **"takes" in UI text:** "Recorded takes" → "Recorded clips", "Takes" → "Clips", "…takes appear here" → "…clips appear here". Where "takes" was a verb, it is reworded: "never takes the editor down" → "never brings the editor down"; "it takes about twice as long" → "it needs about twice as long"; "Remove takes it out" → "Remove cuts it out". Code names (such as `read_takes`) are unchanged.
- **Chat labelled "Claude":** the editor chat header and the Script chat title ("Write with Claude"). The section's accessible name stays "Chat", and no mascot is used as an avatar.
- **The plan doc's "timecodes"** are the clip in-points and lengths on the Plan screen rows. They are now Geist Mono in orange.
- **Display headings:** Nunito 900 in bone for the first-run, Home, Making the cut and end-screen headlines (the brand moments), not for the editor.
- **App icon and manifest:** recoloured to the brand (orange mark on `bg`), and the PNG icons were regenerated from the SVG. The shape is unchanged; see open question 2.
- **Fonts vendored from the npm packages** (`@fontsource/nunito`, `geist`) into `public/fonts/brand/`, because `pnpm add` failed against the registry. Nothing new is fetched at build time.
- **brand-shots.spec.ts stays in the repo:** it is skipped unless `BRAND_SHOTS` is set, and it writes the orange count next to the shots.
