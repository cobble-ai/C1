import { defineConfig } from "@playwright/test";
import base from "./playwright.config";
import { GPU_ARGS } from "./e2e/env";

/**
 * Runs specs while another companion may be listening on 47321. Chrome is told
 * to resolve that port (and the phone link's 47322) to a closed one, so even a
 * spec that does not pass ?bridgePort= cannot reach it.
 *
 *   OPENREEL_E2E_PORT=<free port> npx playwright test -c playwright.audit.config.ts audit-
 */
const CLOSED = "127.0.0.1:9";
const RULES = ["127.0.0.1:47321", "localhost:47321", "127.0.0.1:47322", "localhost:47322"]
  .map((from) => `MAP ${from} ${CLOSED}`)
  .join(", ");

export default defineConfig({
  ...base,
  projects: [
    {
      name: "audit",
      testIgnore: [/fallback-.*\.spec\.ts$/, /[\\/]soak[\\/]/],
      use: { launchOptions: { args: [...GPU_ARGS, `--host-resolver-rules=${RULES}`] } },
    },
  ],
});
