# Prompt 11 decisions

One line each, in the order they were made.

- Started 10:07 NZDT, 19 Dec 2026. Budget: stop starting new work at 18:07.
- Step 0: `packages/i18n` translate test used "Create {name} project", a key the prompt 10 home page removed; it now uses "Added to {name}". No product change.
- Naming: the object is `VideoPlan` (core `packages/core/src/video-plan/plan-*.ts`), stored as `Project.videoPlan` (`ProjectVideoPlan`), edited by `plan/*` actions; agent tools are `plan_*`, `script_*`, `read_past_videos`, `build_cut_*`, `apply_layout`. The agent panel's mode stays "Plan" with `propose_plan`; the screens say "Plan" and "Script".
- Plan state on the project, not a side store: plan, matches, decisions, auto-changes, clip kinds, clip descriptions, checklist ticks and the build record all live in `Project.videoPlan`, so they autosave, undo and travel with versions.
- Every `plan/*` action's inverse is one `plan/restore` of the state before (plans are small, so a snapshot is cheaper to get right than per-field inverses). Extra actions beyond the prompt's eight: `plan/setState`, `plan/clear`, `plan/restore`.
- `updatedAt` on a plan edit is the action's own timestamp, so redo gives exactly the same state.
- Schema: `ProjectVideoPlan.schemaVersion = 1`; `migrateVideoPlanState` runs on every load path (`normalizeProjectStoredFields` and the store's `loadProject`). A missing, unreadable or newer plan opens as no plan instead of failing the project.
- Line tag: `clip.metadata.planLineId`. Split, paste and the agent's duplicate already copied metadata; the editor's Duplicate rebuilt the clip without it, so `clip/add` now takes `metadata` and Duplicate passes it.
- Clip kinds (Talking, B-roll, Screen) and agent descriptions of clips are kept in `videoPlan.mediaKinds` / `mediaDescriptions` keyed by media id, not on `MediaItem`, so a re-tag is undoable and a project without a plan carries nothing.
- Parser: a Cobble plan block, when present, is read exclusively (a chat answer's prose around it is ignored). Without one: a Markdown table, then labelled/numbered/bulleted items by section. Sections titled Hook options, Notes, Caption, Hashtags, Title and the like are left out and reported.
- Parser: with no line marked as the hook (or end), the first (or last, from 3 lines up) becomes it, and the unsure list says so.
- Parser: under a "B-roll" heading, a shot note with no layout phrase is read as B-roll; under "Shots" or "Visuals" it is not guessed.
- Cobble format: words always in double quotes (`\"` and `\\` escapes); the shot note runs to the end of the row so it may contain `|`. A layout written in words inside a block ("close-up") is read through the phrase table and reported.
- The "Use with Claude or ChatGPT" instruction is 104 words. Real headless Claude Code (3 scripts, different topics) ended every answer with a block that parsed with nothing unsure. ChatGPT: NOT TESTED, no ChatGPT or Codex CLI on this machine.
- Routes (hash router): `#/project/<id>/script`, `#/new-video` (optionally `?projectId=`), `#/project/<id>/plan`, `#/project/<id>/cut`. One shell, `components/video-plan/VideoPlanRoute.tsx`, opens the right saved project first; Esc no longer jumps from these screens to the editor.
- Shared web helpers in `apps/web/src/video-plan/plan-commands.ts` (`useVideoPlan`, `runPlanActions`): every screen and agent tool changes the plan through `plan/*` actions in one history group.
- Step 0: the Electron test expecting "Start your project" is one of seven `apps/desktop/test/onboarding-*.electron.test.ts` files that all drive the onboarding band and format cards prompt 10 removed. Not a small fix (a new Electron suite for Home); left, and listed NOT TESTED.
- Helpers, wave 1: Part 3 (Sonnet 5.5), Part 5 and Part 6 (Opus 5.5, the strongest), each in its own worktree. Part 6 runs beside Part 5 because the builder only reads `LineMatch`, whose type was fixed in Part 1. Part 4 waits for Part 3 (both touch Home and the paste/tidy path).
