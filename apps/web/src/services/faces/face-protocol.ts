/** What a picture looks like, small: enough to tell a cut, a dark shot and a shaking camera, never to see what it shows. */
export interface Glance {
  /** Mean brightness, 0 to 1. */
  readonly light: number;
  /** GLANCE × GLANCE brightnesses, 0 to 255. */
  readonly grid: Uint8Array;
  /** The picture's brightness summed down its columns and along its rows, 0 to 255: how far a camera moved shows in them. */
  readonly columns: Float32Array;
  readonly rows: Float32Array;
}
export const GLANCE = 24;

/** What the page and the face worker say to each other. Boxes are 0 to 1 of the footage, as the detector gives them. */
export interface FoundFace { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly score: number;
  /** How bright it is, 0 to 1, as filmed. */
  readonly light?: number }
export type FaceRequest =
  | { id: number; type: "file"; key: string; blob: Blob; image: boolean; times: number[]; glance?: boolean; faces?: boolean; picture?: boolean }
  | { id: number; type: "picture"; bitmap: ImageBitmap; time: number; glance?: boolean; faces?: boolean; picture?: boolean };
export interface FaceReply {
  id: number;
  /** One entry for each time asked for; null where the picture could not be read. */
  frames: Array<{ time: number; faces: FoundFace[] | null; glance?: Glance; picture?: ImageBitmap }>;
  /** Milliseconds: the whole request, and the detector's share of it. */
  ms: number;
  detectMs: number;
  error?: string;
}
