# Cobble Desktop

Cobble Desktop is a video editor for founders who film themselves talking. You drop in a raw talking-head shoot. Then you ask the agent you already use, such as Claude Code, Codex or Cursor, to make the first cut. The agent drives the editor through Cobble's tools: it looks at the footage, cuts it, adds captions, makes variations, and checks its own work. You watch the cut and change anything by hand.

- **Your agent, your login.** Cobble never asks for, stores or forwards a Claude, ChatGPT or Cursor login or key. The agent connects to the editor on your own computer.
- **Local by default.** Footage, transcripts, styles, trial results and inspiration stay on your device. With no configuration, Cobble makes no network calls of its own; [Privacy](#privacy) lists the exceptions you can switch on.
- **Optional sync.** A Cobble account is separate from your agent and off unless someone runs a sync server. It syncs only styles, trial results and inspiration cards, never footage. See [DEPLOY.md](DEPLOY.md).

Cobble is built on [OpenReel Video](https://github.com/Augani/openreel-video) by Augustus Otu and Contributors, under the MIT licence. OpenReel's own README and contributing guide are in [docs/openreel/](docs/openreel/).

## Run it

You need macOS, Linux or Windows; Node 22 or newer; pnpm 11; and Google Chrome or another Chromium browser (the editor uses WebCodecs and WebGPU).

```sh
git clone <this repo> cobble-desktop
cd cobble-desktop
pnpm install
pnpm cobble
```

`pnpm cobble` starts the editor and the local companion together and prints the editor's address. Open that address in Chrome. Then connect your agent; [SETUP.md](SETUP.md) has a prompt that does it for you. For Claude Code:

```sh
claude mcp add --transport stdio --scope user cobble -- node <repo>/packages/agent-bridge/bin/cobble-mcp.mjs
```

Ask: **Make the first cut.**

## What is in here

| Path | What it is |
| --- | --- |
| `apps/web` | The editor (React, TypeScript, Vite). Cobble's panels live beside OpenReel's engine. |
| `packages/core` | OpenReel's timeline, media, render and interchange engine (FCPXML, Premiere XML, EDL, OTIO). |
| `packages/agent-bridge` | The local companion. It serves the MCP tools your agent calls and talks to the open editor tab. It listens on 127.0.0.1 only and needs a pairing token. |
| `packages/sync-server` | Optional account and sync server for styles, trial results and inspiration cards. Off unless you run it. |
| `skill/`, `AGENTS.md` | The editing playbook the agent follows (the same text for Claude Code, Codex and Cursor). |

## Privacy

With no configuration, Cobble's editor and companion make no requests to anything other than your own computer. `apps/web/e2e/cobble-local-only.spec.ts` checks this. A few things reach the network, each only when you start it or configure it:

- **Speech model.** It is downloaded once from Hugging Face, by the companion or the browser, only after you say yes: either with **Get it now** on the first screen, or by transcribing a clip or reading a reel on the inspiration board. Your audio is never sent anywhere.
- **Sync.** This is off unless `VITE_COBBLE_SYNC_URL` points at a sync server you run (`packages/sync-server`, see `DEPLOY.md`). It carries styles, trial sets and inspiration cards only, never footage.
- **Your agent.** It talks to its own provider under its own login, as it always does. That traffic is between you and your agent, not Cobble.

Links on the inspiration board are kept as text. Cobble never opens or downloads them.

## Contributing, security, licence

- [CONTRIBUTING.md](CONTRIBUTING.md) explains how to build, test and send a change.
- [SECURITY.md](SECURITY.md) explains how to report a vulnerability, and what the companion trusts.
- [LICENSE](LICENSE) is the MIT licence, keeping OpenReel's copyright notice. [LICENSES.md](LICENSES.md) lists the third-party code and models; nothing is under GPL or AGPL.
- [TRADEMARK.md](TRADEMARK.md) covers the Cobble name and logo, which the MIT licence does not cover.
