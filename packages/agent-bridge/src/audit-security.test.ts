import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { request } from "node:http";
import { createConnection, createServer } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { startBridgeHttp } from "./http";
import { PairingGate } from "./pairing";
import { EditorRelay } from "./relay";

/**
 * Audit: who the companion lets in. Each assertion describes the safe behaviour,
 * so a failing test is a finding. Every server binds a port the OS picked.
 * See docs/AUDIT.md.
 */

const TOKEN = "audit-token-0123456789abcdef0123456789";

async function listen() {
  const gate = new PairingGate();
  gate.arm(TOKEN);
  const relay = new EditorRelay(gate);
  const http = await startBridgeHttp({ port: 0, gate, relay });
  return { gate, relay, http };
}

/** A raw request, so Host and Origin can be set to whatever a browser or attacker would send. */
function post(port: number, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const sent = request(
      { host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers } },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    sent.on("error", reject);
    sent.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }));
  });
}

function upgrade(port: number, headers: Record<string, string>): Promise<"accepted" | "refused"> {
  return new Promise((resolve) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/editor`, { headers });
    socket.once("open", () => {
      resolve("accepted");
      socket.close();
    });
    socket.once("error", () => resolve("refused"));
  });
}

function hello(port: number, token: string): Promise<{ reply: string; socket: WebSocket }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/editor`);
    socket.once("error", reject);
    socket.once("open", () => socket.send(JSON.stringify({ type: "hello", token })));
    socket.once("message", (data) => resolve({ reply: String(data), socket }));
  });
}

const lanAddress = () =>
  Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .find((entry) => entry.family === "IPv4" && !entry.internal)?.address;

describe("network", () => {
  it("N1 listens on loopback only: the machine's network address is refused", async () => {
    const { http } = await listen();
    try {
      expect(http.address).toBe("127.0.0.1");
      const lan = lanAddress();
      console.log(`[N1] bound ${http.address}; network address tried: ${lan ? "yes" : "none on this machine"}`);
      if (!lan) return;
      const outcome = await new Promise<string>((resolve) => {
        const socket = createConnection({ host: lan, port: http.port });
        socket.setTimeout(3_000, () => resolve("timeout"));
        socket.once("connect", () => resolve("connected"));
        socket.once("error", () => resolve("refused"));
      });
      expect(outcome).not.toBe("connected");
    } finally {
      await http.close();
    }
  });

  it("N2 /mcp refuses a foreign Origin, a null Origin and a foreign Host, even with the right token", async () => {
    const { http } = await listen();
    try {
      const auth = { authorization: `Bearer ${TOKEN}` };
      const seen = {
        foreignOrigin: await post(http.port, { ...auth, origin: "https://evil.example" }),
        nullOrigin: await post(http.port, { ...auth, origin: "null" }),
        foreignHost: await post(http.port, { ...auth, host: "rebind.evil.example" }),
        noToken: await post(http.port, {}),
        otherLocalPort: await post(http.port, { ...auth, origin: "http://localhost:3999" }),
      };
      console.log(`[N2] ${JSON.stringify(seen)}`);
      expect(seen.foreignOrigin).toBe(403);
      expect(seen.nullOrigin).toBe(403);
      expect(seen.foreignHost).toBe(403);
      expect(seen.noToken).toBe(401);
    } finally {
      await http.close();
    }
  });

  // Open finding, docs/AUDIT.md M4: expected to fail until fixed.

  it.fails("N3 the editor WebSocket refuses a foreign Origin (MCP: servers MUST validate Origin on all connections)", async () => {
    const { http } = await listen();
    try {
      expect(await upgrade(http.port, { origin: "https://evil.example" })).toBe("refused");
    } finally {
      await http.close();
    }
  });

  // Open finding, docs/AUDIT.md M4: expected to fail until fixed.

  it.fails("N4 the editor WebSocket refuses a foreign Host, which is what DNS rebinding sends", async () => {
    const { http } = await listen();
    try {
      expect(await upgrade(http.port, { host: `rebind.evil.example:${http.port}`, origin: `http://rebind.evil.example:${http.port}` })).toBe("refused");
    } finally {
      await http.close();
    }
  });
});

describe("pairing", () => {
  // Open finding, docs/AUDIT.md M6: expected to fail until fixed.
  it.fails("N5 wrong Bearer tokens are slowed or locked out", async () => {
    const { http } = await listen();
    try {
      const statuses = new Map<number, number>();
      const started = Date.now();
      for (let guess = 0; guess < 200; guess += 1) {
        const status = await post(http.port, { authorization: `Bearer wrong-guess-${guess}` });
        statuses.set(status, (statuses.get(status) ?? 0) + 1);
      }
      console.log(`[N5] 200 wrong guesses in ${Date.now() - started}ms: ${JSON.stringify([...statuses])}`);
      expect(statuses.get(401) ?? 0, "not every guess gets a fresh, immediate answer").toBeLessThan(200);
    } finally {
      await http.close();
    }
  }, 30_000);

  // Open finding, docs/AUDIT.md M6: expected to fail until fixed.

  it.fails("N6 wrong WebSocket tokens are slowed or locked out", async () => {
    const { http } = await listen();
    try {
      let answered = 0;
      const started = Date.now();
      for (let guess = 0; guess < 100; guess += 1) {
        const { reply, socket } = await hello(http.port, `wrong-guess-${guess}-padding`);
        if (reply.includes('"wrong"')) answered += 1;
        socket.terminate();
      }
      console.log(`[N6] ${answered} of 100 wrong hellos answered "wrong" in ${Date.now() - started}ms`);
      expect(answered).toBeLessThan(100);
    } finally {
      await http.close();
    }
  }, 30_000);

  // Open finding, docs/AUDIT.md M6: expected to fail until fixed.

  it.fails("N7 after a socket is refused, nothing else it already sent is considered", async () => {
    const { gate, http } = await listen();
    const claim = vi.spyOn(gate, "claim");
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${http.port}/editor`);
      await once(socket, "open");
      for (let guess = 0; guess < 20; guess += 1) socket.send(JSON.stringify({ type: "hello", token: `burst-guess-${guess}-padding` }));
      await once(socket, "close");
      console.log(`[N7] tokens checked from one refused socket: ${claim.mock.calls.length} of 20`);
      expect(claim.mock.calls.length).toBe(1);
    } finally {
      await http.close();
    }
  });

  // Open finding, docs/AUDIT.md M6: expected to fail until fixed.

  it.fails("N8 a socket that has not paired cannot make the companion take in a very large message", async () => {
    const { gate, http } = await listen();
    const claim = vi.spyOn(gate, "claim");
    try {
      const socket = new WebSocket(`ws://127.0.0.1:${http.port}/editor`);
      socket.on("error", () => undefined);
      await once(socket, "open");
      socket.send(JSON.stringify({ type: "hello", token: "x".repeat(20 * 1024 * 1024) }));
      const [code] = (await once(socket, "close")) as [number];
      console.log(`[N8] 20 MB before pairing: close code ${code}; parsed and checked: ${claim.mock.calls.length > 0}`);
      expect(code, "1009 means too big").toBe(1009);
    } finally {
      await http.close();
    }
  }, 30_000);

  // Open finding, docs/AUDIT.md M6: expected to fail until fixed.

  it.fails("N9 the token is one-time, as the companion's own message calls it", async () => {
    const gate = new PairingGate();
    gate.arm(TOKEN);
    expect(gate.claim(TOKEN)).toEqual({ ok: true });
    gate.release();
    expect(gate.claim(TOKEN).ok, "a second pairing with a used token").toBe(false);
  });

  // Open finding, docs/AUDIT.md M6: expected to fail until fixed.

  it.fails("N10 the token expires", () => {
    vi.useFakeTimers();
    try {
      const gate = new PairingGate();
      gate.arm(TOKEN);
      vi.advanceTimersByTime(30 * 24 * 60 * 60 * 1000);
      expect(gate.matches(TOKEN), "still accepted 30 days later").toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function walk(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" }).filter((name) => statSync(join(root, name)).isFile());
}

/** Run the shipped entry point with an empty HOME and TMPDIR, pair a stand-in editor, make one call with a picture. */
async function runCompanion(inspect: (run: { pid: number; home: string; temp: string; output: () => string }) => void | Promise<void>) {
  const home = mkdtempSync(join(tmpdir(), "audit-home-"));
  const temp = mkdtempSync(join(tmpdir(), "audit-tmp-"));
  const port = await freePort();
  const root = fileURLToPath(new URL("..", import.meta.url));
  const child = spawn(process.execPath, [join(root, "node_modules/tsx/dist/cli.mjs"), "src/main.ts", "--port", String(port), "--token", TOKEN], {
    cwd: root,
    env: { PATH: process.env.PATH ?? "", HOME: home, TMPDIR: temp },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  try {
    for (let attempt = 0; attempt < 100 && !output.includes("Cobble agent bridge on"); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const { reply, socket } = await hello(port, TOKEN);
    expect(reply).toContain("paired");
    socket.on("message", (data) => {
      const call = JSON.parse(String(data)) as { type: string; id: string };
      if (call.type === "call") socket.send(JSON.stringify({ type: "result", id: call.id, text: "PRIVATE-TRANSCRIPT-MARKER", images: [{ mimeType: "image/png", data: "UFJJVkFURS1GUkFNRQ==" }] }));
    });
    const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_timeline", arguments: {} } }),
    });
    expect(await response.text()).toContain("PRIVATE-TRANSCRIPT-MARKER");
    await inspect({ pid: child.pid!, home, temp, output: () => output });
    socket.close();
  } finally {
    if (child.exitCode === null) {
      const gone = once(child, "exit");
      child.stdin.end();
      await gone;
    }
    rmSync(home, { recursive: true, force: true });
    rmSync(temp, { recursive: true, force: true });
  }
}

describe("what the companion leaves behind", () => {
  it("N11 writes nothing of the project or the token to disk or to its own output", async () => {
    await runCompanion(({ pid, home, temp, output }) => {
      const written = [...walk(home).map((name) => `HOME/${name}`), ...walk(temp).map((name) => `TMPDIR/${name}`)];
      const holding = [home, temp].flatMap((root) => walk(root).map((name) => readFileSync(join(root, name), "utf8"))).filter((content) => content.includes(TOKEN) || content.includes("PRIVATE-"));
      let openForWrite: string[] = [];
      try {
        openForWrite = execFileSync("lsof", ["-a", "-p", String(pid), "-Fan"], { encoding: "utf8" })
          .split("\nf")
          .filter((block) => /\na[wu]/.test(block) && /\nn\/(?!dev\/)/.test(block));
      } catch {
        /* lsof is not available here */
      }
      console.log(`[N11] files created: ${written.length}; folders: ${[...new Set(written.map((name) => name.split("/").slice(0, 2).join("/").replace(/-\d+$/, "-<uid>")))].join(", ") || "none"}; files open for writing: ${openForWrite.length}; token in stdout/stderr: ${output().includes(TOKEN)}`);
      expect(walk(home)).toEqual([]);
      expect(written.filter((name) => !name.startsWith("TMPDIR/tsx-"))).toEqual([]);
      expect(holding).toEqual([]);
      expect(output()).not.toContain(TOKEN);
    });
  }, 30_000);

  // Open finding, docs/AUDIT.md M5: expected to fail until fixed.

  it.fails("N12 the token cannot be read from the process list when started the documented way", async () => {
    await runCompanion(({ pid }) => {
      const args = execFileSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" });
      console.log(`[N12] token visible in ps: ${args.includes(TOKEN)}`);
      expect(args.includes(TOKEN)).toBe(false);
    });
  }, 30_000);
});
