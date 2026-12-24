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

On-device speech already existed: source transcripts use `@huggingface/transformers` in the browser, cached by media hash (see Speech and takes). Beat detection, scene detection, and a WebGPU upscaler also run locally. Some upstream panels can call a hosted model if a person supplies a key (speech generation, image tools). Those stay unused by Cobble.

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

`read_takes` lists the speech takes (words, times, signals, and which attempt is chosen). `undo` reverts the newest take change only when an agent made it, by calling `undoAgentTakeChange()`. A manual choice returns `manual` and is left in place; the same call then undoes the last timeline step instead.

## Instagram links (prompt 19)

Cobble can open an Instagram profile or reel **the person pastes** (in the script chat, on the inspiration board, or in the Inspiration tab of the script dock) and study the reels they pick.

- **Only links the person gives, and the creators they save** (the ideas buddy, below). No crawling, no search, no following links from a page. The agent can't open Instagram: `ig_profile`, `ig_reel`, `ig_download` and `ig_cache_delete` are editor calls on the bridge (`/ig/…`, behind the pairing token like every route), not agent tools. `study_reel` only reads reels the person already picked.
- **A profile loads its 12 newest posts**, and 12 more only on "Show more".
- **One request at a time, with pauses** (about 2 s; 0.15 s for thumbnails). **The first rate limit stops everything** for five minutes and the editor says "Instagram asked Cobble to slow down. Try again in a few minutes."
- **Everything runs on the person's computer**, through the bridge (`packages/agent-bridge/src/ig-client.ts`), with the same requests Instagram's own web page makes: the profile page, its "Show more" query, and the post page.
- **Logged out first.** If Instagram wants a login, the editor asks: "Instagram wants you signed in to open this. Use your Instagram login from Chrome?" Only after yes does the bridge read Chrome's Instagram cookies (Mac only: a temporary copy of Chrome's cookie file, decrypted with the key macOS's keychain gives after its own prompt), **for that one request**.
- **Cookies are never stored, never logged, never returned to the editor, never in a test or a report.** Nobody is ever asked for a password. Instagram's anonymous visitor cookies from a profile page (csrftoken, mid) are kept in memory for ten minutes for that profile's "Show more", and never written. A unit test checks that a cookie never reaches logs, answers, errors or the data folder.
- **Downloads go in the bridge's data folder**, `~/.cobble/instagram/` (`COBBLE_IG_DIR` overrides it), never the repo or the project, and are never uploaded. Each studied reel's card offers "Delete the video, keep the notes" and "Delete everything".
- **yt-dlp** is a fallback for single reels only, downloaded after asking ("Cobble needs a free tool (yt-dlp, about 35 MB) to open Instagram links. Download it?"), checked against its pinned SHA-256, with its version and an Update button in the Inspiration tab. No Python is needed anywhere (Sid on Windows included).
- If a profile won't open: "Instagram didn't let Cobble open this profile. Paste reel links instead." A dropped video file always works, with no bridge at all.
- Logged out, Instagram shows no views anywhere, so Cobble shows likes and says "Views show when you're signed in". A post's date on the grid comes from its id (accurate to about a day).

## The ideas buddy (prompt 26)

Home shows up to 3 ideas made from what the person said, what they made and what is working for creators they saved.

- **Memory** (`apps/web/src/services/buddy/memory.ts`, localStorage `cobble-memory`): lines they said, with the chat and the date. `remember.ts` checks each line in code: the words must be theirs (typed, or an answer to a tiny question), nothing may be added, and sensitive things (`sensitive.ts`) need "remember that". A deleted line keeps only hashed words, so it can be refused later without being readable. Style notes, finished videos and saved creators show in the same list (`knows.ts`). It leaves the computer only in the prompt to the person's own agent.
- **Research** (`packages/agent-bridge/src/buddy.ts`, `~/.cobble/buddy/buddy.json`, `COBBLE_BUDDY_DIR` moves it): saved creators only, logged out always, at most 10 profile checks and 5 reel pages a day, with pauses. It runs when the bridge starts, then at most every 6 hours while an editor is open, and waits while a chat or edit run is going. The first rate limit, login wall or unreadable page ends the day. The editor reads the new reels (words, cuts, frames) from the bridge's copy with no request of its own.
- **Ideas** (`ideas.ts`): a `buddy-start` run of the person's Claude with six tools and web search, at most twice a day while Home is open, stopped the moment they send something. `ideas add` checks every idea in code: real sources, no claim about the person that a source doesn't say, no number without a source, no five words in a row from a creator, nothing close to a "Not for me". The "where it came from" words are made from the data, never by the agent.

## Speech and takes

### Transcription

Transcription stays in the browser, in the Whisper worker the editor already had (`apps/web/src/workers/whisper-worker.ts`). A local companion process was not needed. The audio is decoded and resampled in the page and handed to the worker; no audio or video is sent anywhere. The one network use is downloading the model files from huggingface.co the first time, which the browser then caches.

The audio is first split where nobody is speaking (`apps/web/src/utils/speech-spans.ts`, loudness only), and each stretch of at most 28 s is transcribed by itself. This was needed for takes: run over a whole file, Whisper's word times ran straight through the silences and repeated attempts at a line went missing from the text.

Two changes to the shared worker also reach auto captions:

- The web build now sets onnxruntime to one WASM thread, as `pickOnnxThreads` already intended. Left unset, the cross-origin isolated page chose several threads and the model never finished loading, on WebGPU and on WASM.
- A GPU with 16-bit shaders now gets the fp16 encoder. The 4-bit encoder took about 7 s per window on the test machine and fp16 about 1.2 s. The price is a download of about 1.6 GB in place of 760 MB.

Source transcripts now ask for a time per word (`return_timestamps: "word"`, from the `_timestamped` export of Large V3 Turbo) and keep those times in the cue's `words`. Their cache record says `engine: "whisper-words"`. Older records say `"whisper"`, only had phrase times with estimated words inside, and the Takes panel offers to transcribe them again. Auto captions and multicam keep phrase timing; they do not pass the new option.

### Takes

`packages/core/src/captions/takes.ts` is the pure grouping module. `buildTakeLines` returns lines, each with its takes: words, source times, and signals.

- A stretch ends at 0.7 s of silence, at a sentence end followed by 0.25 s, at a broken-off word, or at a change of speaker. It is also split where the speaker goes back to the opening words after a hesitation.
- Two stretches are attempts at one line when at least 70% of their words match (contractions expanded, "um" ignored), or when a shorter one matches the opening of the longer and either broke off or was said within moments of it. Attempts may come from different files.
- Signals: cut off (breaks off, no sentence end in a punctuated transcript, a dangling last word, or only the opening of another attempt), restart (repeated words inside the take, or abandoned and begun again), the hesitation fillers, and pauses of 1.5 s or more before or after. "Like" and "you know" are not counted as fillers.

Known limits: the speech split is by loudness, so steady music or street noise can merge stretches, and a repeat inside one merged stretch may be lost. Two scripted lines that differ by a word or two will be grouped; there is no control to split or merge a group yet. The rules read English punctuation and fillers. Whisper often leaves out hesitations and can drop or merge an immediate repeat, so a signal can be missing because the transcript never had the words. Source transcription passes no language, so transformers.js treats the speech as English.

### Choices, order, and the manual lock

`packages/core/src/captions/take-board.ts` holds the rules. A line uses its last finished attempt until someone decides. Decisions are a take board per project: choices, line order, and a change log that records whether each change was `manual` or `agent`. A choice points at media hash and time range, so it survives re-grouping and a re-transcription that shifts times slightly.

The board is saved in its own IndexedDB database (`cobble-takes`) through `apps/web/src/stores/takes-store.ts`. It is not part of the `Project` document and never enters `ActionHistory`, so project undo, redo, snapshot restores and version restores cannot change it. The cost: take choices are not yet carried in an exported project file or a duplicated project, and the panel has no undo of its own (choose again, or drag back).

Everything done in the panel is `manual`. Clicking the radio of the automatic choice locks it too. Against a manual decision, an agent change returns `locked`. Locking is per line for choices; a manual reorder locks the whole order.

For the bridge there is one function, `undoAgentTakeChange()` in `apps/web/src/services/takes/bridge.ts`. It undoes the newest take change only if an agent made it. If the newest change is manual it returns `{ ok: false, reason: "manual" }`; it does not skip past it to older agent changes. It has no override. The `undo` tool calls it. A manual choice stays. There is still no tool that undoes a manual choice on purpose.

The Takes panel (tool rail, under Media) plays an attempt in the Source monitor from its start to its end. Choosing and reordering record decisions only; they do not edit the timeline.

### Speed

**PASS** (measured 2026-12-01): a five-minute (300 s) clip, from pressing Transcribe to takes on screen, with the model files already cached.

| Run | Build | Time | Against real time |
| --- | --- | --- | --- |
| 1 | dev server | 160.0 s | 1.9x |
| 2 | dev server | 173.7 s | 1.7x |
| 3 | dev server | 189.7 s | 1.6x |
| 4 (committed code) | production | 156.6 s | 1.9x |

Machine: Apple M5, 16 GB, macOS 26.7.1, Google Chrome 158 headless with WebGPU (Metal), fp16 encoder, other work running (load average 3 to 9). Runs 3 and 4 passed the whole test (transcribe, group into 15 lines and 75 takes, play, choose, drag, undo). Runs 1 and 2 finished transcribing with the same counts and then failed on mistakes in the test's own panel steps, since fixed. The cost grows with the number of spoken stretches, because each is one pass of the model.

First use also downloads the model: a 45 s clip took 105.3 s from an empty cache on this connection. On a production build with the cache filled, a 45 s clip took 31.9 s. The only requests that left the app were `GET`s to `huggingface.co` and its file host on the empty-cache run, and none with the cache filled.

The audio was the macOS `say` voice with scripted repeats and pauses. **NOT TESTED**: recordings of people, noisy or musical backgrounds, languages other than English, speed without WebGPU or on other hardware, and the Electron desktop app.

To repeat it (macOS with Chrome; run from `apps/web`):

```sh
COBBLE_SPEECH_E2E=1 COBBLE_SPEECH_PROFILE=/path/to/keep/the/model npx playwright test speech-takes --project=gpu
# COBBLE_SPEECH_SECONDS=45 for a short run; OPENREEL_E2E_DIST=<production build> to test a build
```
