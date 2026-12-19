# Cobble brand v2

The single source of truth for how Cobble looks. Every coding agent working on the iPhone app, the browser app (Cobble Desktop) or the website reads this first.

- **Status:** proposed by Peter, 20 Dec 2026. Sid to approve before any of this ships. Write the approval date here: `APPROVED: ____`
- **Visual reference:** the "Cobble brand refresh" canvas (pages: Mood board, Mascot, Directions).
- **What stays the same:** the name, the split-stone logo shape, the mascot.
- **What changes:** the maroon/bone/amber palette is replaced by near-black + off-white + one orange. ASCII and dither become the brand texture.

---

## 1. The idea

**The plan becomes the edit.** Words turning into video. Every brand moment either shows that, or stays quiet.

**We want to be seen as:** words becoming video · taste and craft · friendly and a little playful · fast and light · founder-made and honest · a creative tool for people who don't code.

**We don't want to be seen as:** hacker/terminal/Matrix · AI slop (gradient washes, sparkles, "AI magic") · a Claude Code wrapper · CapCut-style template spam · cold enterprise · a kids' app · beige "fake editorial".

---

## 2. Colour

| Token | Hex | Use |
|---|---|---|
| `bg` | `#121110` | App and page background. Near-black, slightly warm. Never pure black, except behind footage |
| `surface-1` | `#1A1817` | Cards, panels, inputs |
| `surface-2` | `#232120` | Raised cards, clip blocks, hover |
| `line` | `#2E2B29` | Borders, only where a surface step can't do the job |
| `text` | `#F3EFEA` | Main text (about 16:1 on `bg`) |
| `text-muted` | `#A39E98` | Secondary text, labels (about 7:1 on `bg`) |
| `accent` | `#F65A24` | The one orange: main button, playhead, selection, progress, checks |
| `on-accent` | `#121110` | Text and icons on `accent` (dark, never white) |
| `bone` | `#EAE0CC` | Mascot body and display headlines on brand moments |
| `ink` | `#2A1206` | Mascot face and crack |
| `footage-bg` | `#000000` | Only directly behind video |

**Rules**
- **Orange budget:** about 5–10% of any app screen. Only the main button gets a solid orange fill. Everything else orange is small: the playhead, a check, a 2px selection ring, a progress fill.
- **Surfaces before lines.** Separate things with `surface-1` and `surface-2` first; add `line` only where that fails.
- **No old palette.** Remove maroon `#4C1620` and amber everywhere. Bone `#EAE0CC` survives only as `bone` (mascot, brand headlines).
- **Exported videos carry no brand colour.** No exceptions.
- **Contrast targets:** main text 12–16:1, secondary at least 7:1, small labels at least 4.5:1. Never use white on orange.
- **Dark only for now.** Light mode is a later decision.

### CSS

```css
:root {
  --bg: #121110; --surface-1: #1A1817; --surface-2: #232120; --line: #2E2B29;
  --text: #F3EFEA; --text-muted: #A39E98;
  --accent: #F65A24; --on-accent: #121110;
  --bone: #EAE0CC; --ink: #2A1206; --footage-bg: #000000;
}
```
(Also in `tokens.css` next to this file.)

### Swift

```swift
enum Brand {
  static let bg = Color(hex: 0x121110);       static let surface1 = Color(hex: 0x1A1817)
  static let surface2 = Color(hex: 0x232120); static let line = Color(hex: 0x2E2B29)
  static let text = Color(hex: 0xF3EFEA);     static let textMuted = Color(hex: 0xA39E98)
  static let accent = Color(hex: 0xF65A24);   static let onAccent = Color(hex: 0x121110)
  static let bone = Color(hex: 0xEAE0CC);     static let ink = Color(hex: 0x2A1206)
  static let footageBG = Color.black
}
```

---

## 3. Type

| Role | Font | Weights | Where |
|---|---|---|---|
| Display | **Nunito** (rounded) | 900 | Headlines, the wordmark in UI, big numbers |
| UI | **Geist** | 400, 500, 600 | Everything else |
| Mono | **Geist Mono** | 400, 500 | Timecodes, data, ASCII. Never headlines or body text |

- The display font is **one token** (`font-display`). If Sid prefers Bricolage Grotesque 800, change it in one place.
- All three fonts are free (SIL Open Font License). Self-host or bundle them; don't load from a third-party CDN in the apps.
- Display tracking: −0.03em. Display line height: 0.95–1.05.
- Two weights per screen at most for text (one heavy display weight, one regular UI weight), plus 600 for buttons.

---

## 4. Shape and spacing

- Corner radius: 10 for small controls, 12–14 for buttons, 16–20 for cards, 24–28 for big feature cards.
- Spacing on a 4px grid (4, 8, 12, 16, 20, 24, 32, 48, 64…).
- Touch targets at least 44×44.
- Icons: thin outline, 1.8px stroke, round caps. No emoji anywhere.

---

## 5. Texture: ASCII and dither

**ASCII plus one extra, at most.** ASCII is the signature. Dither or grain can join it, but not both. Never stack effects.

**ASCII**
- Character ramp, light to dense: ` .:-=+*#%@`. Prefer the soft half (` .:-=+*`); the heavy characters only at the brightest point.
- Colours: `accent` or `text`/`bone` characters on `bg`. Never green, never terminal styling (no `$` prompts, no blinking cursor, no falling code).
- It must **become something**: turn into a word, a frame or a clip, or be caught mid-change. ASCII wallpaper with no meaning is out.
- One ASCII moment per screen, page section or asset.
- Font: `Geist Mono`, 9–13px, line height 1.1–1.25, `aria-hidden` (it is decoration for screen readers).

**Dither**
- An orange dot grid that fades out: dots of radius 1.6px on a 9px grid (fine version: 1.1px on 6px), `accent` colour.
- Always a glow **rising from below**, faded with a radial mask (centre bottom, strong at about 25%, gone by about 70%).
- Web: CSS `radial-gradient` dot pattern plus a `mask-image`. iOS: SwiftUI `Canvas` drawing dots with alpha falling off by distance. Draw it in code, don't ship it as a blurry image.
- Never inside the editor. Never behind body text (keep text on a plain surface).

**Where texture is allowed:** hero sections, the home "Plan a video" card, the done/cut-ready screen, empty states, the footer, launch and social assets. **Never** in the editor or on timelines, settings or forms.

---

## 6. The mascot

Cobble, "a chill little cobblestone who does the boring part of your edit." Files are in `mascot/` (vector redraws of the original; swap in the original vector if you have it).

| Mood | App state | Example copy |
|---|---|---|
| `happy` | Welcome, empty states, first run | "No videos yet" |
| `focused` | Working: listening, matching, cutting | "Making your cut" |
| `wow` | Done, everything matched | "Your cut is ready" |
| `interested` | Needs you: missing clip, unclear plan | "The loop has no clip yet" |
| `sleepy` | Idle, free limit reached, offline | "That's your 3 free AI videos" |
| `neutral` | Brand use (sheet, about, profile pictures) | — |

**Two sizes, two files**
- `mascot/small/*.svg`: up to 96px. Flat body, thicker face lines.
- `mascot/large/*.svg`: 120px and up. Thinner face lines plus dither shading on the lower body. Stands on a small dither shadow when floating.

**Rules**
1. **It reacts, never decorates.** It appears when something happens.
2. **It sits on something real.** On the progress bar at the fill point, on the top edge of an empty-list card, on the corner of the finished-cut preview, on the full usage meter. Not floating in the middle of nowhere.
3. **One per screen**, and **never in the editor** while someone is editing.
4. **It is Cobble, the app, never the face of the chat.** In Cobble Desktop the chat is the user's own Claude; the mascot never becomes its avatar.
5. Bone body, ink face. Orange only in the `wow` bursts.
6. The ASCII mascot is for the launch film and brand moments only.
7. The `>` crack can be used alone as a small brand glyph.

---

## 7. Motion

- Things **snap together, they don't float in**: 200–300ms, one easing (`cubic-bezier(0.2, 0.8, 0.2, 1)`), no slow fades, no bouncy springs.
- The mascot can do one small move per state (a settle when it lands on the bar, a little hop on `wow`). No idle looping animations.
- Respect reduced motion: everything appears in its final position with no movement.

---

## 8. Copy rules

- Never use the word "takes". Say clips, videos or footage.
- Specific and picturable beats clever: a stranger should be able to picture what Cobble does.
- No "AI-powered", "supercharge" or "magic".
- No email address on the website (feedback form only).

---

## 9. Never

Pure black page backgrounds (except behind footage) · white text on orange · eyebrow text above headings · thin hairline dividers as decoration · glass blur cards · purple · sparkle "AI" icons · emoji · 3D blobs · gradient washes (the dither glow is the only glow) · brand colour inside exported videos · Claude's terracotta orange.

---

## 10. Checks before anything ships

1. **Contrast:** run the token pairs through a WCAG ratio check (targets in section 2).
2. **Squint test:** blur the screenshot. One thing should still stand out.
3. **Orange count:** count solid-orange elements per screen. One.
4. **Logo-swap test:** cover the logo. Could any AI startup have made it? Then add something only Cobble has.
5. **Sunlight test** (iPhone): readable outdoors at full brightness.
6. **Small-size test:** a screenshot at 20% size still reads as Cobble.

---

## 11. Switch-over checklist (all on one day)

- [ ] iPhone app build with brand v2, submitted for review
- [ ] App Store icon (needs new art: the split stone on `bg`; not part of the coding prompts)
- [ ] App Store screenshots
- [ ] Website (cobble.video), including the link preview image and favicon
- [ ] Cobble Desktop (browser app) for the early-access founders
- [ ] Profile pictures and banners: X, Instagram, Product Hunt
