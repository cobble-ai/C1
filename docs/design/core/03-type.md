# 03 · Type

## Roles

| Role | Font | Weights | Job |
|---|---|---|---|
| Display | Nunito | 900 | Headlines on Stage and Moment screens, the wordmark, hero numbers |
| UI | Geist | 400, 500, 600 | Everything else: body, labels, buttons, menus |
| Mono | Geist Mono | 400, 500 | Timecodes, durations, data, file names, ASCII |

All three are SIL Open Font License. Bundle or self-host; never load from a third-party CDN inside the apps.

## Scale

| Token | Size / line height | Use |
|---|---|---|
| `display-xl` | 96–128 / 0.95 | Website hero, footer wordmark |
| `display-l` | 56–72 / 1.0 | Website section headlines |
| `display-m` | 32–40 / 1.05 | Moment headlines in apps ("Your cut is ready") |
| `display-s` | 24 / 1.1 | Card titles on Stage |
| `title` | 18–20 / 1.3, Geist 600 | Panel and screen titles in Tool |
| `body` | 15–17 / 1.5 | Copy |
| `label` | 13 / 1.4 | Secondary labels |
| `micro` | 11–12 / 1.3 | Timecodes, metadata only. iPhone and website; **never on Desktop** |

## Rules

- **T1 Never** display type below 24px or inside dense Tool UI (timeline, inspector, settings). The editor title is Geist, not Nunito.
- **T2 Always** display tracking −0.03em; UI tracking 0; mono tracking 0.
- **T3 Always** tabular (fixed-width) numbers for timecodes, durations, counters and prices, so digits don't jump as they change.
- **T4 Always** mono for any value a person could copy into an edit: times (`0:04`), durations (`4.64 s`), counts in a check (`4 of 4`).
- **T5 Never** mono for headlines or sentences.
- **T6 Always** sentence case everywhere. Lowercase only for the wordmark "cobble".
- **T7 Prefer** body lines of 45–75 characters. Website body text never wider than 640px.
- **T8 Prefer** hierarchy through size and weight, not colour. Use muted for secondary, never for a whole paragraph someone must read.
- **T9 Avoid** more than three type sizes on one Tool screen.
- **T13 Never** text under 13px on Desktop (Peter, 25 Dec 2026). If it doesn't fit at 13px, there are too many words.
- **T10 Never** all-caps labels or eyebrow text above headings.
- **T11 Always** the display font is one token. Swapping it changes it everywhere.
- **T12** iOS: respect Dynamic Type for UI and body. Display headlines may cap at 1.3× growth so layouts hold. See `surfaces/ios.md`.
