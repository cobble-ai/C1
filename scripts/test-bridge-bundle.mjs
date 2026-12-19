#!/usr/bin/env node
// Checks the one-file bridge the way a person gets it: only cobble-bridge.mjs, alone in an empty folder, with no
// repository and no node_modules around it. No dependencies; Node's own fetch, http and net.
//
//   node scripts/test-bridge-bundle.mjs [path/to/cobble-bridge.mjs]     (builds it first when no path is given)
//
// Prints PASS / FAIL / NOT TESTED per check, and exits non-zero if anything failed.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer, connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const windows = process.platform === "win32";
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok === null ? "NOT TESTED" : ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
};

let bundle = process.argv[2] ? resolve(process.argv[2]) : null;
const work = mkdtempSync(join(tmpdir(), "cobble-bundle-test-"));
if (!bundle) {
  bundle = join(work, "build", "cobble-bridge.mjs");
  const built = spawnSync(process.execPath, [join(root, "scripts/build-bridge.mjs"), bundle], { stdio: "inherit" });
  if (built.status !== 0) {
    console.error("The build failed.");
    process.exit(1);
  }
}

// The person's folder: only the one file. A space in every path, as under "C:\Users\Ada Lovelace".
const folder = join(work, "Ada Lovelace", "Downloads");
mkdirSync(folder, { recursive: true });
const file = join(folder, "cobble-bridge.mjs");
copyFileSync(bundle, file);
const home = join(work, "Ada Lovelace", "home");
const temp = join(work, "Ada Lovelace", "temp");
mkdirSync(home, { recursive: true });
mkdirSync(temp, { recursive: true });

// A stand-in for claude, on PATH, in a folder whose name has a space.
const stubDir = join(work, "Agent Tools", "bin");
mkdirSync(stubDir, { recursive: true });
const stub = join(stubDir, windows ? "claude.cmd" : "claude");
const STUB_JS = [
  'const [a] = process.argv.slice(2);',
  'if (a === "--version") { console.log("9.9.9 (Claude Code)"); process.exit(0); }',
  'if (a === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }',
  "process.exit(2);",
  "",
].join("\n");
if (windows) {
  // A plain wrapper (not an npm shim), so the bridge has to go through cmd.exe: absolute paths, both with spaces,
  // and the arguments forwarded with %*, as wrappers do.
  const stubJs = join(stubDir, "claude stub.cjs");
  writeFileSync(stubJs, STUB_JS);
  writeFileSync(stub, `@echo off\r\n"${process.execPath}" "${stubJs}" %*\r\n`);
} else {
  writeFileSync(stub, [
    "#!/bin/sh",
    'if [ "$1" = "--version" ]; then echo "9.9.9 (Claude Code)"; exit 0; fi',
    'if [ "$1" = "auth" ]; then echo \'{"loggedIn":true}\'; exit 0; fi',
    "exit 2",
    "",
  ].join("\n"));
  chmodSync(stub, 0o755);
}

const systemPath = windows ? `${process.env.SystemRoot ?? "C:\\Windows"}\\System32` : "/usr/bin:/bin";
const baseEnv = () => {
  const env = {};
  // Only what a fresh terminal has; none of this repository's own variables.
  for (const name of ["SystemRoot", "SYSTEMROOT", "ComSpec", "COMSPEC", "PATHEXT", "WINDIR", "windir", "LANG"]) if (process.env[name] !== undefined) env[name] = process.env[name];
  env.PATH = [stubDir, systemPath].join(windows ? ";" : ":");
  env.HOME = home;
  env.USERPROFILE = home;
  env.APPDATA = join(home, "AppData", "Roaming");
  env.TMPDIR = temp;
  env.TEMP = temp;
  env.TMP = temp;
  return env;
};

function run(args, env, timeout = 30_000) {
  const result = spawnSync(process.execPath, [file, ...args], { cwd: folder, env, encoding: "utf8", timeout });
  return { code: result.status, out: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

async function freePort() {
  for (;;) {
    const port = await new Promise((done, fail) => {
      const server = createServer();
      server.once("error", fail);
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        server.close(() => done(port));
      });
    });
    if (port !== 5173 && port !== 47321) return port;
  }
}

/** A raw WebSocket upgrade: the status line the bridge answers with. */
function upgrade(port, headers) {
  return new Promise((done) => {
    const socket = connect(port, "127.0.0.1");
    let data = "";
    const finish = (line) => {
      socket.destroy();
      done(line);
    };
    socket.setTimeout(5_000, () => finish("timeout"));
    socket.on("data", (chunk) => {
      data += chunk.toString("latin1");
      if (data.includes("\r\n")) finish(data.split("\r\n")[0]);
    });
    socket.on("error", () => finish(data.split("\r\n")[0] || "closed"));
    socket.on("close", () => finish(data.split("\r\n")[0] || "closed"));
    const lines = [
      "GET /editor HTTP/1.1",
      `Host: ${headers.host ?? `127.0.0.1:${port}`}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
      "Sec-WebSocket-Version: 13",
      ...(headers.origin ? [`Origin: ${headers.origin}`] : []),
    ];
    socket.write(`${lines.join("\r\n")}\r\n\r\n`);
  });
}

/** An HTTP request with headers fetch will not let us set (Host). */
function httpStatus(port, { method = "POST", path = "/mcp", headers = {}, body = "" }) {
  return new Promise((done) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers } }, (res) => {
      res.resume();
      res.on("end", () => done(res.statusCode));
    });
    req.on("error", (error) => done(`error ${error.message}`));
    req.end(body);
  });
}

/** Lines from the connector's stdout, as MCP JSON-RPC replies. */
function mcpOverStdio(env, messages, timeout = 15_000) {
  return new Promise((done) => {
    const child = spawn(process.execPath, [file, "connector"], { cwd: folder, env, stdio: ["pipe", "pipe", "pipe"] });
    const replies = [];
    let buffer = "";
    const timer = setTimeout(() => { child.kill(); done(replies); }, timeout);
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let at;
      while ((at = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (!line) continue;
        try { replies.push(JSON.parse(line)); } catch { /* not ours */ }
        if (replies.filter((reply) => reply.id !== undefined).length >= messages.filter((message) => message.id !== undefined).length) {
          clearTimeout(timer);
          child.stdin.end();
          setTimeout(() => child.kill(), 1_000).unref();
          done(replies);
        }
      }
    });
    for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`);
  });
}

const token = randomBytes(24).toString("hex");
try {
  // 1. --check finds the stub on PATH and names it.
  {
    const { code, out } = run(["--check"], baseEnv());
    record("--check names Claude Code and the stub's path", code === 0 && out.includes("Claude Code 9.9.9 (Claude Code), ready") && out.includes(stub), `exit ${code}; ${out.trim().split(/\r?\n/).join(" | ")}`);
    record("--check prints the Node version and platform", out.includes(process.version) && out.includes(process.platform));
    const version = run(["--version"], { ...baseEnv(), COBBLE_BRIDGE_TOKEN: token });
    record("--version works and never prints a token", version.code === 0 && !version.out.includes(token) && version.out.includes("Cobble's bridge"));
  }

  // 1b. Windows: an npm shim (what `npm install -g` writes) is read, and its script started with this node.
  if (windows) {
    const npmDir = join(work, "npm global", "npm");
    mkdirSync(join(npmDir, "node_modules", "fake-claude"), { recursive: true });
    writeFileSync(join(npmDir, "node_modules", "fake-claude", "cli.js"), STUB_JS);
    writeFileSync(join(npmDir, "claude.cmd"), [
      "@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0", "",
      'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ") ELSE (", '  SET "_prog=node"', "  SET PATHEXT=%PATHEXT:;.JS;=;%", ")", "",
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\fake-claude\\cli.js" %*', "",
    ].join("\r\n"));
    const env = { ...baseEnv(), PATH: [npmDir, systemPath].join(";") };
    const { code, out } = run(["--check"], env);
    record("--check finds an npm shim and starts its script with node", code === 0 && out.includes("Claude Code 9.9.9 (Claude Code), ready") && out.includes(join(npmDir, "claude.cmd")) && out.includes(process.execPath), out.trim().split(/\r?\n/).join(" | "));
  } else {
    record("an npm .cmd shim", null, "Windows only; covered by unit tests here (cli-command.test.ts)");
  }

  // 2. No editor address: refused, in plain words.
  {
    const { code, out } = run([], { ...baseEnv(), COBBLE_BRIDGE_TOKEN: token });
    record("refuses to start without --editor-origin", code === 1 && /--editor-origin/.test(out) && /setup screen/.test(out), out.trim());
    const wild = run(["--editor-origin", "*"], { ...baseEnv(), COBBLE_BRIDGE_TOKEN: token });
    record("refuses a wildcard origin", wild.code === 1 && /wildcard/i.test(wild.out), wild.out.trim());
    const plain = run(["--editor-origin", "http://evil.example"], { ...baseEnv(), COBBLE_BRIDGE_TOKEN: token });
    record("refuses http:// for anything but localhost", plain.code === 1 && /only https/.test(plain.out), plain.out.trim());
    const flag = run(["--token", token, "--editor-origin", "https://good.example"], baseEnv());
    record("refuses --token on the command line", flag.code === 1 && /--token is not accepted/.test(flag.out) && !flag.out.includes(token));
  }

  // 4. No token: refused.
  {
    const { code, out } = run(["--editor-origin", "https://good.example", "--port", String(await freePort())], baseEnv());
    record("refuses to start without COBBLE_BRIDGE_TOKEN", code === 1 && /token/.test(out), out.trim());
  }

  // 3. Running: only the named editor, only this computer's name, only with the token.
  {
    const port = await freePort();
    const env = { ...baseEnv(), COBBLE_BRIDGE_TOKEN: token };
    const child = spawn(process.execPath, [file, "--editor-origin", "https://good.example", "--port", String(port)], { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { out += chunk; });
    const exited = new Promise((done) => child.once("exit", (code, signal) => done({ code, signal })));
    const started = Date.now();
    while (!out.includes("is running") && Date.now() - started < 20_000 && child.exitCode === null) await new Promise((r) => setTimeout(r, 50));
    record("starts and says so in plain words", out.includes("Cobble's bridge is running. Keep this window open. Go back to Cobble in your browser.") && out.includes(String(port)), out.trim().split(/\r?\n/).join(" | "));
    record("never prints the token", !out.includes(token));

    const evil = await upgrade(port, { origin: "https://evil.example" });
    record("WebSocket from https://evil.example is refused 403", /^HTTP\/1\.1 403/.test(evil), evil);
    const good = await upgrade(port, { origin: "https://good.example" });
    record("WebSocket from https://good.example is not refused by origin", /^HTTP\/1\.1 101/.test(good), good);
    const localDefault = await upgrade(port, { origin: "http://localhost:5173" });
    record("no default origin is added (http://localhost:5173 refused)", /^HTTP\/1\.1 403/.test(localDefault), localDefault);
    const badHost = await upgrade(port, { origin: "https://good.example", host: `evil.example:${port}` });
    record("WebSocket with a wrong Host is refused", /^HTTP\/1\.1 403/.test(badHost), badHost);

    const init = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "bundle-test", version: "1" } } });
    const noToken = await httpStatus(port, { headers: { origin: "https://good.example" }, body: init });
    record("HTTP MCP without the bearer token is refused 401", noToken === 401, String(noToken));
    const evilHttp = await httpStatus(port, { headers: { origin: "https://evil.example", authorization: `Bearer ${token}` }, body: init });
    record("HTTP from https://evil.example is refused 403, token or not", evilHttp === 403, String(evilHttp));
    const wrongHost = await httpStatus(port, { headers: { host: `rebind.example:${port}`, authorization: `Bearer ${token}` }, body: init });
    record("HTTP with a wrong Host header is refused 403", wrongHost === 403, String(wrongHost));
    const withToken = await httpStatus(port, { headers: { authorization: `Bearer ${token}` }, body: init });
    record("HTTP MCP with the token is answered", withToken === 200, String(withToken));

    // The agent's side: the same file, as the connector, through the session file the bridge wrote.
    const sessions = readdirSync(temp).filter((name) => name.startsWith("cobble-bridge-")).map((name) => join(temp, name, "session.json")).filter(existsSync);
    record("writes one session file in a private temp folder", sessions.length === 1, sessions.join(", "));
    if (sessions.length === 1) {
      const session = JSON.parse(readFileSync(sessions[0], "utf8"));
      record("the session file has this port", session.bridgePort === port);
      if (windows) record("the session file and its folder are this user's only", null, "Windows has no POSIX modes; the folder is in the user's own TEMP");
      else record("the session file is 0600 and its folder 0700", (statSync(sessions[0]).mode & 0o777) === 0o600 && (statSync(dirname(sessions[0])).mode & 0o777) === 0o700);
      const connectorEnv = { ...baseEnv(), COBBLE_SESSION_FILE: sessions[0] };
      const replies = await mcpOverStdio(connectorEnv, [
        { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "claude-code", version: "9.9.9" } } },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_project", arguments: {} } },
      ]);
      const tools = replies.find((reply) => reply.id === 2)?.result?.tools ?? [];
      record("`connector` speaks MCP over stdio with Cobble's tools", tools.some((tool) => tool.name === "read_project") && tools.length > 50, `${tools.length} tools`);
      const call = replies.find((reply) => reply.id === 3);
      const text = (call?.result?.content ?? []).map((part) => part.text ?? "").join(" ");
      record("a tool call reaches the bridge with the session's token (no editor open, so it says so)", Boolean(call) && !/refused the call|Cobble is not running/.test(text), text.slice(0, 120));
    }

    if (windows) {
      child.kill();
      await exited;
      record("Ctrl+C stops it and removes its temp folder", null, "Windows has no SIGINT for a child process; kill() ends it at once");
    } else {
      child.kill("SIGINT");
      const { code } = await exited;
      const left = readdirSync(temp).filter((name) => name.startsWith("cobble-bridge-"));
      record("Ctrl+C stops it cleanly and removes its temp folder", code === 0 && left.length === 0 && out.includes("stopped"), `exit ${code}, left ${left.length}`);
    }
  }

  // 5. The Node version check, the banner's own code, with a faked older version.
  {
    const text = readFileSync(file, "utf8");
    const start = text.indexOf("var __cobbleNodeMajor");
    const end = text.indexOf("\n}\n", start) + 2;
    const banner = start === -1 ? "" : text.slice(start, end);
    record("the Node check is the first statement, before any import", start !== -1 && start < text.search(/^import\s/m));
    const fake = (version) => {
      const script = `Object.defineProperty(process, "version", { value: "v${version}" }); Object.defineProperty(process, "versions", { value: { node: "${version}" } });\n${banner}\nconsole.log("went on");`;
      const result = spawnSync(process.execPath, ["-e", script], { encoding: "utf8" });
      return { code: result.status, out: `${result.stdout}${result.stderr}` };
    };
    const old = fake("20.11.1");
    record("Node 20 is told to get Node 22", old.code === 1 && old.out.includes("Cobble's bridge needs Node.js 22 or newer. You have v20.11.1. Get it from https://nodejs.org") && !old.out.includes("went on"), old.out.trim());
    const ok = fake("22.0.0");
    record("Node 22 goes on", ok.code === 0 && ok.out.includes("went on"));
    record("a real older Node", null, "no Node older than 22 on this computer; the banner's code was run with a faked version instead");
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

const failed = results.filter((result) => result.ok === false);
console.log(`\n${results.filter((r) => r.ok).length} passed, ${failed.length} failed, ${results.filter((r) => r.ok === null).length} not tested (Node ${process.version}, ${process.platform}).`);
process.exit(failed.length ? 1 : 0);
