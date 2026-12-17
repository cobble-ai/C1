#!/usr/bin/env node
/**
 * Would ask Claude Code, already signed in on this machine, to make a first
 * cut of the synthetic shoot. NOT TESTED: this script was not run against a
 * live editor. Start Cobble (pnpm cobble), transcribe /tmp/cobble-test-shoot/talking-head.wav,
 * then connect Claude Code once (no token: the connector reads .cobble/session.json):
 *
 *   claude mcp add --transport stdio --scope user cobble -- node <repo>/packages/agent-bridge/bin/cobble-mcp.mjs
 *
 * An older project-scoped "cobble" entry that runs `start -- --token …` overrides it and exits at once
 * (--token is refused); remove it with `claude mcp remove cobble -s local` from this folder.
 *   claude -p "Make the first cut. Follow skill/SKILL.md. The shoot is the clip on the timeline. B-roll is broll-blue-street.mp4 for the busy-road line and broll-test-pattern.mp4 for nothing, unless a frame shows the line. Report in one line."
 */
console.log("NOT TESTED. No headless first cut was run. The command is in the comment at the top of this file.");
process.exit(0);
