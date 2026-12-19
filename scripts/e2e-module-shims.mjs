#!/usr/bin/env node
// For a production e2e build (VITE_OPENREEL_E2E=1): writes a shim at <dist>/src/<path> for every app module the e2e
// specs import by source path, so `import("/src/stores/project-store.ts")` works against the built site too. Each shim
// takes the bundle's own instance from window.__cobbleE2EModule (apps/web/src/e2e-modules.ts) and re-exports its names.
//   node scripts/e2e-module-shims.mjs <dist>
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(fileURLToPath(new URL("../apps/web/", import.meta.url)));
const dist = resolve(process.argv[2] ?? join(web, "dist"));

function names(file, seen = new Set()) {
  if (seen.has(file) || !existsSync(file)) return new Set();
  seen.add(file);
  const source = readFileSync(file, "utf8");
  const out = new Set();
  for (const m of source.matchAll(/^export\s+(?:declare\s+)?(?:async\s+)?(?:function\*?|const|let|var|class|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/gm)) out.add(m[1]);
  for (const m of source.matchAll(/^export\s*\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/gm)) {
    if (/^export\s+type/.test(m[0])) continue;
    for (const part of m[1].split(",")) {
      const item = part.trim();
      if (!item || item.startsWith("type ")) continue;
      const alias = item.split(/\s+as\s+/).pop().trim();
      if (alias) out.add(alias);
    }
  }
  for (const m of source.matchAll(/^export\s+\*\s+from\s+["'](\.[^"']+)["']/gm)) {
    const base = resolve(dirname(file), m[1]);
    for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")]) {
      if (existsSync(candidate)) for (const name of names(candidate, seen)) out.add(name);
    }
  }
  if (/^export\s+default\b/m.test(source)) out.add("default");
  return out;
}

const specs = readdirSync(join(web, "e2e")).filter((f) => f.endsWith(".ts"));
const wanted = new Set();
for (const spec of specs) {
  for (const m of readFileSync(join(web, "e2e", spec), "utf8").matchAll(/import\(\s*(?:\/\*.*?\*\/\s*)?["'](\/src\/[^"']+\.tsx?)["']/g)) wanted.add(m[1]);
}
for (const path of wanted) {
  const file = join(web, path);
  const exported = [...names(file)];
  const lines = [
    `const m = await window.__cobbleE2EModule(${JSON.stringify(path)});`,
    ...exported.filter((n) => n !== "default").map((n) => `export const ${n} = m[${JSON.stringify(n)}];`),
    ...(exported.includes("default") ? ["export default m.default;"] : []),
  ];
  mkdirSync(dirname(join(dist, path)), { recursive: true });
  writeFileSync(join(dist, path), `${lines.join("\n")}\n`);
}
appendFileSync(join(dist, "_headers"), "\n/src/*\n  Content-Type: text/javascript; charset=utf-8\n");
console.log(`${wanted.size} module shims in ${join(dist, "src")}`);
