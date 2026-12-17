#!/usr/bin/env node
/**
 * Builds the on-device speech engine (whisper.cpp's whisper-cli, with Metal)
 * into <repo>/.cobble/engine/. Run by pnpm cobble on first start; safe to run
 * again (it does nothing when the engine is already there). Prints one line.
 *
 *   node scripts/cobble-engine.mjs           build it if missing
 *   node scripts/cobble-engine.mjs --check   say whether it is there; build nothing
 *
 * Downloads the pinned source tarball from GitHub and checks its SHA-256.
 * Needs a C/C++ compiler (Xcode command line tools on a Mac) and either cmake
 * on PATH or uv (which fetches cmake for the build only).
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const WHISPER_VERSION = "1.9.6";
export const TARBALL_URL = `https://github.com/ggml-org/whisper.cpp/archive/refs/tags/v${WHISPER_VERSION}.tar.gz`;
export const TARBALL_SHA256 = "7ab15dc88022d2425ad94dcffd8abbf1b6d7018089b4e48d6b40780738e0b445";
const CMAKE_PYPI = "cmake==4.5.1";

const root = process.env.COBBLE_ROOT || fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");
export const engineDir = (base = root) => join(base, ".cobble", "engine");
export const sourceDir = (base = root) => join(engineDir(base), `whisper.cpp-${WHISPER_VERSION}`);
export const cliPath = (base = root) => join(sourceDir(base), "build", "bin", "whisper-cli");

const has = (command, args = ["--version"]) => spawnSync(command, args, { stdio: "ignore" }).status === 0;

/** cmake on PATH, else cmake from PyPI through uv. Null when neither is here. */
export function findCmake(probe = has) {
  if (probe("cmake")) return ["cmake"];
  if (probe("uvx")) return ["uvx", "--from", CMAKE_PYPI, "cmake"];
  if (probe("uv")) return ["uv", "tool", "run", "--from", CMAKE_PYPI, "cmake"];
  return null;
}

export function findCompiler(probe = has) {
  return ["cc", "clang", "gcc"].find((name) => probe(name)) ?? null;
}

class Failure extends Error {}

function run(command, args, cwd) {
  const done = spawnSync(command[0], [...command.slice(1), ...args], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (done.status !== 0) {
    const tail = `${done.stdout ?? ""}\n${done.stderr ?? ""}`.trim().split("\n").slice(-12).join("\n");
    throw new Failure(`the build step "${[...command, ...args].slice(0, 3).join(" ")}" failed:\n${tail}`);
  }
}

async function download(url, file, sha256) {
  let response;
  try {
    response = await fetch(url, { redirect: "follow" });
  } catch {
    throw new Failure("the whisper.cpp source could not be downloaded (no connection?)");
  }
  if (!response.ok) throw new Failure(`the whisper.cpp source could not be downloaded (GitHub answered ${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const got = createHash("sha256").update(bytes).digest("hex");
  if (got !== sha256) throw new Failure(`the whisper.cpp source did not match its checksum (got ${got.slice(0, 12)}…), so it was not used`);
  writeFileSync(file, bytes);
}

export async function buildEngine({ base = root, log = () => undefined } = {}) {
  const cli = cliPath(base);
  if (existsSync(cli)) return { built: false, cli };
  const cmake = findCmake();
  const compiler = findCompiler();
  if (!compiler) throw new Failure("there is no C compiler. On a Mac run: xcode-select --install");
  if (!cmake) throw new Failure("there is no cmake. Install cmake (brew install cmake) or uv (https://docs.astral.sh/uv/)");
  const dir = engineDir(base);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const source = sourceDir(base);
  if (!existsSync(join(source, "CMakeLists.txt"))) {
    log("downloading whisper.cpp source");
    const tarball = join(dir, `whisper.cpp-${WHISPER_VERSION}.tar.gz`);
    await download(TARBALL_URL, tarball, TARBALL_SHA256);
    const unpack = join(dir, `unpack-${process.pid}`);
    rmSync(unpack, { recursive: true, force: true });
    mkdirSync(unpack);
    run(["tar"], ["-xzf", tarball, "-C", unpack], dir);
    rmSync(source, { recursive: true, force: true });
    renameSync(join(unpack, `whisper.cpp-${WHISPER_VERSION}`), source);
    rmSync(unpack, { recursive: true, force: true });
    rmSync(tarball, { force: true });
  }
  log("building whisper-cli");
  run(cmake, ["-B", "build", "-DCMAKE_BUILD_TYPE=Release", "-DBUILD_SHARED_LIBS=OFF", "-DWHISPER_BUILD_TESTS=OFF", "-DWHISPER_BUILD_SERVER=OFF", "-DGGML_METAL_EMBED_LIBRARY=ON"], source);
  run(cmake, ["--build", "build", "-j", "8", "--target", "whisper-cli"], source);
  if (!existsSync(cli)) throw new Failure("the build finished but whisper-cli is missing");
  return { built: true, cli };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const cli = cliPath();
  if (process.argv.includes("--check")) {
    console.log(existsSync(cli) ? `Speech engine: whisper.cpp ${WHISPER_VERSION} is built.` : "Speech engine: not built. Run node scripts/cobble-engine.mjs.");
    process.exit(existsSync(cli) ? 0 : 1);
  }
  const started = Date.now();
  try {
    const result = await buildEngine();
    if (result.built) console.log(`Speech engine: built whisper.cpp ${WHISPER_VERSION} in ${Math.round((Date.now() - started) / 1000)} s.`);
    else console.log(`Speech engine: whisper.cpp ${WHISPER_VERSION} is already built.`);
  } catch (error) {
    const why = error instanceof Failure ? error.message : String(error?.message ?? error);
    console.error(`Speech engine: not built, because ${why}`);
    process.exit(1);
  }
}
