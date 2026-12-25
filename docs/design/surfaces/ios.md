# Surface: iPhone app

Everything in `core/` applies. This file covers only what's different on iPhone.

## Platform

- **IOS1** Follow Apple's Human Interface Guidelines for navigation, sheets, gestures and system controls. Where we differ, it's listed here.
- **IOS2 Always** follow the system appearance (light/dark) by default, with an in-app override in Settings.
- **IOS3** SF Symbols are allowed in Tool UI (toolbars, menus) at regular weight, `text` or `text-muted`. Our own outline icons for brand moments. Never mix both in one toolbar.
- **IOS4** Use native components (sheets, menus, switches, share sheet) tinted with `accent`. Don't rebuild them.
- **IOS5** Dynamic Type: UI and body follow it fully. Display headlines grow at most 1.3×. Test at the largest accessibility size.

## Editor (Tool)

- **IOS6** Footage area: `footage-bg` in both modes, as large as the layout allows (P1).
- **IOS7** Orange only on: the playhead, the selected clip ring, the main action (Export). Tool bar icons are `text`; the active tool is `accent-text`.
- **IOS8 Never** texture or display type in the editor. The mascot may appear small where Cobble works (K3), never over footage.

## Moments

- Empty home, making the cut, cut ready, needs you, free limit, offline: anatomy from `04-layout.md`, mascot from `08-mascot.md`, copy from `09-voice.md`.
- **IOS9** Texture in the iPhone app: the dotted progress fill, the dither floor on "cut ready", the clip-loading sequence, the offline dissolve. Nowhere else.
- **IOS10** Draw dither in SwiftUI `Canvas`, pixel-snapped (X13, X14).

## Haptics

- **IOS11** Light impact on: a clip landing, a plan line matching, the mascot landing, cut ready. System warning on errors. Nothing else (M15–M17).

## Widgets and notifications

- **IOS12** Widgets: Moment mode. One mood mascot, one line, an optional dither floor (never behind text). Follow the system's tinted and clear widget modes.
- **IOS13** Notifications: plain words with numbers ("Your cut is ready · matches the plan 4 of 4"). The `>` glyph may end the line.

## App icon

- **IOS14** The split-stone mark on `bg`. Provide dark, light and tinted icon variants. No texture in the icon.
