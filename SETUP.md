# Set up Cobble

Copy one of the two prompts below and paste it into your agent. It sets everything up. You need a Mac, Google Chrome, and Claude Code or Codex already signed in. It takes about two minutes.

After that, in Chrome: press **Open the sample shoot**, or drop your own clips. Then ask your agent: **Make the first cut.**

## Claude Code

```text
Set up Cobble Desktop, a video editor you can drive, on this computer. Work through these steps in order. Do not skip one. If one fails, fix the cause and run it again; if you cannot, stop and show me the error.

1. Check the tools. `node --version` must be 22 or newer (if it is not, tell me to install it from https://nodejs.org and stop). `git --version` must work. If `pnpm --version` does not work, run: npm install -g pnpm@11.7.0

2. Get Cobble and install it:
   git clone https://github.com/PeterZZZNZ/cobble-desktop.git ~/cobble-desktop
   cd ~/cobble-desktop && pnpm install
   If ~/cobble-desktop is already there, run `git pull` in it instead of cloning.

3. Start it. This returns once it is running, and it keeps running afterwards:
   cd ~/cobble-desktop && pnpm cobble --background
   It prints an address, such as http://localhost:5173/.

4. Connect yourself to it:
   claude mcp remove --scope user cobble
   claude mcp add --transport stdio --scope user cobble -- node ~/cobble-desktop/packages/agent-bridge/bin/cobble-mcp.mjs
   The first line may say there is nothing to remove. That is fine. Then `claude mcp list` must show cobble as connected.

5. Install the editing skill:
   mkdir -p ~/.claude/skills && ln -sfn ~/cobble-desktop/skill ~/.claude/skills/cobble-first-cut
   Then `head -3 ~/.claude/skills/cobble-first-cut/SKILL.md` must show the skill's name.

6. Open the address from step 3 in Google Chrome: open -a "Google Chrome" <the address>

Then tell me exactly this, and nothing else:
"Cobble is open in Chrome. Press Open the sample shoot there, or drop in your own clips. Then start a new Claude Code window and say: Make the first cut."
```

## Codex

```text
Set up Cobble Desktop, a video editor you can drive, on this computer. Work through these steps in order. Do not skip one. If one fails, fix the cause and run it again; if you cannot, stop and show me the error. These steps need network access and write to my home folder: ask me to approve them if your sandbox blocks them.

1. Check the tools. `node --version` must be 22 or newer (if it is not, tell me to install it from https://nodejs.org and stop). `git --version` must work. If `pnpm --version` does not work, run: npm install -g pnpm@11.7.0

2. Get Cobble and install it:
   git clone https://github.com/PeterZZZNZ/cobble-desktop.git ~/cobble-desktop
   cd ~/cobble-desktop && pnpm install
   If ~/cobble-desktop is already there, run `git pull` in it instead of cloning.

3. Start it. This returns once it is running, and it keeps running afterwards:
   cd ~/cobble-desktop && pnpm cobble --background
   It prints an address, such as http://localhost:5173/.

4. Connect yourself to it:
   codex mcp remove cobble
   codex mcp add cobble -- node ~/cobble-desktop/packages/agent-bridge/bin/cobble-mcp.mjs
   The first line may say there is nothing to remove. That is fine. Then `codex mcp list` must show cobble.

5. Install the editing skill:
   mkdir -p ~/.agents/skills && ln -sfn ~/cobble-desktop/skill ~/.agents/skills/cobble-first-cut
   Then `head -3 ~/.agents/skills/cobble-first-cut/SKILL.md` must show the skill's name.

6. Open the address from step 3 in Google Chrome: open -a "Google Chrome" <the address>

Then tell me exactly this, and nothing else:
"Cobble is open in Chrome. Press Open the sample shoot there, or drop in your own clips. Then start a new Codex session and say: Make the first cut."
```

## The next day

Cobble stops when the computer restarts. Start it again with:

```sh
cd ~/cobble-desktop && pnpm cobble --background
```

Open the same address. Your projects are there. They are kept in Chrome on this computer, so use the same Chrome profile, and do not clear its site data.

## Good to know

- Step 5 writes to your agent's own settings folder, so it may ask you to approve that. Say yes.
- Your own footage is transcribed on your computer. The first time, that downloads a speech model of about 1.6 GB. The sample shoot does not need it.
- Keep the Cobble tab open while your agent works. It only works in one tab at a time.
- To stop it: `pnpm cobble --stop`.
- Cobble has no account and no key. Your agent's own plan pays for the model.
