# Prompt 13 cleanup: upstream onboarding removed

Cobble has its own first run (components/first-run), Home (components/home) and sample tour (services/sample-tour.ts, TourMark). The upstream OpenReel onboarding sheets had no way in any more except two Help items, so they go. None of Cobble's own screens were touched beyond the copy below.

The welcome band (the "Choose how to start" group with the Pro, AI and Learn paths) was already gone before this change, and the old `#/welcome`, `#/templates` and `#/recent` routes already redirect to `#/home` (hooks/use-router.ts, LEGACY_HOME_ROUTES). Nothing new routed to a removed screen, so no new redirects were needed.

## Removed

- `components/onboarding/learn/` (all of it): Learn sheet, Lesson Hub, lessons, Lesson Bar, practice footage picker, lesson session and progress, with their tests.
- `services/onboarding/practice-project.ts` and its test: used only by the Learn path.
- `components/onboarding/ai/` AI persona sheet path: AiSheet, ConnectModel, DropClips, Describe, clips, start-project, handoff, Sheet, index, with their tests.
- `components/onboarding/ai/CoachMarks.tsx`, `coach-store.ts` and their test: only the AI sheet's hand-off armed them, so they could never show. Removed from ChatPanel.
- `components/onboarding/ai/draft-store.ts`: only the AI sheet wrote it. ChatPanel no longer reads it.
- `components/onboarding/pro/` Pro persona path: ProRow, CustomSequenceDialog, Sheet, index, with their tests. ProRow lived in the old welcome band, and CustomSequenceDialog could only be opened from ProRow.
- `components/onboarding/agent/` agent sheet: Sheet, AgentConnectCard, index, with their tests.
- `components/onboarding/shell/OnboardingHost.tsx` and `components/onboarding/types.ts`: the sheet router and its contract, mounted by DesktopApp.
- `components/onboarding/shell/useOnboardingGate.ts`: `computeOnboardingGate` and `useOnboardingGate` (they decided whether the band showed). `isDesktopRuntime` is kept, see below.
- Onboarding store: `openSheet`, `showSheet`, `closeSheet`, `bandOpen`, `reopenBand` and the `OnboardingSheet` type.
- DesktopApp: the lazy OnboardingHost mount and idle warm-up, and the `openLessons` menu action.
- Editor menu (EditorMenuBar, Help): "Learn OpenReel…", "Connect an AI Agent…" and "Reset onboarding". "Set up Cobble…" sits right there and does the same job. Reset only reset a store that nothing on screen shows any more.
- Native Help menu (apps/desktop app-menu.ts): "Learn OpenReel…" (`openLessons`), also removed from WINDOW_LEVEL_MENU_ACTIONS.
- e2e hook: `learn` (lesson stores, startLessons, openSheet) and `onboardingAi.mount`.
- Desktop Electron specs that only covered the removed band and sheets: onboarding-agent-flip, onboarding-ai-path, onboarding-automation, onboarding-first-run, onboarding-learn-path, onboarding-pro-path and onboarding-skip-persist (`*.electron.test.ts`, all env-gated), the `test:onboarding-e2e` script, and `bandLocator` in onboarding-e2e-helpers.ts.

## Kept and why

- Native Help menu "Connect an AI Agent…" (`connectAgent`): it now opens Cobble's setup screen (dispatches `SHOW_SETUP` and goes to `#/home`), the same as "Welcome & Setup…". That screen is where an agent gets connected now. A DesktopApp test covers it.
- `stores/onboarding-store.ts` (status, skippedBy, persona, lessons, mirror): `get_app_state` and `dismiss_onboarding` (MCP, services/agent/app-state.ts) report it, the main process keeps a mirror (userData/onboarding.json), and App, open-files and DesktopApp retire it with `skip`. Persisted fields stay so stored records still parse.
- `components/onboarding/shell/agent-flip.ts`: an MCP client that creates or opens a project while Home is up still flips the route to the editor. Its band and sheet parts were removed.
- `components/onboarding/shell/project-intent.ts`: `withAgentToolCall` and `withUserProjectCreation` are used by mcp-listener, agent-bridge/session, open-files and DesktopApp.
- `components/onboarding/shell/onboarding-sync.ts`: keeps the main-process mirror in step.
- `components/onboarding/shell/desktop-runtime.ts`: `isDesktopRuntime`, used by App.tsx. It was moved out of useOnboardingGate.ts.
- `components/editor/chat/starter-prompts.ts` (moved from onboarding/ai): ChatPanel's starter chips. The test that checks the chips against the tool catalog moved with it.
- `components/editor/preset-caption.ts` (moved from onboarding/pro): KeyboardShortcutsOverlay uses it.
- `components/editor/settings/ConnectSnippets.tsx` and `mcp-connect.ts` (moved from onboarding/agent): the MCP settings panel uses them. Their test moved with them.
- `services/workspace-apply.ts`: EditorInterface still calls `applyPendingWorkspace`, which applies a workspace an existing user picked in the old Pro row.
- `TemplateThumb`: used by TemplatesTab and TemplatesBrowserPanel. It was never part of onboarding.
- Removed strings stay in the locale files.
- `routeFromHash` still names the home route "welcome" in `get_app_state`. That is part of the MCP tool's output, which agents may read, so it was left as it is.

## Copy changes ("project" to "video", Cobble screens)

All new keys are in en, fr, cs, tr, vi and zh-CN. The agent-facing tool messages (agent-bridge) and the service error keys that cut-words.ts maps were left alone. Only the words shown on screen changed.

- Home, aria label of "Back to editor": "Close projects" → "Close videos" (e2e cobble-home and cobble-setup updated).
- Plan screen: "This project has no plan yet" → "This video has no plan yet".
- Plan tab and Plan check panel: "This project has no plan yet." → "This video has no plan yet."
- Making the cut: "This project has no plan yet. Make one first." → "This video has no plan yet. Make one first."
- Clip picker: "This project has no clips yet. Add footage in the editor." → "This video has no clips yet. …"
- Video plan route: "That project is not saved in this browser." → "That video is not saved in this browser."; "Opening project…" → "Opening video…".
- Cut messages (cut-words.ts): "That clip is no longer in the video. Pick another clip.", "Open a video first, then try again.", "This video has no plan yet. Make one on the Plan screen first.", "This video has no plan. Make one on the Plan screen first."
