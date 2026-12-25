# Cobble design language

How Cobble looks, moves and speaks, on every surface, in light and dark. This folder is the single source of truth. It replaces `docs/brand/brand.md`.

**Status:** v2, 25 Dec 2026. Brand v2 approved by Sid 21 Dec; the mascot, the name and the fewer words rules decided by Peter 25 Dec.

## Read this first: the seven principles

1. **Footage is the hero.** Nothing competes with the person's video. Test: cover the UI; is their video still the most important thing on screen?
2. **Show the change, not the thing.** Texture, colour accents and motion mark something changing state: arriving, matching, done, lost. Never decoration.
3. **One loud thing per view.** One solid-orange element, one moving thing, one texture moment.
4. **Calm tool, loud stage.** The editor is quiet and dense. The website, launch and empty/done moments are expressive. Know which one you're designing.
5. **Made of dots and characters.** Our material is the dither dot and the ASCII character. Not gradients, glass, shadows or 3D.
6. **Time runs left to right.** Like a playhead. Progress, transitions and the plan-to-cut flow travel horizontally. Glows rise from below.
7. **Honest by default.** Real product, real footage, real numbers. Never a fake screen or a made-up fact.

## Cobble is someone

Three things that shape every screen since v2:

- **The mascot is Cobble's face**, wherever Cobble speaks, works, waits or finishes, Tool screens included. One per view, never over footage (`core/08-mascot.md`).
- **A back and forth, not a page.** Cobble says one short thing; the person taps or types; it answers. Everything else is one tap away (`core/09-voice.md`, V12 to V16).
- **It's called Cobble.** "Claude" appears only where the person's account matters (V8).

## Volume: the idea that decides most questions

| Mode | Where | Feel |
|---|---|---|
| **Tool** | iPhone editor, Desktop editor, timeline, settings, forms | Quiet. Footage first. The mascot, small, where Cobble is. No texture. Functional motion only |
| **Moment** | Empty, loading, done, needs-you, limits, errors inside the apps | Stage at low volume. The mascot and one small texture moment |
| **Stage** | Website, App Store, link previews, social, launch film | Expressive. Big type, ASCII and dither, choreographed motion |

When unsure, ask: *which mode is this?* Most rules follow from the answer.

## Light and dark

Both modes are first class. Every rule, token and asset in this folder works in both. Design in one mode, check in the other, before anything ships. The footage area stays dark in both (rule C9).

## How rules are written

Every rule has an **ID** (C3, M7…) and a **strength**:
- **Always / Never:** no exceptions without a logged decision.
- **Prefer / Avoid:** the default; break it only with a reason you could say out loud.

Cite IDs in reviews ("this breaks X2").

## The files

| File | What it covers |
|---|---|
| `core/01-principles.md` | The seven principles in depth, and the three modes |
| `core/02-colour.md` | What each colour means, both modes, states, accents |
| `core/03-type.md` | Font roles, sizes, numbers |
| `core/04-layout.md` | Space, grid, structure, anatomy of screens, cards and sections |
| `core/05-texture.md` | ASCII and dither: grammar, rendering, where never |
| `core/06-motion.md` | Timing, easing, choreography, haptics, reduced motion |
| `core/07-rendering.md` | How the product is shown: screenshots, footage, depth, icons |
| `core/08-mascot.md` | Cobble the cobblestone: moods, placement, motion, light mode |
| `core/09-voice.md` | Words: tone, patterns for every state, banned words |
| `core/10-components.md` | Buttons, inputs, chips, progress, timeline, chat, toasts |
| `core/11-quality.md` | Accessibility and the review tests |
| `surfaces/ios.md` | iPhone app specifics |
| `surfaces/desktop.md` | Cobble Desktop (browser app) specifics |
| `surfaces/website.md` | Website, App Store, link previews, social |
| `tokens/` | `tokens.json` (source), `tokens.css`, `Brand.swift` |
| `assets/mascot/` | Mascot SVGs: 6 moods, small/large, dark/light |
| `review/checklist.md` | The pre-ship checklist |
| `review/review-prompt.md` | Paste into an agent to review screenshots against this folder |

## For coding agents

Read this README, all of `core/`, and the `surfaces/` file for the repo you're in. Use tokens only, never raw hex values. When a rule and the existing code disagree, the rule wins. When two rules seem to conflict, the higher principle (1 beats 7) wins; note the conflict in your report.

## Changing the language

Change it here, then copy the whole folder to every repo. Never edit one repo's copy alone. Log changes in `CHANGELOG.md`.
