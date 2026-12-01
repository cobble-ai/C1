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

Open http://localhost:5173. Create a horizontal project. The status bar shows **Agent bridge** and a token. Copy it.

## Connect Claude Code

In this repo, one command, using the token from the editor:

```sh
claude mcp add cobble -- pnpm --filter @openreel/agent-bridge start -- --token PASTE_THE_TOKEN
```

Restart Claude Code in this directory. `claude mcp list` should show `cobble`.

Codex, in `~/.codex/config.toml`:

```toml
[mcp_servers.cobble]
command = "pnpm"
args = ["--filter", "@openreel/agent-bridge", "start", "--", "--token", "PASTE_THE_TOKEN"]
```

The skill for Claude Code is `skill/SKILL.md`. Copy that folder into Claude's skills directory, or point a project skill at it. Codex and Cursor read `AGENTS.md` in this repo.

## Footage

Drop a talking-head clip into the media bin and add it to the timeline. Open **Takes** and press **Transcribe**. A five-minute clip took 157 seconds on an Apple M5 with the model already cached. Then ask:

> Make the first cut.

## Versions, motion, compare

Ask:

> Make three versions with different hooks.

Each version should change one thing, usually the opening line, and say which. Compare them in the Versions bar. Loop the first three seconds. Export these. You get files such as `project-v2-question-hook.mp4` and a text file of what differs. Nothing is posted.

Ask:

> Add a counting number where I say 23 users.

The overlay counts to 23 in the accent colour. The agent should look at three frames of it before it tells you it is done. Move or delete it on the timeline without opening the code.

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
