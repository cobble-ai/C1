#!/usr/bin/env node
// What an agent starts: node <cobble>/packages/agent-bridge/bin/cobble-mcp.mjs
// Works from any folder. See src/connector.ts.
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();
const { runConnector } = await import("../src/connector.ts");
runConnector(process.env.COBBLE_SESSION_FILE ?? fileURLToPath(new URL("../../../.cobble/session.json", import.meta.url)));
