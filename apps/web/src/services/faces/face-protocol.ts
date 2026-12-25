/** What the page and the face worker say to each other. Boxes are 0 to 1 of the footage, as the detector gives them. */
export interface FoundFace { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly score: number }
export type FaceRequest =
  | { id: number; type: "file"; key: string; blob: Blob; image: boolean; times: number[] }
  | { id: number; type: "picture"; bitmap: ImageBitmap; time: number };
export interface FaceReply {
  id: number;
  /** One entry for each time asked for; null where the picture could not be read. */
  frames: Array<{ time: number; faces: FoundFace[] | null }>;
  /** Milliseconds: the whole request, and the detector's share of it. */
  ms: number;
  detectMs: number;
  error?: string;
}
