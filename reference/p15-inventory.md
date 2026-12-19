# Prompt 15 inventory: hard-coded colours, fonts, radii and shadows (before the restyle)

Made by a script over `apps/web/src`, `packages/ui/src`, `apps/web/tailwind.config.js` and `apps/web/index.html`. Tests, specs and fixtures are left out.
A colour literal is any `#hex`, `rgb()`/`rgba()` or `hsl()`/`hsla()`.

- **UI chrome** is the app's own interface. It is routed through the brand tokens.
- **Content colours** are values a person picks or that are drawn into the video or its effects: text and shape defaults, effect and LUT parameters, presets, stickers, scopes, curve editors, mask and motion-path overlays, and the agent's picture tools.
  They stay as they are, because brand.md says exported videos carry no brand colour and changing them would change the output.
- The editor's "workspace theme" (`reference-workspace.css`) and the shadcn HSL variables in `index.css` already work through CSS variables, but their values are hard-coded.
- The editor uses `JetBrains Mono` (self-hosted) for timecodes and `Inter` (system fallback) for UI.

Totals: 1182 colour literals in 132 files (654 UI chrome, 528 content); 173 font, 346 radius and 74 shadow declarations.


## UI chrome

| File | Colours | Fonts | Radii | Shadows | Distinct colour values |
|---|---|---|---|---|---|
| `apps/web/src/components/editor/reference-workspace.css` | 175 | 85 | 149 | 30 | `#000`, `#0000`, `#0000008c`, `#04130c`, `#062a1d`, `#0f0f10`, `#0f1012`, `#111`, `#111111`, `#18181a`, `#1a1f1d`, `#1c1c1f` … (+79) |
| `apps/web/src/index.css` | 72 | 3 | 3 | 0 | `#0f0f10`, `#111111`, `#18181a`, `#1c1c1f`, `#222225`, `#2a2a2d`, `#2c2c31`, `#34343a`, `#3d6fa8`, `#3f8a5c`, `#6e5aa6`, `#8a8a90` … (+12) |
| `apps/web/src/components/editor/mobile/mobile-captions.css` | 45 | 6 | 16 | 5 | `#000`, `#062a1d`, `#111`, `#1e3a30`, `#2a2c31`, `#2bd49a`, `#3a2e26`, `#3a3d44`, `#4a4d55`, `#55585f`, `#6f737c`, `#a1a4ac` … (+9) |
| `apps/web/src/components/editor/mobile/mobile-tools.css` | 35 | 6 | 15 | 3 | `#0000`, `#121316`, `#16171b`, `#1c1d21`, `#1e2024`, `#1e3a30`, `#1f2024`, `#2a2c31`, `#2bd49a`, `#2d2545`, `#4a4d55`, `#5a5d65` … (+8) |
| `apps/web/src/components/editor/mobile/mobile-ai.css` | 30 | 0 | 12 | 2 | `#062a1d`, `#1a1730`, `#2a2c31`, `#2bd49a`, `#3a3160`, `#4a4d55`, `#6f737c`, `#757575`, `#8c6eff`, `#a1a4ac`, `#c4c6cc`, `#e8e9ec` … (+3) |
| `apps/web/src/components/editor/mobile/mobile-timeline.css` | 28 | 2 | 11 | 3 | `#0000`, `#0009`, `#000b`, `#0b0c0e`, `#0b0c0e99`, `#1a1b1f`, `#26282d`, `#2a2c31`, `#5a3fa0`, `#6f737c`, `#7a5cc4`, `#a1a4ac` … (+3) |
| `apps/web/src/components/editor/shell/shell.css` | 25 | 9 | 31 | 3 | `#000`, `#0000`, `#0008`, `#0f0f10`, `#111`, `#3fbf6a`, `#4a4a50`, `#66666b`, `#6a6a70`, `#9a9a9f`, `#ddd`, `#e0524c` … (+2) |
| `apps/web/src/components/editor/Preview.tsx` | 21 | 0 | 4 | 0 | `#000000`, `#0f0f11`, `#18181b`, `#52525b`, `#71717a`, `#a1a1aa`, `#f4f4f5`, `#ffffff`, `rgba(0,0,0,0.5)`, `rgba(0,0,0,0.9)` |
| `apps/web/src/components/video-plan/check/check.css` | 20 | 0 | 9 | 2 | `#111`, `#eab308`, `#ef4444`, `#ff6b63`, `rgb(000/0.35)` |
| `apps/web/src/components/editor/mobile/mobile-export.css` | 19 | 0 | 10 | 2 | `#062a1d`, `#1e3a30`, `#2a2c31`, `#2bd49a`, `#4a4d55`, `#55585f`, `#a1a4ac`, `#c4c6cc`, `#c4f5e2`, `#e8e9ec`, `#f27b7f` |
| `apps/web/tailwind.config.js` | 19 | 3 | 1 | 1 | `#3b82f6`, `#eab308`, `#ef4444`, `hsl(var(--background)`, `hsl(var(--card)`, `hsl(var(--card-foreground)`, `hsl(var(--destructive)`, `hsl(var(--destructive-foreground)`, `hsl(var(--foreground)`, `hsl(var(--input)`, `hsl(var(--muted)`, `hsl(var(--muted-foreground)` … (+7) |
| `apps/web/src/components/editor/mobile/mobile-editor.css` | 17 | 5 | 8 | 1 | `#000`, `#0000`, `#062a1d`, `#0b0c0e`, `#2bd49a`, `#2d2545`, `#6f737c`, `#a1a4ac`, `#c4c6cc`, `#dcd0ff`, `#e8e9ec`, `hsl(var(--destructive)` … (+1) |
| `apps/web/src/components/editor/settings/GeneralPanel.tsx` | 10 | 0 | 0 | 0 | `#000000`, `#0ea5e9`, `#16a34a`, `#1e1e1e`, `#2563eb`, `#9333ea`, `#db2777`, `#dc2626`, `#f59e0b`, `#ffffff` |
| `apps/web/src/components/video-plan/new-video/new-video.css` | 9 | 0 | 8 | 0 | `#000`, `#111`, `#ff8a84`, `#fff`, `rgba(0,0,0,0.78)`, `rgba(255,255,255,0.22)` |
| `apps/web/src/components/editor/SourceMonitor.tsx` | 9 | 0 | 0 | 0 | `#26282d`, `#4f8cff`, `#fff`, `rgba(0,0,0,0.55)`, `rgba(255,255,255,0.08)` |
| `apps/web/src/components/first-run/journey.css` | 8 | 0 | 16 | 2 | `#000`, `#111`, `#3fbf6a`, `#4a4a4f`, `#fff`, `rgb(000/0.35)`, `rgba(0,0,0,.35)`, `rgba(255,255,255,.16)` |
| `apps/web/src/components/editor/WorkspaceSettingsPanel.tsx` | 8 | 0 | 0 | 0 | `#000000`, `#00ff00`, `#ffffff` |
| `apps/web/src/components/editor/timeline/ClipComponent.tsx` | 8 | 0 | 2 | 0 | `#0a0a0ccc`, `#15171b`, `rgba(0,0,0,0.2)`, `rgba(251,191,36,0.28)`, `rgba(251,191,36,0.55)`, `rgba(255,255,255,0.08)` |
| `packages/ui/src/components/color-picker.tsx` | 8 | 0 | 0 | 0 | `#000000`, `rgba(${red},${green},${blue},${formatalpha(alpha)`, `rgba(148,163,184,0.35)` |
| `apps/web/src/components/editor/AssetsPanel.tsx` | 7 | 0 | 0 | 0 | `#111827`, `rgba(0,0,0,0.65)`, `rgba(0,0,0,0.7)`, `rgba(0,0,0,0.8)`, `rgba(17,24,39,0.88)`, `rgba(234,179,8,0.3)`, `rgba(239,68,68,0.3)` |
| `apps/web/src/components/editor/editor-responsive.css` | 7 | 0 | 5 | 2 | `#062a1d`, `#2bd49a`, `#33363c`, `#4ade80`, `#c4c6cc`, `rgba(0,0,0,.5)` |
| `apps/web/src/components/editor/AgentAtWork.tsx` | 6 | 0 | 0 | 1 | `#111`, `#fff`, `rgb(000/.4)`, `rgb(000/.5)` |
| `apps/web/src/components/editor/chat/AIConnectionDialog.tsx` | 6 | 0 | 0 | 0 | `#2bd49a`, `#5b8def`, `#8c6eff`, `#d97757`, `#e8e9ec`, `#f0a43a` |
| `apps/web/src/components/home/home.css` | 5 | 0 | 4 | 0 | `#000`, `#3fbf6a`, `#e0524c` |
| `apps/web/src/components/editor/timeline/TrackAutomationLanes.tsx` | 5 | 0 | 0 | 0 | `#111`, `#4ade80`, `#60a5fa` |
| `apps/web/src/components/video-plan/script/script.css` | 4 | 0 | 14 | 1 | `#0b0b0c`, `#111`, `#e8c15a`, `rgba(0,0,0,0.45)` |
| `apps/web/src/components/editor/panels/WorkspaceRecipesPanel.tsx` | 4 | 0 | 0 | 0 | `#2bd49a`, `#67a3f6`, `#9e79ff`, `#efa838` |
| `apps/web/src/components/editor/timeline/RenderStatusBar.tsx` | 4 | 0 | 0 | 0 | `#3fb950`, `#58a6ff`, `#d9a520`, `#e5484d` |
| `apps/web/src/components/editor/CollaborationDialog.tsx` | 3 | 0 | 0 | 0 | `#30a46c`, `#888`, `#f76b15` |
| `apps/web/src/components/editor/timeline/MarkerIndicator.tsx` | 3 | 0 | 0 | 0 | `#fff` |
| `apps/web/src/components/editor/timeline/ClipMarkerFlags.tsx` | 3 | 0 | 0 | 0 | `rgba(0,0,0,0.55)`, `rgba(0,0,0,0.9)`, `rgba(255,255,255,0.85)` |
| `apps/web/src/components/editor/timeline/utils.ts` | 3 | 0 | 0 | 0 | `#308e71`, `#c5eddf` |
| `apps/web/src/cobble-ui.css` | 2 | 1 | 6 | 0 | `#ef4444` |
| `apps/web/src/components/audio-repair/SpectrogramCanvas.tsx` | 2 | 0 | 0 | 0 | `rgba(255,255,255,0.18)`, `rgba(255,255,255,0.75)` |
| `apps/web/src/components/welcome/template-thumbnail.ts` | 2 | 0 | 0 | 0 | `rgba(8,9,11,0.32)`, `rgba(8,9,11,0.55)` |
| `apps/web/src/components/editor/RecordingCountdown.tsx` | 2 | 0 | 0 | 0 | `rgba(239,68,68,0.4)`, `rgba(239,68,68,0.8)` |
| `apps/web/src/components/editor/panels/burnInPreviews.ts` | 2 | 0 | 0 | 2 | `rgba(0,0,0,0.45)` |
| `apps/web/src/components/editor/tour/SpotlightTour.tsx` | 2 | 0 | 0 | 1 | `rgba(34,197,94,0.2)`, `rgba(34,197,94,0.3)` |
| `apps/web/src/components/editor/cobble/CobbleOverlayInspector.tsx` | 2 | 0 | 0 | 0 | `#3a3a3a`, `#ffffff` |
| `apps/web/src/components/editor/preview/ProgramMonitorOverlays.tsx` | 2 | 0 | 0 | 0 | `rgb(${band.rgb.join(",")`, `rgba(0,0,0,0.9)` |
| `apps/web/src/components/editor/timeline/ClipGainLine.tsx` | 2 | 0 | 0 | 0 | `#111`, `rgba(0,0,0,.6)` |
| `apps/web/src/test/template-fixture.ts` | 1 | 0 | 0 | 0 | `#ee44aa` |
| `apps/web/src/stores/project/marker-slice.ts` | 1 | 0 | 0 | 0 | `#3b82f6` |
| `apps/web/src/bridges/media-bridge.ts` | 1 | 0 | 0 | 0 | `#000` |
| `apps/web/src/components/video-plan/cut/cut.css` | 1 | 0 | 2 | 0 | `#ff6b63` |
| `apps/web/src/components/editor/TranscriptPanel.tsx` | 1 | 0 | 0 | 0 | `#ffffff` |
| `apps/web/src/components/editor/ScriptViewDialog.tsx` | 1 | 0 | 0 | 0 | `#1e1e1e` |
| `apps/web/src/components/editor/playhead-backdrop.ts` | 1 | 0 | 0 | 0 | `#000` |
| `apps/web/src/components/editor/preview/WhiteBalanceEyedropperLayer.tsx` | 1 | 0 | 0 | 0 | `rgb(${hover.rgb.map((v)` |
| `apps/web/src/components/editor/timeline/SequenceTabs.tsx` | 1 | 0 | 0 | 0 | `#10b981` |
| `apps/web/index.html` | 1 | 0 | 0 | 0 | `#120c0e` |
| `apps/web/src/stores/project/subtitle-slice.ts` | 0 | 3 | 0 | 0 |  |
| `apps/web/src/components/editor/MulticamMonitor.tsx` | 0 | 0 | 0 | 1 |  |
| `apps/web/src/components/editor/InspectorPanel.tsx` | 0 | 0 | 1 | 0 |  |
| `apps/web/src/components/editor/tour/MoGraphTour.tsx` | 0 | 0 | 0 | 1 |  |
| `apps/web/src/components/editor/cobble/CobbleProjectInspector.tsx` | 0 | 1 | 0 | 0 |  |
| `apps/web/src/components/editor/preview/types.ts` | 0 | 0 | 1 | 0 |  |
| `apps/web/src/components/editor/preview/text-inplace-edit.ts` | 0 | 1 | 0 | 0 |  |
| `apps/web/src/components/editor/timeline/RemotePresence.tsx` | 0 | 0 | 0 | 1 |  |
| `apps/web/src/components/editor/timeline/CobbleLanes.tsx` | 0 | 0 | 0 | 1 |  |
| `apps/web/src/components/editor/timeline/Playhead.tsx` | 0 | 0 | 1 | 1 |  |

## Content colours (user-chosen, rendered or exported; left as they are)

| File | Colours | Fonts | Radii | Shadows | Distinct colour values |
|---|---|---|---|---|---|
| `apps/web/src/services/background-generator.ts` | 157 | 0 | 0 | 0 | `#000000`, `#0284c7`, `#06b6d4`, `#0c0a1d`, `#0c4a6e`, `#0ea5e9`, `#0f0c29`, `#0f0f11`, `#0f172a`, `#111827`, `#14b8a6`, `#15803d` … (+46) |
| `apps/web/src/components/editor/panels/proEffectPreviews.ts` | 25 | 0 | 5 | 2 | `#000`, `rgba(0,0,0,${lerp(0.12,0.04,p)`, `rgba(0,0,0,0.25)`, `rgba(0,0,0,0.45)`, `rgba(0,0,0,0.6)`, `rgba(0,120,255,0.45)`, `rgba(255,0,0,0.45)`, `rgba(255,0,0,0.6)`, `rgba(255,200,120,${lerp(0,0.4,p)`, `rgba(255,240,200,${lerp(0,0.95,p)`, `rgba(255,255,255,${lerp(0,0.6,p)`, `rgba(255,255,255,${lerp(0.12,0.04,p)` … (+7) |
| `apps/web/src/components/editor/KeyframeEditorPanel.tsx` | 17 | 0 | 1 | 0 | `#22d3ee`, `#2dd4bf`, `#333`, `#34d399`, `#4ade80`, `#60a5fa`, `#86efac`, `#888`, `#94a3b8`, `#a78bfa`, `#e879f9`, `#f472b6` … (+5) |
| `apps/web/src/components/editor/panels/EffectsTransitionsPanel.tsx` | 14 | 0 | 2 | 4 | `#11133f`, `#4de8ff`, `#c4b5fd`, `#ffca6b`, `rgba(0,0,0,.35)`, `rgba(0,0,0,0.6)`, `rgba(0,0,0,0.65)`, `rgba(0,220,255,.35)`, `rgba(0,220,255,.5)`, `rgba(255,0,80,.35)`, `rgba(255,40,90,.5)`, `rgba(34,197,94,.75)` |
| `apps/web/src/components/editor/preview/MaskPenOverlay.tsx` | 13 | 0 | 0 | 0 | `#4da3ff`, `#fff`, `rgba(0,0,0,0.65)`, `rgba(77,163,255,0.10)` |
| `apps/web/src/components/editor/inspector/SubtitleInspector.tsx` | 11 | 4 | 0 | 0 | `#000000`, `#00ff00`, `#4ecdc4`, `#a55eea`, `#ff6b6b`, `#ff9f43`, `#ffff00`, `rgba(${rgb.join(",")` |
| `apps/web/src/components/editor/inspector/ShapeSection.tsx` | 11 | 0 | 0 | 0 | `#000000`, `#14b8a6`, `#1d4ed8`, `#3b82f6` |
| `apps/web/src/components/audio-spectral/SpectralEditor.tsx` | 11 | 0 | 0 | 0 | `rgb(125211252)`, `rgb(134239172)`, `rgb(248113113)`, `rgba(125,211,252,0.32)`, `rgba(134,239,172,0.32)`, `rgba(248,113,113,0.32)`, `rgba(255,255,255,0.08)`, `rgba(255,255,255,0.16)`, `rgba(255,255,255,0.38)`, `rgba(255,255,255,0.4)`, `rgba(255,255,255,0.8)` |
| `apps/web/src/components/editor/inspector/ColorWheelsControl.tsx` | 10 | 0 | 0 | 0 | `hsl(0,70%,50%)`, `hsl(120,70%,50%)`, `hsl(180,70%,50%)`, `hsl(240,70%,50%)`, `hsl(300,70%,50%)`, `hsl(360,70%,50%)`, `hsl(60,70%,50%)`, `rgb(${128+color.r*127},${128+color.g*127},${
128+color.b*127
})`, `rgba(128,128,128,0)`, `rgba(128,128,128,1)` |
| `apps/web/src/components/editor/inspector/HueCurvesEditor.tsx` | 10 | 0 | 0 | 0 | `#000`, `#111`, `#f5b82e`, `#fff`, `rgb(${math.round(r*255)`, `rgba(0,0,0,0.35)`, `rgba(255,255,255,0.35)` |
| `apps/web/src/components/editor/preview/canvas-renderers.ts` | 10 | 1 | 0 | 0 | `#000`, `#000000`, `#1d4ed8`, `#3b82f6`, `#ffff00`, `#ffffff`, `rgba(0,0,0,0)` |
| `apps/web/src/agent-bridge/picture-tools.ts` | 10 | 5 | 0 | 0 | `#000000`, `#f4de43`, `#ffffff`, `rgba(0,0,0,0.6)` |
| `apps/web/src/components/editor/inspector/HslSecondarySection.tsx` | 9 | 0 | 0 | 0 | `#0000ff`, `#00ff00`, `#00ffff`, `#ff0000`, `#ff00ff`, `#ffff00`, `rgba(128,128,128,0)`, `rgba(128,128,128,0.9)` |
| `apps/web/src/components/editor/inspector/SpeedRampSection.tsx` | 9 | 0 | 0 | 0 | `#16a34a`, `#1a1a1a`, `#22c55e`, `#333`, `#444`, `#4ade80`, `#666`, `#fff` |
| `apps/web/src/components/editor/inspector/RichTextSection.tsx` | 9 | 2 | 0 | 0 | `#000000`, `#ef476f`, `#ffd166`, `#ffffff` |
| `apps/web/src/components/editor/preview/MotionPathHandles.tsx` | 9 | 0 | 0 | 0 | `#22d3ee`, `#67e8f9`, `#a855f7` |
| `apps/web/src/components/editor/scopes/ScopesPanel.tsx` | 9 | 0 | 0 | 0 | `rgba(255,190,120,0.85)`, `rgba(255,255,255,0.18)`, `rgba(255,255,255,0.2)`, `rgba(255,255,255,0.3)`, `rgba(255,255,255,0.55)`, `rgba(255,255,255,0.8)` |
| `apps/web/src/components/editor/inspector/HSLControls.tsx` | 8 | 0 | 0 | 0 | `#06b6d4`, `#22c55e`, `#3b82f6`, `#a855f7`, `#eab308`, `#ec4899`, `#ef4444`, `#f97316` |
| `apps/web/src/components/editor/inspector/TextSection.tsx` | 8 | 4 | 0 | 0 | `#000000`, `#ffffff`, `rgba(0,0,0,0.12)` |
| `apps/web/src/components/editor/inspector/BackgroundRemovalSection.tsx` | 8 | 0 | 0 | 0 | `#000000`, `#0000ff`, `#00ff00`, `#00ffff`, `#ff0000`, `#ff00ff`, `#ffff00`, `#ffffff` |
| `apps/web/src/components/editor/preview/ObjectMaskOverlay.tsx` | 8 | 0 | 0 | 0 | `#3ddc84`, `#4da3ff`, `#ff5d5d`, `#fff`, `rgba(0,0,0,0.65)`, `rgba(77,163,255,0.16)` |
| `apps/web/src/components/editor/preview/SpatialPathOverlay.tsx` | 8 | 0 | 0 | 0 | `#000`, `#22d3ee`, `#fff` |
| `apps/web/src/components/editor/timeline/KeyframeTrack.tsx` | 8 | 0 | 2 | 0 | `#22d3ee`, `#34d399`, `#4ade80`, `#64748b`, `#86efac`, `#94a3b8`, `#f472b6`, `#fbbf24` |
| `apps/web/src/services/marker-commands.ts` | 8 | 0 | 0 | 0 | `#22c55e`, `#22d3ee`, `#3b82f6`, `#a855f7`, `#d946ef`, `#ef4444`, `#facc15`, `#ffffff` |
| `apps/web/src/components/editor/WorkspaceGraphicsPanel.tsx` | 7 | 2 | 0 | 0 | `#111318`, `#34d399`, `#8a8f98`, `#ffffff` |
| `apps/web/src/components/editor/inspector/CurvesEditor.tsx` | 7 | 0 | 0 | 0 | `#22c55e`, `#3b82f6`, `#666`, `#ef4444`, `#ffffff`, `rgba(255,255,255,0.1)`, `rgba(255,255,255,0.2)` |
| `apps/web/src/components/editor/inspector/ColorGradingSection.tsx` | 6 | 0 | 0 | 0 | `#4aa8ff`, `#4ad17f`, `#cccccc`, `#d44ad1`, `#ff9a3c` |
| `apps/web/src/components/editor/timeline/GraphicClipComponent.tsx` | 6 | 0 | 0 | 0 | `#0ea5e9`, `#1b1b1d`, `rgba(255,255,255,0)`, `rgba(255,255,255,0.28)` |
| `apps/web/src/agent-bridge/picture-math.ts` | 6 | 0 | 0 | 0 | `#000000`, `#f4de43`, `#fff`, `rgba(${(n>>16)`, `rgba()` |
| `apps/web/src/services/lower-third-presets.ts` | 6 | 1 | 0 | 0 | `#062a1d`, `#111111`, `#2bd49a`, `#c4c6cc`, `#ffffff` |
| `apps/web/src/components/editor/WorkspaceTextPanel.tsx` | 5 | 6 | 0 | 0 | `#111111`, `#e6e7eb`, `#f2e6d0`, `#f5d547`, `#fff6e6` |
| `apps/web/src/components/editor/inspector/TransitionInspector.tsx` | 5 | 0 | 0 | 0 | `#3a3d44`, `#e8e9ec`, `#ffffff` |
| `apps/web/src/components/editor/inspector/reference-caption-style.ts` | 5 | 1 | 0 | 0 | `#000000`, `#111111`, `#f5d547`, `#ffffff`, `rgba(0,0,0,0.75)` |
| `apps/web/src/components/editor/inspector/VideoEffectsSection.tsx` | 5 | 0 | 0 | 0 | `#22d3ee`, `#fb7185`, `#ffffff` |
| `apps/web/src/components/editor/inspector/AdjustmentLayerSection.tsx` | 5 | 0 | 0 | 1 | `#22d3ee`, `#fb7185`, `rgba(0,0,0,.72)` |
| `apps/web/src/components/editor/inspector/builtin-stickers.ts` | 5 | 0 | 0 | 0 | `#111318`, `#34d399`, `#f43f5e`, `#f5d547`, `#ffffff` |
| `apps/web/src/services/style/style-profile.ts` | 5 | 0 | 0 | 0 | `#ffffff`, `rgb()`, `rgba()` |
| `apps/web/src/components/editor/inspector/PrimaryAudioProperties.tsx` | 4 | 0 | 0 | 0 | `#1c1d21`, `#26282d`, `#e8be62` |
| `apps/web/src/components/editor/preview/MotionPathOverlay.tsx` | 4 | 1 | 0 | 0 | `#22d3ee` |
| `apps/web/src/motion/creation-recovery.ts` | 3 | 0 | 0 | 0 | `#cbd5e1`, `#ffffff` |
| `apps/web/src/components/editor/TextPresetPreview.tsx` | 3 | 0 | 0 | 0 | `#111317`, `#20232a`, `rgba(8,9,11,0.38)` |
| `apps/web/src/components/editor/inspector/PrimaryTextProperties.tsx` | 3 | 1 | 0 | 0 | `#000000`, `#111214` |
| `apps/web/src/components/editor/graphics/GraphicTemplateThumb.tsx` | 3 | 0 | 0 | 0 | `#1d2536`, `#2b3a55`, `#4b5f7e` |
| `apps/web/src/components/editor/graphics/EssentialGraphicsPanel.tsx` | 3 | 1 | 0 | 0 | `#000000`, `#3b82f6`, `#ffffff` |
| `apps/web/src/agent-bridge/session.ts` | 3 | 6 | 0 | 0 | `#6b6b6b`, `#e3a33b`, `rgba(0,0,0,0.6)` |
| `apps/web/src/services/style/style-apply.ts` | 3 | 0 | 0 | 0 | `#000000`, `rgba(0,0,0,0.6)`, `rgba(0,0,0,0.7)` |
| `apps/web/src/services/agent/live-host.ts` | 3 | 0 | 0 | 0 | `#000000` |
| `apps/web/src/bridges/effects-bridge.ts` | 2 | 0 | 0 | 0 | `#000000`, `#ffffff` |
| `apps/web/src/components/editor/inspector/SavedStylesSection.tsx` | 2 | 1 | 0 | 0 | `#ffffff`, `rgba(0,0,0,0.7)` |
| `apps/web/src/components/editor/inspector/CaptionStyleCards.tsx` | 2 | 1 | 0 | 0 | `#34d399`, `#c2410c` |
| `apps/web/src/components/editor/inspector/SVGSection.tsx` | 2 | 0 | 0 | 0 | `#ffffff` |
| `apps/web/src/components/editor/panels/effect-previews/kind-renderers.ts` | 2 | 0 | 0 | 0 | `#0d0f14`, `rgba(0,0,0,${dim})` |
| `apps/web/src/components/editor/panels/effect-previews/effect-renderer.ts` | 2 | 0 | 0 | 0 | `#6c6c70`, `#9a9a9e` |
| `apps/web/src/services/review-commands.ts` | 2 | 0 | 0 | 0 | `#22c55e`, `#f59e0b` |
| `apps/web/src/motion/components/primitives.tsx` | 1 | 0 | 0 | 0 | `#000000` |
| `apps/web/src/components/editor/inspector/ShaderControls.tsx` | 1 | 0 | 0 | 0 | `#ffffff` |
| `apps/web/src/components/editor/inspector/MultiCameraPanel.tsx` | 1 | 0 | 0 | 0 | `#f59e0b` |
| `apps/web/src/components/editor/inspector/ParticleEffectsSection.tsx` | 1 | 0 | 0 | 0 | `#ffffff` |
| `apps/web/src/components/editor/inspector/VoiceOverPanel.tsx` | 1 | 0 | 0 | 0 | `#3b82f6` |
| `apps/web/src/components/editor/inspector/looks/LookCard.tsx` | 1 | 0 | 0 | 0 | `rgba(0,0,0,0.6)` |
| `apps/web/src/components/editor/panels/effect-previews/overlay-renderer.ts` | 1 | 0 | 0 | 0 | `#000` |
| `apps/web/src/services/scene-detection.ts` | 1 | 0 | 0 | 0 | `#3b82f6` |
| `apps/web/src/services/style/style-pixels.ts` | 1 | 0 | 0 | 0 | `rgb(${math.round(top.r/top.n)` |
| `apps/web/src/components/editor/inspector/useTextFontEdit.ts` | 0 | 1 | 0 | 0 |  |
| `apps/web/src/components/editor/inspector/font-options.ts` | 0 | 7 | 0 | 0 |  |
| `apps/web/src/components/editor/inspector/PiPSection.tsx` | 0 | 0 | 2 | 0 |  |
| `apps/web/src/components/editor/cobble/CobbleCaptionInspector.tsx` | 0 | 2 | 1 | 0 |  |
| `apps/web/src/components/editor/timeline/ShapeClipComponent.tsx` | 0 | 0 | 2 | 0 |  |
| `apps/web/src/components/editor/timeline/KeyframeMarker.tsx` | 0 | 0 | 0 | 1 |  |
| `apps/web/src/components/editor/timeline/TextClipComponent.tsx` | 0 | 0 | 2 | 0 |  |
| `apps/web/src/services/project-fonts.ts` | 0 | 1 | 0 | 0 |  |

---

## After the restyle (brand-v2)

Same script, run again at the end: **584 colour literals in 124 files (58 UI chrome, 526 content)**, down from 1182 (654 UI chrome). Every app variable, CSS file, shadcn colour and Tailwind palette now resolves to `docs/brand/tokens.css` or `apps/web/src/brand/app-tokens.css`. Canvas code reads the tokens with `cssVar()` (`apps/web/src/brand/css-var.ts`).

The 58 that remain are left on purpose:

| Where | What | Why it stays |
|---|---|---|
| `settings/GeneralPanel.tsx`, `WorkspaceSettingsPanel.tsx`, `TranscriptPanel.tsx`, `CobbleOverlayInspector.tsx`, `packages/ui/.../color-picker.tsx` | background and chroma swatches (black, white, green), colour-input defaults | They are colours a person picks for their video, so they are content. Exports carry no brand colour. |
| `stores/project/marker-slice.ts` | default marker blue `#3b82f6` | Saved into the project data; changing it changes saved projects. |
| `bridges/media-bridge.ts`, `playhead-backdrop.ts` | `#000` | The black behind footage in frames that are rendered or exported. |
| `Preview.tsx`, `ClipMarkerFlags.tsx`, `ProgramMonitorOverlays.tsx`, `ClipGainLine.tsx`, `burnInPreviews.ts`, `AgentAtWork.tsx`, `AssetsPanel.tsx` (text style presets), `SpectrogramCanvas.tsx`, `template-thumbnail.ts` | translucent black or white (`rgba(0,0,0,.5)` and similar) | Shadows and outlines drawn over footage, so they show on any picture. The text style presets in AssetsPanel are content. |
| `WhiteBalanceEyedropperLayer.tsx`, `ProgramMonitorOverlays.tsx` | `rgb(${…})` | They show a colour read from the picture. |
| `src/brand/app-tokens.css` | `--danger: #FF6369` | The one colour brand.md has no token for (errors and destructive actions). |
| `index.html` | `<meta name="theme-color" content="#121110">` | A meta tag can't read a CSS variable; it is the brand `bg`. |
| `src/test/template-fixture.ts` | `#ee44aa` | Test data. |

The remaining 526 content colours (effects, looks, text and caption styles, background generators, keyframe and audio meters, the comment-marker amber saved into projects) are unchanged: they are what people put in their videos or saved project data.
