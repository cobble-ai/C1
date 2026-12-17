import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildEngine, cliPath, findCmake, findCompiler, TARBALL_SHA256, TARBALL_URL } from "./cobble-engine.mjs";

const script = fileURLToPath(new URL("./cobble-engine.mjs", import.meta.url));
const run = (env, args = []) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: { ...env } });

test("pins whisper.cpp 1.9.6 by tarball and SHA-256", () => {
  assert.equal(TARBALL_URL, "https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v1.9.6.tar.gz");
  assert.equal(TARBALL_SHA256, "7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445");
});

test("uses cmake from PATH, else cmake through uv, else nothing", () => {
  assert.deepEqual(findCmake((name) => name === "cmake"), ["cmake"]);
  assert.deepEqual(findCmake((name) => name === "uvx"), ["uvx", "--from", "cmake==4.5.1", "cmake"]);
  assert.deepEqual(findCmake((name) => name === "uv"), ["uv", "tool", "run", "--from", "cmake==4.5.1", "cmake"]);
  assert.equal(findCmake(() => false), null);
  assert.equal(findCompiler((name) => name === "clang"), "clang");
  assert.equal(findCompiler(() => false), null);
});

test("does nothing when the engine is already built, and says so in one line", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "cobble-engine-"));
  try {
    const cli = cliPath(root);
    mkdirSync(path.dirname(cli), { recursive: true });
    writeFileSync(cli, "#!/bin/sh\n");
    chmodSync(cli, 0o755);
    assert.deepEqual(await buildEngine({ base: root }), { built: false, cli });
    const out = run({ ...process.env, COBBLE_ROOT: root });
    assert.equal(out.status, 0);
    assert.equal(out.stdout, "Speech engine: whisper.cpp 1.9.6 is already built.\n");
    assert.equal(run({ ...process.env, COBBLE_ROOT: root }, ["--check"]).status, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("fails in plain words, on one line, when there is no compiler or cmake", () => {
  const root = mkdtempSync(path.join(tmpdir(), "cobble-engine-"));
  try {
    const out = run({ COBBLE_ROOT: root, PATH: "/nonexistent" });
    assert.equal(out.status, 1);
    assert.equal(out.stdout, "");
    assert.match(out.stderr, /^Speech engine: not built, because there is no C compiler\. On a Mac run: xcode-select --install\n$/);
    const check = run({ COBBLE_ROOT: root, PATH: "/nonexistent" }, ["--check"]);
    assert.equal(check.status, 1);
    assert.match(check.stdout, /not built/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
