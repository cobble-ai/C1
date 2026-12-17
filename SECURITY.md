# Security

## Reporting a vulnerability

Report it privately through GitHub: on this repository, go to **Security → Report a vulnerability**. Please do not open a public issue. Include the steps to reproduce it, and say what someone could do with it. You should hear back within a week.

## What Cobble trusts

- **The companion** (`packages/agent-bridge`) listens on 127.0.0.1 only. Every route needs the pairing token, including MCP, the agent socket and speech.
  - It refuses a wrong `Host` or `Origin`.
  - It locks for a while after five wrong tokens.
  - The editor proves it holds the token with a challenge, so the token itself is never sent over the socket.
  - Only a CORS preflight goes without the token, and a preflight changes nothing.
- **Your agent's login** stays with your agent. Cobble never asks for it, stores it or forwards it.
- **Footage** stays on your device. The editor reads files you give it and never uploads them.
- **Code overlays** the agent writes run in a sandboxed iframe with no network and no access to the page. Custom code is switched off whenever its sandbox has not passed every attack test.
- **Sync** (optional, `packages/sync-server`) stores only styles, trial results and inspiration cards. It uses httpOnly cookies, CSRF tokens, rate limits and per-user checks, and you can delete your account or export your data. See [DEPLOY.md](DEPLOY.md).

## Out of scope

- Anything that needs someone to already control your computer or your browser profile.
- Your agent's own provider and its own security.
