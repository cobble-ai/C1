// What `wrangler pages project list` says, read without Wrangler: which Pages projects this account has, and the
// address each is served at. deploy-cobble.mjs refuses to upload to a project that isn't there, because Wrangler would
// offer to create it, and a new project is not behind Cloudflare Access (prompt 22).

const strip = (text) => String(text).replace(/\u001b\[[0-9;]*m/g, "");

/** Each project as { name, domains }, from Wrangler's table (│ cobble │ cobble-390.pages.dev │ …) or its --json output. */
export function listedProjects(output) {
  const text = strip(output).trim();
  if (text.startsWith("[")) {
    try {
      return JSON.parse(text).map((row) => ({
        name: String(row["Project Name"] ?? row.name ?? ""),
        domains: String(row["Project Domains"] ?? row.domains ?? "").split(/[,\s]+/).filter(Boolean),
      })).filter((row) => row.name);
    } catch {
      // Not JSON after all: read it as a table.
    }
  }
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!/[│|]/.test(line)) continue;
    const cells = line.split(/[│|]/).map((cell) => cell.trim()).filter((cell, at, all) => !(cell === "" && (at === 0 || at === all.length - 1)));
    if (cells.length < 2 || /^project name$/i.test(cells[0]) || /^[-─┼+]+$/.test(cells[0])) continue;
    if (!/^[a-z0-9][a-z0-9-]*$/.test(cells[0])) continue;
    rows.push({ name: cells[0], domains: cells[1].split(/[,\s]+/).filter(Boolean) });
  }
  return rows;
}

/**
 * Null when `project` is one of the listed projects; otherwise why the deploy stops. A name that is one of the
 * projects' addresses (cobble-390 for cobble-390.pages.dev) gets the right name back.
 */
export function refuseProject(projects, project) {
  if (projects.some((row) => row.name === project)) return null;
  const byAddress = projects.find((row) => row.domains.some((domain) => domain.split(".")[0] === project));
  const names = projects.map((row) => row.name).join(", ") || "none";
  return [
    `There is no Cloudflare Pages project named "${project}". Nothing was uploaded.`,
    byAddress ? `"${project}" is the address of the project "${byAddress.name}". Leave COBBLE_PAGES_PROJECT unset (it defaults to cobble), or set it to ${byAddress.name}.` : `Your projects: ${names}.`,
    "A new project would not be behind Cloudflare Access, so this script never makes one.",
  ].join("\n");
}

/** The production address of a listed project, e.g. https://cobble-390.pages.dev. */
export function productionAddress(projects, project) {
  const domain = projects.find((row) => row.name === project)?.domains.find((entry) => entry.endsWith(".pages.dev"));
  return domain ? `https://${domain.replace(/^https?:\/\//, "")}` : "";
}

/** The deployment's own address in Wrangler's upload output ("Take a peek over at https://abc123.cobble-390.pages.dev"). */
export function deployedAddress(output) {
  return /https:\/\/[a-z0-9.-]+\.pages\.dev\b/i.exec(strip(output))?.[0] ?? "";
}
