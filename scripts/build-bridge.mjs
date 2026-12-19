#!/usr/bin/env node
// Builds cobble-bridge.mjs: Cobble's whole companion in one file, for a hosted editor. No node_modules, no tsx.
//
//   pnpm build:bridge [out-file]      default: apps/web/dist/bridge/cobble-bridge.mjs, with SHA256.txt beside it
//
// The banner checks the Node version in plain old JavaScript, as the first statement of the file. The file's only
// static imports are node: built-ins that every Node since 14 has, so an older Node links it, runs the check first
// and stops there with a plain message. (The build fails if any other static import appears.)
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkgDir = join(root, "packages/agent-bridge");
// esbuild is a devDependency of the agent-bridge package; resolve it from there.
const { build } = createRequire(join(pkgDir, "package.json"))("esbuild");

const out = resolve(process.argv[2] ?? join(root, "apps/web/dist/bridge/cobble-bridge.mjs"));
const { version } = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
const playbook = readFileSync(join(root, "AGENTS.md"), "utf8");

// ES5-only, so an old Node can read and run it.
const NODE_CHECK = [
  "var __cobbleNodeMajor = Number(String(process.versions && process.versions.node || '0').split('.')[0]);",
  "if (!(__cobbleNodeMajor >= 22)) {",
  "  console.error(\"Cobble's bridge needs Node.js 22 or newer. You have \" + process.version + \". Get it from https://nodejs.org\");",
  "  process.exit(1);",
  "}",
].join("\n");

// ws optionally loads these native speed-ups; it works without them.
const EXTERNAL = ["bufferutil", "utf-8-validate"];

mkdirSync(dirname(out), { recursive: true });
const result = await build({
  entryPoints: [join(pkgDir, "src/standalone.ts")],
  outfile: out,
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  minify: false,
  legalComments: "eof",
  external: EXTERNAL,
  metafile: true,
  logLevel: "warning",
  define: {
    __COBBLE_PLAYBOOK__: JSON.stringify(playbook),
    __COBBLE_BRIDGE_VERSION__: JSON.stringify(version),
  },
  banner: {
    js: [
      "#!/usr/bin/env node",
      "// Cobble's bridge. One file; run it with Node.js 22 or newer. Licences of bundled code are at the end.",
      NODE_CHECK,
      // Bundled CommonJS (ws) calls require() for node built-ins.
      'import { createRequire as __cobbleCreateRequire } from "node:module";',
      "const require = __cobbleCreateRequire(import.meta.url);",
    ].join("\n"),
  },
});

// Nothing native or unexpected may come along.
const inputs = Object.keys(result.metafile.inputs);
const native = inputs.filter((file) => file.endsWith(".node"));
if (native.length) throw new Error(`Native modules were bundled: ${native.join(", ")}`);
const text = readFileSync(out, "utf8");
// Static imports are linked before the check runs: only old, always-present built-ins may be imported that way.
const OLD_BUILTINS = new Set(["child_process", "crypto", "events", "fs", "fs/promises", "http", "https", "module", "net", "os", "path", "process", "readline", "stream", "string_decoder", "tls", "url", "util", "zlib", "buffer", "assert", "timers", "dns", "querystring", "worker_threads", "perf_hooks", "async_hooks", "stream/promises", "util/types", "diagnostics_channel", "http2", "stream/web", "tty", "v8", "vm"]);
const imports = [...text.matchAll(/^import\s(?:[^"'();]*?\sfrom\s)?["']([^"']+)["'];?$/gm)].map((match) => match[1]);
const odd = imports.filter((specifier) => !OLD_BUILTINS.has(specifier.replace(/^node:/, "")));
if (odd.length) throw new Error(`The bundle imports something an older Node may not have, before the Node check: ${odd.join(", ")}`);
const banner = text.indexOf("__cobbleNodeMajor");
const firstImport = text.search(/^import\s/m);
if (banner === -1 || (firstImport !== -1 && firstImport < banner)) throw new Error("The Node check is not the first thing in the bundle.");

const sha = createHash("sha256").update(readFileSync(out)).digest("hex");
writeFileSync(join(dirname(out), "SHA256.txt"), `${sha}  ${basename(out)}\n`);
const packages = [...new Set(inputs.map((file) => /node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1]).filter(Boolean))].sort();
console.log(`${out}\n  ${statSync(out).size} bytes, sha256 ${sha}\n  external (optional, not bundled): ${EXTERNAL.join(", ")}\n  bundled packages: ${packages.join(", ")}`);
