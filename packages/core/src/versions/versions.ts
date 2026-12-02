/**
 * Several cuts of one project. A version stores only its edits. Media bytes
 * and transcripts stay on the project and are shared.
 */

export interface VersionClip {
  id: string;
  mediaId: string;
  track: string;
  start: number;
  duration: number;
  inPoint: number;
  outPoint: number;
  volume: number;
  speed: number;
}

export interface VersionCaption {
  id: string;
  text: string;
  start: number;
  end: number;
  style: string;
}

export interface VersionEdits {
  opening: string;
  clips: VersionClip[];
  captions: VersionCaption[];
  /** Names of B-roll clips, in timeline order. */
  broll: string[];
}

export interface CutVersion {
  id: string;
  name: string;
  edits: VersionEdits;
  undo: VersionEdits[];
  redo: VersionEdits[];
}

export interface VersionSet {
  mainId: string;
  currentId: string;
  versions: CutVersion[];
}

const clone = <T>(value: T): T => structuredClone(value);

export function emptyEdits(): VersionEdits {
  return { opening: "", clips: [], captions: [], broll: [] };
}

export function createVersionSet(edits: VersionEdits, name = "Main"): VersionSet {
  const version: CutVersion = { id: "v1", name, edits: clone(edits), undo: [], redo: [] };
  return { mainId: version.id, currentId: version.id, versions: [version] };
}

export function currentVersion(set: VersionSet): CutVersion {
  const version = set.versions.find((item) => item.id === set.currentId);
  if (!version) throw new Error("The current version is missing.");
  return version;
}

function nextId(set: VersionSet): string {
  const numbers = set.versions.map((version) => Number(version.id.slice(1))).filter((n) => Number.isFinite(n));
  return `v${Math.max(0, ...numbers) + 1}`;
}

export function forkVersion(set: VersionSet, name: string): VersionSet {
  const source = currentVersion(set);
  const version: CutVersion = { id: nextId(set), name, edits: clone(source.edits), undo: [], redo: [] };
  return { ...set, currentId: version.id, versions: [...set.versions, version] };
}

export function renameVersion(set: VersionSet, id: string, name: string): VersionSet {
  return { ...set, versions: set.versions.map((version) => version.id === id ? { ...version, name } : version) };
}

export function switchVersion(set: VersionSet, id: string): VersionSet {
  if (!set.versions.some((version) => version.id === id)) throw new Error(`No version ${id}.`);
  return { ...set, currentId: id };
}

export function deleteVersion(set: VersionSet, id: string): VersionSet {
  if (set.versions.length === 1) throw new Error("The last version stays.");
  const versions = set.versions.filter((version) => version.id !== id);
  const mainId = set.mainId === id ? versions[0].id : set.mainId;
  const currentId = set.currentId === id ? mainId : set.currentId;
  return { mainId, currentId, versions };
}

export function makeMain(set: VersionSet, id: string): VersionSet {
  if (!set.versions.some((version) => version.id === id)) throw new Error(`No version ${id}.`);
  return { ...set, mainId: id, currentId: id };
}

/** Write a version's saved cut without adding an undo step. Used when the live timeline is stored. */
export function replaceEdits(set: VersionSet, versionId: string, edits: VersionEdits): VersionSet {
  if (!set.versions.some((version) => version.id === versionId)) throw new Error(`No version ${versionId}.`);
  return {
    ...set,
    versions: set.versions.map((version) => version.id === versionId ? { ...version, edits: clone(edits) } : version),
  };
}

/** Change one version. Any other id is refused, and that version is not read or written. */
export function editVersion(set: VersionSet, versionId: string, change: (edits: VersionEdits) => VersionEdits): VersionSet {
  if (versionId !== set.currentId) {
    throw new Error(`Refused. Version ${versionId} is not the one in front. Switch to it first.`);
  }
  return {
    ...set,
    versions: set.versions.map((version) => {
      if (version.id !== versionId) return version;
      return {
        ...version,
        undo: [...version.undo, clone(version.edits)],
        redo: [],
        edits: change(clone(version.edits)),
      };
    }),
  };
}

export function undoVersion(set: VersionSet, versionId = set.currentId): VersionSet {
  return {
    ...set,
    versions: set.versions.map((version) => {
      if (version.id !== versionId || version.undo.length === 0) return version;
      const previous = version.undo[version.undo.length - 1];
      return { ...version, edits: previous, undo: version.undo.slice(0, -1), redo: [...version.redo, clone(version.edits)] };
    }),
  };
}

export function redoVersion(set: VersionSet, versionId = set.currentId): VersionSet {
  return {
    ...set,
    versions: set.versions.map((version) => {
      if (version.id !== versionId || version.redo.length === 0) return version;
      const next = version.redo[version.redo.length - 1];
      return { ...version, edits: next, redo: version.redo.slice(0, -1), undo: [...version.undo, clone(version.edits)] };
    }),
  };
}

export function versionLength(edits: VersionEdits): number {
  return edits.clips.reduce((end, clip) => Math.max(end, clip.start + clip.duration), 0);
}

export interface VersionDiff {
  opening: boolean;
  takes: boolean;
  captions: boolean;
  broll: boolean;
  length: boolean;
  lines: string[];
}

export function diffVersions(left: CutVersion, right: CutVersion): VersionDiff {
  const lines: string[] = [];
  const opening = left.edits.opening !== right.edits.opening;
  if (opening) lines.push(`Opening: “${left.edits.opening || "none"}” versus “${right.edits.opening || "none"}”.`);
  const takes = JSON.stringify(left.edits.clips.map((clip) => [clip.mediaId, clip.inPoint, clip.outPoint])) !== JSON.stringify(right.edits.clips.map((clip) => [clip.mediaId, clip.inPoint, clip.outPoint]));
  if (takes) lines.push("Takes: the source in and out points differ.");
  const captions = JSON.stringify(left.edits.captions) !== JSON.stringify(right.edits.captions);
  if (captions) lines.push("Captions differ.");
  const broll = JSON.stringify(left.edits.broll) !== JSON.stringify(right.edits.broll);
  if (broll) lines.push(`B-roll: ${left.edits.broll.join(", ") || "none"} versus ${right.edits.broll.join(", ") || "none"}.`);
  const length = versionLength(left.edits) !== versionLength(right.edits);
  if (length) lines.push(`Length: ${versionLength(left.edits)}s versus ${versionLength(right.edits)}s.`);
  if (!lines.length) lines.push("No difference in the opening, takes, captions, B-roll, or length.");
  return { opening, takes, captions, broll, length, lines };
}

export function versionFileName(project: string, index: number, name: string): string {
  const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "cut";
  return `${slug(project)}-v${index}-${slug(name)}.mp4`;
}
