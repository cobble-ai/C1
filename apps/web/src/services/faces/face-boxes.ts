/** Boxes round faces: the whole head, the same face found twice, and how much of a face something covers. No editor code here: the worker loads it. */

/** A box from its top left corner: 0 to 1 of the footage, or pixels of the frame. */
export interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** The detector's box runs from the eyebrows to the chin. A head with its hair is this much larger, as shares of that box. */
export const FACE_PAD = { up: 0.35, down: 0.2, side: 0.15 } as const;

/** A face the detector is at least this sure of is a face. Below it, it may be: a head against a window, or a hand. */
export const SURE = 0.5;

/** The box round the whole head, hair and chin included, kept inside the footage. */
export function padFace(face: Box): Box {
  const x0 = Math.max(0, face.x - face.w * FACE_PAD.side);
  const y0 = Math.max(0, face.y - face.h * FACE_PAD.up);
  const x1 = Math.min(1, face.x + face.w * (1 + FACE_PAD.side));
  const y1 = Math.min(1, face.y + face.h * (1 + FACE_PAD.down));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** How much of the whole head is above the top of the footage: 0.15 is the hair, 0.3 is the forehead. */
export const headAbove = (face: Box): number => {
  const over = face.h * FACE_PAD.up - face.y;
  return over > 0 ? Math.min(1, over / (face.h * (1 + FACE_PAD.up + FACE_PAD.down))) : 0;
};

/** A head as facesAt gives it. `likely`: the detector was not sure. `above`: the share of it past the footage's top edge. */
export interface Head extends Box { readonly likely?: true; readonly above?: number; readonly light?: number }

export function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** How much of `face` a box covers, 0 to 1. */
export const covered = (face: Box, box: Box): number => (face.w > 0 && face.h > 0 ? overlap(face, box) / (face.w * face.h) : 0);

export const within = (box: Box, limit: Box): Box | null => {
  const x = Math.max(box.x, limit.x), y = Math.max(box.y, limit.y);
  const w = Math.min(box.x + box.w, limit.x + limit.w) - x, h = Math.min(box.y + box.h, limit.y + limit.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
};

/** The same face found twice (by both models, or in two detections) counts once: the surer one stays. */
export function sameFaceOnce<T extends Box & { score: number }>(faces: readonly T[]): T[] {
  const kept: T[] = [];
  for (const face of [...faces].sort((a, b) => b.score - a.score)) {
    if (!kept.some((other) => overlap(face, other) > 0.4 * Math.min(face.w * face.h, other.w * other.h))) kept.push(face);
  }
  return kept;
}

/** Two boxes in about the same place, of about the same size. */
const agree = (a: Box, b: Box): boolean => {
  const both = overlap(a, b);
  return both / Math.max(1e-9, a.w * a.h + b.w * b.h - both) > 0.3;
};

/**
 * The heads to believe in a clip of someone talking, sample by sample. Sure ones always. When there are none (a face
 * against a window, prompt 29), the likely ones that keep turning up in the same place: in half the samples at least.
 */
export function believed(samples: ReadonlyArray<readonly [number, readonly Head[] | null]>): Array<readonly [number, readonly Head[]]> {
  const seen = samples.flatMap(([at, heads]) => (heads?.length ? [[at, heads] as const] : []));
  const sure = seen.filter(([, heads]) => !heads[0].likely);
  if (sure.length) return sure;
  return seen.filter(([, [head]]) => seen.filter(([, [other]]) => agree(head, other)).length >= Math.max(2, samples.length / 2));
}

/** The faces on screen at one moment of the cut, in the frame's pixels. `guess`: no face was found, so one is taken to be there. */
export interface FaceMoment { readonly at: number; readonly faces: readonly Box[]; readonly guess: boolean }

/** The moment a box covers a face the most: every moment and every face counts, the worst wins. Null when there is no face at all. */
export function worstCover(moments: readonly FaceMoment[], box: Box): { cover: number; at: number; guess: boolean } | null {
  let worst: { cover: number; at: number; guess: boolean } | null = null;
  for (const moment of moments) for (const face of moment.faces) {
    const cover = covered(face, box);
    if (!worst || cover > worst.cover) worst = { cover, at: moment.at, guess: moment.guess };
  }
  return worst;
}

type Nobody = (media: { name: string; blob?: Blob | null; metadata: { duration?: number } }, time: number) => boolean;
let nobody: Nobody = () => false;
/** Somebody looked at the footage and there was no head in it: a zero in chalk that looks like one is left out. */
export const nobodyThere: Nobody = (media, time) => nobody(media, time);
export function setNobodyThere(say: Nobody): void { nobody = say; }
