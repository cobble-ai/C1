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

## Agent bridge

The companion is `packages/agent-bridge` (`@openreel/agent-bridge`). It is a Node process the person’s already signed-in agent launches. It does not ask for a Claude, ChatGPT, or Cursor login, and it does not write the project, the media, the transcript, or the pairing token to disk.

The current TypeScript SDK is v2: `@modelcontextprotocol/server` 2.4.0 and `@modelcontextprotocol/node` 2.1.2, both Apache-2.0. The node package’s latest release peers with server 2.4.0; they are not numbered in lockstep. They implement the MCP spec through 2026-07-28 and still serve a 2025-11-25 client. The npm package `@modelcontextprotocol/sdk` 1.32.2 is the maintenance line for 2025-11-25 only; its README points new servers at these v2 packages, so those are the ones pinned. Tool arguments are checked with Zod 4.6.7. The editor socket uses `ws` 8.23.1.

Two transports, both on 127.0.0.1 and nowhere else:

- stdio, for a host that starts the process. Claude Code uses `"type": "stdio"`. Codex uses `command` and `args` under `[mcp_servers.cobble]`.
- Streamable HTTP at `http://127.0.0.1:47321/mcp`. Claude Code uses `"type": "http"` (or `"streamable-http"`). Codex uses `url`. Requests need `Authorization: Bearer` and the token the editor is showing. `Host` and `Origin` are checked. A missing or wrong token is refused with 401 and the token is not echoed.

The editor mints the token, shows it in the status bar, and prints the launch line. The companion is started with `--token` equal to that value. The editor’s WebSocket (`ws://127.0.0.1:47321/editor`) must present the same token. A different token is closed. A second editor is refused while one is paired. If that tab drops, the same on-screen token may connect again. A new token from the status bar replaces the old one.

Tool calls are forwarded to the tab and forgotten. Edits run in the page through `projectStore.executeAction`, inside `beginHistoryGroup` / `endHistoryGroup`, so one request is one undo step on the same history as a manual edit. The page then reads the project and answers Done, Not done (naming the difference), or Can’t tell. A successful action result is not, by itself, treated as proof.

```json
{
  "mcpServers": {
    "cobble": {
      "type": "stdio",
      "command": "pnpm",
      "args": ["--filter", "@openreel/agent-bridge", "start", "--", "--token", "TOKEN_FROM_THE_EDITOR"]
    }
  }
}
```

HTTP, for Claude Code or a client that does not spawn the process (start the companion yourself first):

```json
{
  "mcpServers": {
    "cobble": {
      "type": "http",
      "url": "http://127.0.0.1:47321/mcp",
      "headers": { "Authorization": "Bearer TOKEN_FROM_THE_EDITOR" }
    }
  }
}
```

Codex, in `~/.codex/config.toml`, either stdio:

```toml
[mcp_servers.cobble]
command = "pnpm"
args = ["--filter", "@openreel/agent-bridge", "start", "--", "--token", "TOKEN_FROM_THE_EDITOR"]
```

or streamable HTTP:

```toml
[mcp_servers.cobble]
url = "http://127.0.0.1:47321/mcp"
http_headers = { Authorization = "Bearer TOKEN_FROM_THE_EDITOR" }
```

Run those from this repo so `pnpm --filter` resolves. Pass `--port` only if 47321 is taken, and open the editor with `?bridgePort=` set to the same port.
