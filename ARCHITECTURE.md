# Architecture

Cobble Desktop is the OpenReel Video editor with a product name and palette change. Project data stays in the browser. This page is the map for the agent bridge that comes next.

## Where state lives

The open project is one object on the Zustand project store (`apps/web/src/stores/project-store.ts`). Its type is `Project` in `packages/core/src/types/project.ts`: settings, a timeline of tracks and clips, text and graphics overlays, subtitles, markers, and a media library of metadata. The media bytes are not inside that object. `StorageEngine` (`packages/core/src/storage/storage-engine.ts`) keeps them in IndexedDB (`openreel-db`): projects, media blobs, frame cache, waveforms, and file-system handles. Auto-save writes the serialized project back to that database. A placeholder can be relinked from a saved `FileSystemFileHandle` on the same machine.

Playhead, selection, zoom, and the active tool live in `timeline-store` and `ui-store`. They update the screen and are not part of the project document. Per-file transcripts live in `source-transcript-store` and a separate IndexedDB cache. They are analysis, not timeline edits.

## Actions and undo

Timeline edits go through one action layer. UI methods build an `Action` (`clip/trim`, `clip/split`, `audio/setVolume`, `subtitle/add`, and the rest in `packages/core/src/types/actions.ts`) and hand it to `ActionExecutor` (`packages/core/src/actions/action-executor.ts`), usually via `projectStore.executeAction`. The executor validates the action, runs the registered handler against the project, and pushes the action plus an inverse onto `ActionHistory`.

Undo is not a single stack. `createHistorySlice` compares timestamps and undoes whichever is newest: the action history, a clip-data stack, or an editing-template stack. `beginHistoryGroup` / `endHistoryGroup` collapse several actions into one undo step. Rapid repeats of the same slider on the same target (volume, trim, transform) coalesce into one step. Layout, playback, and transcript caches never enter this history.

Not every mutation uses the executor. Importing media updates the library and then persists the blob. A few legacy paths write the project object directly. The agent bridge will call `executeAction` (grouped as one step per request) so a manual edit and an agent edit share the history the user can undo.

## AI that is already here

OpenReel already has three agent surfaces, documented in `docs/AGENT-GUIDE.md`. They share `packages/agent`, a large tool registry over the same actions:

- An in-editor chat that calls OpenAI, Anthropic, or an OpenAI-compatible endpoint with a key the person pastes. The key stays in memory for the session. Cobble will not use this path and will not ask for a Claude, ChatGPT, or Cursor login.
- A desktop MCP server inside the Electron app (`apps/desktop`), aimed at Claude Desktop, Cursor, and Cline.
- A headless runner (`packages/agent-runner`) that edits a project file with no window open.

On-device speech already exists: source transcripts use `@huggingface/transformers` in the browser, with word-level cues cached by media hash. Beat detection, scene detection, and a WebGPU upscaler also run locally. Some upstream panels can call a hosted model if a person supplies a key (speech generation, image tools). Those stay unused by Cobble.

PostHog was wired through `useAnalytics` and only sent events when both a key and a host were set. That hook is now a no-op. Nothing is sent.

## Media and export

Import decodes locally with MediaBunny and WebCodecs (`packages/core/src/media`). The blob is stored in IndexedDB; the timeline holds a clip that points at the media id, with in and out points. Playback composites through the video, audio, text, and graphics engines, with a frame cache for scrubbing.

Export is `ExportEngine` (`packages/core/src/export/export-engine.ts`). It renders frames and a mix, then encodes with WebCodecs (H.264/H.265, VP8/VP9/AV1, WAV, GIF, image sequences). Progress sits on the UI store. The upstream desktop app can also hand some broadcast formats to a separately spawned FFmpeg, and it documents a Blender path. Those programs are GPL and are not part of the browser editor Cobble is testing. See `LICENSES.md`.

## Decisions for this experiment

- OpenReel stays the code base. Package names stay `@openreel/*` so an `upstream` merge still applies. The name in the window, the welcome screen, the Help menu, and About is Cobble Desktop.
- Chrome colours are only `#120C0E`, `#1B1316`, `#EAE0CC`, and `#EC8E2D`. Clip-type colours on the timeline are unchanged so video, audio, and titles stay distinguishable.
- The person’s own agent connects over MCP. Cobble does not collect a model token and does not add telemetry.
