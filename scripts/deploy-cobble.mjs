#!/usr/bin/env node
// pnpm deploy:cobble — builds the hosted editor and the bridge, then uploads it to the Cloudflare Pages project
// `cobble` with your own wrangler login. You run this; nothing here logs in for you.
//
//   VITE_COBBLE_MODEL_BASE=https://<your bucket address>/models/ pnpm deploy:cobble
//   pnpm deploy:cobble --dry-run      # builds and checks, uploads nothing
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveModelBase } from "./lib/model-base.mjs";
import { deployedAddress, listedProjects, productionAddress, refuseProject } from "./lib/pages-project.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dist = join(root, "apps/web/dist");
const dryRun = process.argv.includes("--dry-run");
const project = process.env.COBBLE_PAGES_PROJECT || "cobble";
const branch = process.env.COBBLE_PAGES_BRANCH || "main";

const base = resolveModelBase(process.env.VITE_COBBLE_MODEL_BASE);
if (!base) {
  console.error("Set VITE_COBBLE_MODEL_BASE to your bucket's public address ending in /models/ (DEPLOY-WEB.md, step 2), for example:\n  VITE_COBBLE_MODEL_BASE=https://pub-xxxx.r2.dev/models/ pnpm deploy:cobble");
  process.exit(1);
}
if (process.env.VITE_OPENREEL_E2E === "1" || process.env.VITE_COBBLE_HOSTED) {
  console.error("Unset VITE_OPENREEL_E2E and VITE_COBBLE_HOSTED: they are for tests, not the real site.");
  process.exit(1);
}

const run = (command, args, env = {}) => execFileSync(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });

console.log(`Building the editor (models from ${base})…`);
run("pnpm", ["build"], { VITE_COBBLE_MODEL_BASE: base });
// After the web build: vite empties dist/.
run("pnpm", ["build:bridge"]);

for (const file of ["index.html", "_headers", "bridge/cobble-bridge.mjs", "bridge/SHA256.txt"]) {
  if (!existsSync(join(dist, file))) {
    console.error(`The build is missing ${file}.`);
    process.exit(1);
  }
}
if (!readFileSync(join(dist, "_headers"), "utf8").includes("X-Robots-Tag: noindex")) {
  console.error("dist/_headers has no noindex header.");
  process.exit(1);
}

if (dryRun) {
  console.log(`Dry run: built ${dist}. Would check that the Pages project "${project}" exists, then run: pnpm --filter @openreel/web exec wrangler pages deploy dist --project-name ${project} --branch ${branch}`);
  process.exit(0);
}
// wrangler is apps/web's own dependency, so it runs from there (your `pnpm wrangler login` session).
const wrangler = (args, capture) => spawnSync("pnpm", ["--filter", "@openreel/web", "exec", "wrangler", ...args], { cwd: root, encoding: "utf8", stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"], env: process.env });

// The project must already exist. Wrangler would offer to create a missing one, and a new project is not behind
// Cloudflare Access. COBBLE_PAGES_PROJECT is the project's name (cobble), never its address (cobble-390).
const listed = wrangler(["pages", "project", "list"], true);
if (listed.status !== 0) {
  console.error("Could not list your Cloudflare Pages projects, so nothing was uploaded. Are you logged in to Wrangler (pnpm wrangler login)?");
  process.exit(1);
}
const projects = listedProjects(listed.stdout);
const why = refuseProject(projects, project);
if (why) {
  console.error(why);
  process.exit(1);
}

const upload = wrangler(["pages", "deploy", "dist", "--project-name", project, "--branch", branch, "--commit-dirty=true"], true);
process.stdout.write(upload.stdout ?? "");
if (upload.status !== 0) process.exit(upload.status ?? 1);
const live = branch === "main" ? productionAddress(projects, project) : "";
console.log(`\nDeployed to ${deployedAddress(upload.stdout) || "(Wrangler did not print the address)"}${live ? `\nLive at ${live}` : ""}`);
console.log(`Now check it: node scripts/check-deploy.mjs ${live || "https://<your site>"}`);
