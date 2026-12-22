# 11 · Quality bar

## Accessibility

- **Q1 Always** contrast in both modes: main text 12:1 or more (target 16:1), secondary text 7:1 (dark) and 5.5:1 (light) or more, small labels 4.5:1 or more, UI parts and icons 3:1 or more.
- **Q2 Always** touch targets 44×44 or more.
- **Q3 Always** reduced motion supported everywhere (M11).
- **Q4 Always** colour is never the only signal: errors have icons and words, selection has a ring, not just a tint.
- **Q5 Always** VoiceOver / screen-reader labels on icon-only buttons; ASCII and dither hidden from them (X16).
- **Q6 Always** keyboard focus visible on web and Desktop (2px `accent` ring).

## The review tests

Run on every screen before it ships, in **both modes**:

1. **Squint:** blur the screenshot. Exactly one thing should stand out, and it should be the right one.
2. **Orange count:** count solid-orange fills. One.
3. **Mode test:** which mode is this (Tool, Moment, Stage)? Does everything on it belong to that mode?
4. **Logo swap:** cover the logo. Could any AI startup have made it? Then add what only Cobble has: the mascot, a real cut, words becoming video.
5. **Honesty:** is every screen, number and quote real?
6. **Sunlight** (iPhone): readable outdoors at full brightness.
7. **Small size:** a screenshot at 20% still reads as Cobble.
8. **Other mode:** switch light/dark. Does it still pass 1–7?
