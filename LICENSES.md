# Licences

Cobble Desktop adds nothing under GPL or AGPL. The editor base is MIT. Inherited copyleft tools are listed so they are not mistaken for something this experiment ships.

| Name | Licence | Purpose |
| --- | --- | --- |
| OpenReel Video (Augustus Otu and Contributors) | MIT | Editor this repo is built on. Licence text is `LICENSE`. Credit is in the README and Help → About. |
| Cobble Desktop changes in this repo | MIT, same terms as `LICENSE` | Product name, palette, word-timed transcripts, takes, and the notes in `ARCHITECTURE.md`. |
| `@modelcontextprotocol/server` 2.4.0 | Apache-2.0 | MCP server SDK. Tools, stdio, and the 2025-11-25 / 2026-07-28 protocol. |
| `@modelcontextprotocol/node` 2.1.2 | Apache-2.0 | Node adapter for streamable HTTP, plus the localhost Host and Origin checks. Peers with server 2.4.0. |
| `zod` 4.6.7 | MIT | Tool argument schemas for the agent bridge. |
| `ws` 8.23.1 | MIT | WebSocket between the companion and the open editor tab. The companion does not store what it forwards. |
| `qrcode` 1.5.4 | MIT | Draws the phone-link code on the computer. The code contains only the local page address. |

## Speech and takes

No package was added for this milestone. These are the parts it uses that arrived with the editor, plus the model weights it downloads. Versions and package licences were read from the installed manifests; model licences from the model cards on huggingface.co.

| Name | Licence | Purpose |
| --- | --- | --- |
| Whisper Large V3 Turbo weights, `openai/whisper-large-v3-turbo` (OpenAI) | MIT | Speech-to-text model. |
| `onnx-community/whisper-large-v3-turbo_timestamped` | ONNX conversion of the MIT model above; its own card states no separate licence | The files the browser downloads from huggingface.co on first use and caches: about 1.6 GB with 16-bit WebGPU (fp16 encoder, q4 decoder), about 760 MB otherwise (q4). Not committed or bundled here. |
| `@huggingface/transformers` 3.8.1 | Apache-2.0 | Runs the model in the browser. |
| `onnxruntime-web` 1.22.0-dev | MIT | WebGPU and WASM inference under transformers.js. |
| `idb-keyval` 6.2.2 | Apache-2.0 | Saves take choices in IndexedDB. |
| `fake-indexeddb` 6.2.5 | Apache-2.0 | Tests only. |
| `lucide-react` | ISC | The one icon set for the Cobble editor: panels, inspector, timeline, track controls, media and variations. Already a dependency; nothing added for prompt 8 part 3. |

### On-device speech engine (companion)

Runs on this computer, in the companion, with Metal. Audio is written to a private temp folder, read by the engine and deleted; it is never uploaded. Nothing below is committed: the engine is built from source into `.cobble/engine/` by `scripts/cobble-engine.mjs`, and the model is downloaded once into `.cobble/models/`.

| Name | Licence | Purpose |
| --- | --- | --- |
| whisper.cpp 1.9.6 (`ggml-org/whisper.cpp`, includes ggml) | MIT (the `LICENSE` file in the source tarball) | `whisper-cli`, built from the pinned tarball (SHA-256 checked) and run as a separate process by the companion. |
| `ggml-large-v3-turbo-q5_0.bin` from `ggerganov/whisper.cpp` on huggingface.co | MIT (model card); a quantized conversion of the OpenAI Whisper Large V3 Turbo weights above, MIT | The model the engine runs. 574 MB, SHA-1 checked, downloaded on first use. |
| `cmake` 4.5.1 from PyPI (`scikit-build/cmake-python-distributions`) | Apache-2.0 AND BSD-3-Clause (package metadata: the wrapper is Apache-2.0, CMake itself is BSD-3-Clause) | Build time only, when there is no `cmake` on PATH: run once through `uvx`. Not shipped. |

The speech test makes its audio with the `say` command that ships with macOS. It is run by the test only and nothing from it is committed or distributed.

## Finding faces

Runs in the browser, in a worker, on the person's own computer. No picture and no result leaves it, and nothing is downloaded when it runs: the wasm comes from the installed package through the build, and both models are in this repo (`apps/web/src/services/faces/models`). Each licence was read on the publisher's own page, linked here.

| Name | Licence | Purpose |
| --- | --- | --- |
| `@mediapipe/tasks-vision` 0.10.35 (Google) | Apache-2.0: the package's own `package.json`, [the npm registry](https://registry.npmjs.org/@mediapipe/tasks-vision/0.10.35) and [the LICENSE file of its source](https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE) | Runs the face detector. Already a dependency; nothing added. |
| BlazeFace short range, `blaze_face_short_range.tflite` (Google), 229,746 bytes, SHA-256 `b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f` | Apache-2.0: [its model card](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Model%20Card%20%28Short%20Range%29.pdf), June 9, 2021 | Finds faces near the camera. From [Google's model page](https://developers.google.com/edge/mediapipe/solutions/vision/face_detector): [the file](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite). |
| BlazeFace full range, sparse, `blaze_face_full_range_sparse.tflite` (Google), 676,746 bytes, SHA-256 `2c3728e6da56f21e21a320433396fb06d40d9088f2247c05e5635a688d45dfe1` | Apache-2.0: [its model card](https://storage.googleapis.com/mediapipe-assets/MediaPipe%20BlazeFace%20Sparse%20Model%20Card%20%28Full%20Range%29.pdf), March 31, 2021 | Finds smaller faces, further away. From the same place: [the file](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_full_range/float16/latest/blaze_face_full_range_sparse.tflite). |

## The sample shoot

`apps/web/public/sample` ships with Cobble. Everything in it was made by `eval/make-sample.mjs` in this repo. It repeats the words and pauses of the `retakes` eval shoot, but not its voice: that one is macOS `say`, whose licence does not allow giving the recording away.

| Name | Licence | Purpose |
| --- | --- | --- |
| SpeechT5 weights, `microsoft/speecht5_tts` and `microsoft/speecht5_hifigan` (Microsoft), as `Xenova/speecht5_tts` | MIT | Made the voice. Run once to make the file; not needed or bundled to run Cobble. |
| CMU ARCTIC speaker vector, from `Xenova/transformers.js-docs` | CMU ARCTIC: free for any use, no royalty (BSD-style) | Which voice SpeechT5 uses. |
| The speaker and the B-roll | MIT, same terms as `LICENSE` | Drawn in code, in `eval/sample-scenes.js`. |

## Inherited from upstream, not used by the Cobble browser editor

These came in with the OpenReel tree. Cobble’s browser path does not spawn or bundle them. Do not add a new dependency on either.

| Name | Licence | Where it sits | Purpose upstream |
| --- | --- | --- | --- |
| FFmpeg builds documented in `apps/desktop/LICENSES/FFMPEG.md` | GPL-2.0-or-later (macOS arm64 notes) and GPL-3.0-or-later (other notes), via x264/x265 | Separate process, fetched by the desktop pack script, not committed as a binary here | Desktop broadcast encode/decode |
| Blender, documented in `apps/desktop/LICENSES/BLENDER.md` | GPL | Separate process for a native render path | Upstream desktop rendering experiments |

Direct runtime libraries (React, Zustand, MediaBunny, the TypeScript MCP work still to come) are recorded in this file when they are added or when their licence is not already the MIT/Apache/BSD line. A dependency scan runs with the milestone 1 install and any GPL or AGPL package is called out below.

## Dependency scan

Scanned the installed tree after `pnpm install` (3,160 package manifests, plus licence files). Two copyleft problems were in the upstream tree and are not part of Cobble Desktop:

| Name | Licence | What we did |
| --- | --- | --- |
| `@ffmpeg/core` and `@ffmpeg/core-mt` 0.12.6 | Package metadata says MIT. The wasm itself is FFmpeg built with `--enable-gpl` and libx264/libx265, so the binary is GPL. | Removed from `package.json`. The loader and the vidstab helper throw instead of downloading that build. The Vite plugin strips any leftover core asset. Import and export of ordinary camera files stay on MediaBunny and WebCodecs. |
| `@imgly/background-removal` 1.7.0 | AGPL-3.0 | Only the upstream image app imported it. Removed. That button now explains the feature is not included. |

Still present, and allowed by the GPL/AGPL rule:

| Name | Licence | Purpose |
| --- | --- | --- |
| mediabunny | MPL-2.0 | Client-side demux, decode, and encode. File-level copyleft, not GPL. |
| `@ffmpeg/ffmpeg`, `@ffmpeg/util` | MIT | JavaScript wrapper only. Cobble does not feed it a GPL core. |
| `@img/sharp-libvips-*` | LGPL-3.0-or-later | Transitive image library. `pnpm-workspace.yaml` sets `allowBuilds.sharp: false`, so it is not built or shipped by the editor. |

## Test fixtures

`packages/core/src/interchange/__fixtures__/samples/` holds sample timeline files (OTIO, CMX 3600 EDL, xmeml, FCPXML) copied unchanged from the OpenTimelineIO project (Apache-2.0, OpenTimelineIO contributors). They are used only by tests and are not shipped. The licence, NOTICE and the source URL and commit of each file are in that folder (`LICENSE-Apache-2.0.txt`, `NOTICE-OpenTimelineIO.txt`, `SOURCES.md`).

No other installed package had a GPL or AGPL licence file.

## Open-source readiness (prompt 9)

| Name | Licence | Purpose |
| --- | --- | --- |
| gitleaks 8.30.1 | MIT | Used once to scan the git history for secrets. A tool, not a dependency; nothing of it is in the repo. |
| git-filter-repo | see its COPYING file (not verified here) | Named in `reference/history-cleanup.md` for the person to run once. Not installed or bundled. |

## Optional login and sync (prompt 9, part 5)

Only in `packages/sync-server`, which runs only if someone deploys it. The editor adds no package for sync. Versions are pinned; licences read from each package's own manifest.

| Name | Licence | Purpose |
| --- | --- | --- |
| `better-auth` 1.7.30 (and its `@better-auth/*` parts) | MIT | Sign-in: email codes, Google, GitHub; sessions and cookies. Self-hosted; its telemetry is off. |
| `kysely` 0.29.9 | MIT | SQL builder Better Auth uses for its tables. Pinned with a pnpm override: 0.29.10 was a day old and the workspace release-age policy refuses it. |
| `pg` 8.23.1 | MIT | Postgres, when `DATABASE_URL` is a postgres:// address. SQLite is `node:sqlite`, built into Node. |
| `nodemailer` 10.6.7 | MIT-0 | Sends the sign-in code over SMTP. |
| `smtp-server` 3.22.0 | MIT-0 | Tests only: an in-process mail catcher. |
| `@types/nodemailer`, `@types/smtp-server`, `@types/pg` | MIT | Tests and type checking only. |

## One-file bridge (prompt 12, part 2)

`pnpm build:bridge` bundles the companion into `cobble-bridge.mjs` with esbuild. The bundle carries the packages below (the agent bridge's own dependencies and theirs); their licence comments are kept at the end of the file (`legalComments: "eof"`). Licences read from each package's installed manifest.

| Name | Licence | Purpose |
| --- | --- | --- |
| `esbuild` 0.27.7 | MIT | Build only: bundles the bridge. A devDependency of `packages/agent-bridge`, the version already in the lockfile. Not in the bundle. |
| `@modelcontextprotocol/core` 2.4.0 | Apache-2.0 | Bundled: comes with `@modelcontextprotocol/server`. |
| `hono` 4.12.23 | MIT | Bundled: used by `@modelcontextprotocol/node`'s HTTP transport. |
| `@hono/node-server` 2.1.11 | MIT | Bundled: the same. |
| `ws`, `zod`, `@modelcontextprotocol/server`, `@modelcontextprotocol/node` | see above | Bundled. `ws`'s optional native add-ons `bufferutil` and `utf-8-validate` are left out (external); `ws` works without them. |

## Brand v2 fonts (apps/web/public/fonts/brand/)

Nunito (Copyright 2014 The Nunito Project Authors), Geist and Geist Mono (Copyright 2024 The Geist Project Authors), self-hosted from Fontsource 5.3.1: SIL Open Font License 1.1. The licence texts are next to the files (`OFL-Nunito.txt`, `OFL-Geist.txt`).

## Instagram links (prompt 19)

Cobble opens Instagram links the person pastes with a small module of its own in the bridge (`packages/agent-bridge/src/ig-client.ts`), using Node's built-in `fetch`. No package was added. The tools below are never bundled or committed.

| Name | Licence | Purpose |
| --- | --- | --- |
| yt-dlp 2026.12.12 standalone builds (`yt-dlp/yt-dlp`) | Unlicense (public domain) | Fallback for single reels when Cobble's own reader can't read Instagram's page. Downloaded into the bridge's data folder (`~/.cobble/instagram/tools/`) only after the person says yes, SHA-256 checked (pinned per system), run as a separate process. Its standalone builds bundle their own Python, so nobody installs Python. |
| Instaloader 4.16.1 | MIT | Step 0 test only (it needs Python, so it was not chosen). Not used by Cobble. |
| `node:sqlite` (Node.js) | MIT (Node.js) | Reads a temporary copy of Chrome's cookie file on a Mac, only after the person says yes in the app; the copy is deleted at once. |

## The radio edit's voices (prompt 23)

"Have it read" uses the Mac's own text-to-speech through the bridge (`packages/agent-bridge/src/voice-http.ts`, which runs `/usr/bin/say`). Nothing is downloaded, bundled or added: no package, no model, no network. The audio is a guide for timing the script and stays on the computer; it becomes the video's sound only when the person chooses "Use this as voice-over".

| Name | Licence | Purpose |
| --- | --- | --- |
| macOS system voices (Samantha, Daniel, Karen; Moira and Alex as fallbacks) and `/usr/bin/say` | Part of macOS, under Apple's macOS software licence agreement. Used as installed, on the person's own Mac, for their own video; not redistributed. | Read script lines out to time them. |

Looked at and not used (details in `reference/p23-decisions.md`): Kokoro-82M (Apache-2.0 weights, but kokoro-js needs the `phonemizer` package, which is espeak-ng, GPL-3.0); Piper (MIT, but phonemes come from espeak-ng, GPL-3.0); Meta MMS-TTS (CC-BY-NC-4.0, not for commercial use); cloud voices (not on by default, by the prompt). SpeechT5 through transformers.js (MIT, no phonemizer) is the possible in-browser voice for hosted Cobble and Windows; not added (a large download, and the model files are not in our bucket).

## Fonts for made clips (prompt 27)

Made clips (titles, charts and other graphics drawn by code) use only these families, all bundled in `apps/web/public/fonts/` already and all under the SIL Open Font License 1.1. A made clip gets its font from the bundled file as data; nothing is loaded from the network. Nothing was added.

| Family | Copyright | Where |
| --- | --- | --- |
| Inter | The Inter Project Authors | `apps/web/public/fonts/` (Google Fonts files) |
| Montserrat, Outfit, Oswald, Anton, Bebas Neue, Archivo Black, Space Grotesk, Rubik, Playfair Display, Lora, Caveat | The project authors of each family | same |
| Poppins | Indian Type Foundry, Jonny Pinhorn and the Poppins Project Authors | same |
| DM Serif Display | Colophon Foundry; Adobe (from Source Serif) | same |
| Nunito, Geist, Geist Mono | See "Brand v2 fonts" above. Geist is also the face of captions and made clips in the videos Cobble makes | `apps/web/public/fonts/brand/` |
