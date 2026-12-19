import { appendFileSync } from "node:fs";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { MODEL_HOST_PORT } from "./model-host";

/**
 * Every host a page contacts (requests, WebSockets, workers' fetches), recorded by Playwright. Against the production
 * build served by `wrangler pages dev` (OPENREEL_E2E_PAGES_DIST), only the site itself, the model host and the bridge
 * on 127.0.0.1 may appear. COBBLE_E2E_HOSTS_OUT=<file> appends each test's list, for the report.
 */
export function recordHosts(page: Page): Set<string> {
  const hosts = new Set<string>();
  const add = (raw: string) => {
    try {
      const url = new URL(raw);
      if (url.protocol === "data:" || url.protocol === "blob:" || url.protocol === "chrome-extension:") return;
      hosts.add(`${url.protocol}//${url.host}`);
    } catch {
      // Not a URL.
    }
  };
  page.context().on("request", (request) => add(request.url()));
  page.on("websocket", (socket) => add(socket.url()));
  return hosts;
}

export function allowedHost(host: string, siteOrigin: string): boolean {
  const url = new URL(host);
  if (host === siteOrigin) return true;
  if (url.hostname === "127.0.0.1" && url.port === String(MODEL_HOST_PORT)) return true;
  // The bridge: loopback by IP, any port (tests pick free ones).
  return url.hostname === "127.0.0.1" && (url.protocol === "ws:" || url.protocol === "http:");
}

export function checkHosts(hosts: Set<string>, siteOrigin: string, info: TestInfo): void {
  const list = [...hosts].sort();
  if (process.env.COBBLE_E2E_HOSTS_OUT) appendFileSync(process.env.COBBLE_E2E_HOSTS_OUT, `${JSON.stringify({ test: info.title, hosts: list })}\n`);
  if (!process.env.OPENREEL_E2E_PAGES_DIST) return;
  expect(list.filter((host) => !allowedHost(host, siteOrigin)), `hosts other than the site, the model host and the bridge`).toEqual([]);
}
