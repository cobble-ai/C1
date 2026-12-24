/**
 * The person's last finished videos, kept on this device (IndexedDB) so this cut can be played beside one (prompt 27).
 * Only an export that finished is kept, with the numbers measured from its cut then; the newest two videos, so making
 * this one again does not lose the one before it. Nothing leaves this computer.
 */
import { get, set } from "idb-keyval";
import { cutShape, type CutShape, type Project } from "@openreel/core";
import { readCut } from "../cut-review/cut-shape";

export interface KeptVideo {
  projectId: string;
  name: string;
  at: number;
  /** Absent for a file the person chose: only its length is known. */
  shape?: CutShape;
  seconds: number;
  file: Blob;
}

const KEY = "cobble-last-videos";
/** Bigger than this is not kept: a phone video at full quality is far below it. */
const MOST = 600_000_000;

export async function keepLastVideo(project: Project, file: Blob): Promise<void> {
  if (!file.type.startsWith("video/") || file.size > MOST) return;
  const cut = readCut(project);
  if (!(cut.seconds > 0)) return;
  try {
    const before = (await get<KeptVideo[]>(KEY)) ?? [];
    const kept: KeptVideo = { projectId: project.id, name: project.name, at: Date.now(), shape: cutShape(cut), seconds: cut.seconds, file: new Blob([file], { type: file.type }) };
    await set(KEY, [kept, ...before.filter((video) => video.projectId !== project.id)].slice(0, 2));
  } catch {
    // No room, or private browsing: the comparison asks for a file instead.
  }
}

/** The last finished video that is not this one. */
export async function lastVideoBefore(projectId: string): Promise<KeptVideo | null> {
  try {
    return ((await get<KeptVideo[]>(KEY)) ?? []).filter((video) => video.projectId !== projectId).sort((a, b) => b.at - a.at)[0] ?? null;
  } catch {
    return null;
  }
}
