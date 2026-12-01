import { currentVersion, diffVersions, versionFileName, type CutVersion, type VersionSet } from "./versions";

export interface VersionExportFile {
  name: string;
  bytes: Uint8Array;
}

export function exportVersionBundle(
  set: VersionSet,
  projectName: string,
  ids: readonly string[],
  encode: (version: CutVersion) => Uint8Array,
): VersionExportFile[] {
  const chosen = ids.map((id) => {
    const version = set.versions.find((item) => item.id === id);
    if (!version) throw new Error(`No version ${id}.`);
    return version;
  });
  const main = set.versions.find((version) => version.id === set.mainId) ?? currentVersion(set);
  const files: VersionExportFile[] = [];
  const notes: string[] = [`Versions of ${projectName}`, ""];
  chosen.forEach((version, index) => {
    const number = set.versions.findIndex((item) => item.id === version.id) + 1;
    const name = versionFileName(projectName, number, version.name);
    files.push({ name, bytes: encode(version) });
    notes.push(name);
    for (const line of diffVersions(main, version).lines) notes.push(`  ${line}`);
    notes.push("");
  });
  files.push({ name: `${projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "project"}-versions.txt`, bytes: new TextEncoder().encode(notes.join("\n")) });
  return files;
}
