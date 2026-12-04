# Try a first cut

From a clean machine. You need Node 22 or newer, pnpm 11, and Chrome. The speech model downloads once from Hugging Face (about 1.6 GB) and then stays on the machine. Nothing else leaves the computer. You do not paste a Claude, ChatGPT, or Cursor key.

## Start the editor

```sh
git clone git@github.com:PeterZZZNZ/cobble-desktop.git
cd cobble-desktop
git remote add upstream https://github.com/Augani/openreel-video.git
pnpm install
pnpm --filter @openreel/core build:wasm
pnpm --filter @openreel/web dev
```

Open http://localhost:5173. Create a horizontal project. The status bar shows **Agent bridge** with **Copy connect command**. Press it. You get one line that starts the companion with the token in its environment (`COBBLE_BRIDGE_TOKEN=… COBBLE_EDITOR_ORIGIN=http://localhost:5173 pnpm --filter @openreel/agent-bridge start`). The token is never put on a command line, where other programs could read it, and it is never written to the console.

## Connect Claude Code

In this repo, one command, with the token from the editor in the environment:

```sh
claude mcp add cobble -e COBBLE_BRIDGE_TOKEN=PASTE_THE_TOKEN -e COBBLE_EDITOR_ORIGIN=http://localhost:5173 -- pnpm --filter @openreel/agent-bridge start
```

`--token` is refused. To keep the token out of Claude's config, put it in a file only you can read and pass `-- --token-file /path/to/token` instead. The token pairs one editor tab, once. It runs out after 24 hours, and five wrong tries lock the companion for a while. A program that only pretends to be the companion is refused by the editor ("Something else is on the bridge port"), and nothing is sent to it.

Restart Claude Code in this directory. `claude mcp list` should show `cobble`.

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.cobble]
command = "pnpm"
args = ["--filter", "@openreel/agent-bridge", "start"]
env = { COBBLE_BRIDGE_TOKEN = "PASTE_THE_TOKEN", COBBLE_EDITOR_ORIGIN = "http://localhost:5173" }
```

The skill for Claude Code is `skill/SKILL.md`. Copy that folder into Claude's skills directory, or point a project skill at it. Codex and Cursor read `AGENTS.md` in this repo.

## Footage

Drop a talking-head clip into the media bin and add it to the timeline. Open **Takes** and press **Transcribe**. A five-minute clip took 157 seconds on an Apple M5 with the model already cached. Then ask:

> Make the first cut.

## Versions, motion, compare

Ask:

> Make three versions with different hooks.

Each version should change one thing, usually the opening line, and say which. Open **Versions** in the left rail to compare them. Loop the first three seconds. **Export these** renders each version to a real MP4 through the same video engine as the preview, captions and motion included, and saves it as a download, such as `project-v2-question-hook.mp4`, with a text file of what differs. It takes about as long as the video. Nothing is posted. When the agent exports, it can look at the files themselves with `read_export_frames`.

Ask:

> Add a counting number where I say 23 users.

The agent places the counting-number template with `to: 23` and `label: users`, starting on the word. It counts up in white with a soft shadow, above the speaker's face. The agent should look at three frames of it before it tells you it is done. It is on the top lane of the timeline: drag it to move, drag an edge to trim, press × to delete. One undo removes it. It is saved with the project and shows in the preview and in exports.

There are six templates: title card, lower third, counting number, key phrase, building list, call-out. The agent can also write its own animation as code when you ask for motion no template covers. That code runs in a sandbox: it gets only its parameters, the time and the frame size; it cannot reach the network, storage or the editor; its clock and randomness are fixed; and it is stopped if a frame takes more than 400 ms. Only its pixels come back. If an overlay fails, its bar on the timeline turns red and says why, it draws nothing, and playback and export go on.

## Phone link

Off by default: no server, no port. To send clips from a phone on the same Wi-Fi, start it with `COBBLE_PHONE_LINK=1 COBBLE_EDITOR_ORIGIN=http://localhost:5173 pnpm --filter @openreel/phone-link start`, and in the editor's browser console run `localStorage.setItem("cobble-phone-link", "1")`, then reload. **File → Import from phone (experimental)** shows a QR code. The first phone that opens it is the only one let in. Received files wait in a list until you press **Add to project**.

## Ten follow-ups

| Ask | What should happen |
| --- | --- |
| Use the last full take of the battery line. | That attempt becomes the chosen one. The story order stays. |
| The opening line should be the camera screen, not the price. | Only the order of those lines changes, because you asked. |
| Cut the um at the start of the lens line. | That word goes, on a word boundary. The breath stays. |
| Don't drop the tripod line. | It stays, and the reply says so if it had been the only take. |
| Captions, two words at a time. | Bold white captions, never across a sentence end. |
| Put the street clip over "busy road". | It looks at frames first. If the clip is the wrong scene, it leaves the line empty. |
| Make the whole thing 1.1x. | Speed changes. One undo puts it back. |
| Undo that. | The last agent edit reverts. A take you picked by hand does not. |
| Play from the microphone line to the grip line. | That range plays in the preview. |
| Export. | The export dialog opens. The file is not saved until you confirm. |
