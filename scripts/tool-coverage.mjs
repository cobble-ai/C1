#!/usr/bin/env node
/**
 * Every tool the companion offers must have a handler in the editor, and every
 * tool the editor handles must be offered. Run after any change to the editor
 * shell or the bridge: `node scripts/tool-coverage.mjs`. Exits 1 on a gap.
 */
import { readFileSync } from "node:fs";

const offered = new Set([...readFileSync("packages/agent-bridge/src/tools.ts", "utf8").matchAll(/name: "([a-z_]+)"/g)].map((m) => m[1]));
const session = readFileSync("apps/web/src/agent-bridge/session.ts", "utf8");
const handled = new Set([...session.matchAll(/tool === "([a-z_]+)"/g)].map((m) => m[1]));
// The companion answers these itself, without the editor.
const mcp = readFileSync("packages/agent-bridge/src/mcp.ts", "utf8");
for (const m of mcp.matchAll(/tool\.name === "([a-z_]+)"/g)) handled.add(m[1]);
// The relay answers these itself too (propose_plan, in Plan mode).
const relay = readFileSync("packages/agent-bridge/src/relay.ts", "utf8");
for (const m of relay.matchAll(/tool === "([a-z_]+)"\) return this\./g)) handled.add(m[1]);
const missing = [...offered].filter((name) => !handled.has(name)).sort();
const extra = [...handled].filter((name) => !offered.has(name)).sort();
console.log(`offered ${offered.size}, handled ${handled.size}`);
if (missing.length) console.log(`offered with no handler: ${missing.join(", ")}`);
if (extra.length) console.log(`handled but not offered: ${extra.join(", ")}`);
process.exit(missing.length || extra.length ? 1 : 0);
