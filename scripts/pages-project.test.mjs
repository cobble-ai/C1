// node --test scripts/pages-project.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { deployedAddress, listedProjects, productionAddress, refuseProject } from "./lib/pages-project.mjs";

const TABLE = `
┌──────────────┬──────────────────────────────────────┬──────────────┬───────────────────┐
│ Project Name │ Project Domains                      │ Git Provider │ Last Modified     │
├──────────────┼──────────────────────────────────────┼──────────────┼───────────────────┤
│ cobble       │ cobble-390.pages.dev                 │ No           │ 2 days ago        │
├──────────────┼──────────────────────────────────────┼──────────────┼───────────────────┤
│ other-site   │ other-site.pages.dev, example.com    │ Yes          │ 3 weeks ago       │
└──────────────┴──────────────────────────────────────┴──────────────┴───────────────────┘
`;

test("reads Wrangler's table and its JSON", () => {
  assert.deepEqual(listedProjects(TABLE), [
    { name: "cobble", domains: ["cobble-390.pages.dev"] },
    { name: "other-site", domains: ["other-site.pages.dev", "example.com"] },
  ]);
  const json = JSON.stringify([{ "Project Name": "cobble", "Project Domains": "cobble-390.pages.dev" }]);
  assert.deepEqual(listedProjects(json), [{ name: "cobble", domains: ["cobble-390.pages.dev"] }]);
  assert.deepEqual(listedProjects(""), []);
});

test("the real project passes", () => {
  assert.equal(refuseProject(listedProjects(TABLE), "cobble"), null);
});

test("the address in place of the name is refused, with the right name", () => {
  const why = refuseProject(listedProjects(TABLE), "cobble-390");
  assert.match(why, /no Cloudflare Pages project named "cobble-390"/);
  assert.match(why, /address of the project "cobble"/);
  assert.match(why, /Leave COBBLE_PAGES_PROJECT unset/);
});

test("an unknown name is refused, never created", () => {
  const why = refuseProject(listedProjects(TABLE), "cobble-new");
  assert.match(why, /Nothing was uploaded/);
  assert.match(why, /Your projects: cobble, other-site/);
  assert.match(why, /never makes one/);
  assert.match(refuseProject([], "cobble"), /Your projects: none/);
});

test("finds the addresses to print at the end", () => {
  assert.equal(productionAddress(listedProjects(TABLE), "cobble"), "https://cobble-390.pages.dev");
  assert.equal(deployedAddress("✨ Deployment complete! Take a peek over at \u001b[36mhttps://3f2a9c1b.cobble-390.pages.dev\u001b[0m"), "https://3f2a9c1b.cobble-390.pages.dev");
  assert.equal(deployedAddress("nothing"), "");
});
