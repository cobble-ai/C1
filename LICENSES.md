# Licences

Cobble Desktop adds nothing under GPL or AGPL. The editor base is MIT. Inherited copyleft tools are listed so they are not mistaken for something this experiment ships.

| Name | Licence | Purpose |
| --- | --- | --- |
| OpenReel Video (Augustus Otu and Contributors) | MIT | Editor this repo is built on. Licence text is `LICENSE`. Credit is in the README and Help → About. |
| Cobble Desktop changes in this repo | MIT, same terms as `LICENSE` | Product name, palette, and the notes in `ARCHITECTURE.md`. |
| `@modelcontextprotocol/server` 2.4.0 | Apache-2.0 | MCP server SDK. Tools, stdio, and the 2025-11-25 / 2026-07-28 protocol. |
| `@modelcontextprotocol/node` 2.1.2 | Apache-2.0 | Node adapter for streamable HTTP, plus the localhost Host and Origin checks. Peers with server 2.4.0. |
| `zod` 4.6.7 | MIT | Tool argument schemas for the agent bridge. |
| `ws` 8.23.1 | MIT | WebSocket between the companion and the open editor tab. The companion does not store what it forwards. |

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

No other installed package had a GPL or AGPL licence file.
