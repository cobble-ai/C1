import { binsOf, type MediaBin, type MediaItem, type MediaOrganizeParams, type Project, type ProjectSettings } from "@openreel/core";

/** The library folder for files kept only for reference: never put on the timeline. */
export const REFERENCE_BIN = "Reference";

export function referenceBin(project: Project): MediaBin | undefined {
  return binsOf(project).find((bin) => bin.name === REFERENCE_BIN && !bin.parentId);
}

export function isReferenceOnly(project: Project, media: Pick<MediaItem, "binId">): boolean {
  const bin = referenceBin(project);
  return !!bin && media.binId === bin.id;
}

/** The one media/organize change that puts a file into (or takes it out of) the Reference folder. */
export function referencePlan(project: Project, mediaId: string, referenceOnly: boolean, newId: () => string): MediaOrganizeParams | null {
  const media = project.mediaLibrary.items.find((item) => item.id === mediaId);
  if (!media || isReferenceOnly(project, media) === referenceOnly) return null;
  if (!referenceOnly) return { label: "Usable again", itemPatches: { [mediaId]: { binId: null } } };
  const existing = referenceBin(project);
  const bin: MediaBin = existing ?? { id: newId(), name: REFERENCE_BIN };
  return {
    label: "Reference only",
    ...(existing ? {} : { bins: [...binsOf(project), bin] }),
    itemPatches: { [mediaId]: { binId: bin.id } },
  };
}

/** Even sizes, the long side at most 4096: what the encoder accepts. */
export function settingsPatch(
  current: Pick<ProjectSettings, "width" | "height" | "frameRate">,
  input: { width?: number; height?: number; fps?: number },
): { patch: Partial<ProjectSettings> } | { error: string } {
  const width = input.width ?? current.width;
  const height = input.height ?? current.height;
  if (width % 2 || height % 2) return { error: `Width and height must be even numbers; got ${width} × ${height}.` };
  if (Math.max(width, height) > 4096) return { error: `The long side can be at most 4096 pixels; got ${width} × ${height}.` };
  if (Math.min(width, height) < 16) return { error: `The short side must be at least 16 pixels; got ${width} × ${height}.` };
  const patch: Partial<ProjectSettings> = {};
  if (width !== current.width) Object.assign(patch, { width });
  if (height !== current.height) Object.assign(patch, { height });
  if (input.fps !== undefined && Math.abs(input.fps - current.frameRate) > 1e-6) Object.assign(patch, { frameRate: input.fps });
  return { patch };
}

/** A part of a source file: in and out points checked against the file's length. */
export function sourceRange(
  mediaDuration: number | undefined,
  sourceIn: number | undefined,
  sourceOut: number | undefined,
): { inPoint: number; outPoint: number } | { error: string } | null {
  if (sourceIn === undefined && sourceOut === undefined) return null;
  const length = mediaDuration && mediaDuration > 0 ? mediaDuration : undefined;
  const inPoint = sourceIn ?? 0;
  const outPoint = sourceOut ?? length;
  if (outPoint === undefined) return { error: "This file's length is not known yet; pass sourceOut too." };
  if (inPoint < 0) return { error: "sourceIn cannot be before the start of the file." };
  if (outPoint <= inPoint + 0.01) return { error: `sourceOut (${outPoint}s) must be after sourceIn (${inPoint}s).` };
  if (length !== undefined && outPoint > length + 0.05) {
    return { error: `The file is only ${Math.round(length * 100) / 100}s long, so it cannot run to ${outPoint}s. Check the file, or the times in the brief.` };
  }
  return { inPoint, outPoint: length !== undefined ? Math.min(outPoint, length) : outPoint };
}
