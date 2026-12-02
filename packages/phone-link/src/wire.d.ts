export const CHUNK_BYTES: number;
export const PIPELINE: number;

export function encodeChunk(id: string, offset: number, bytes: Uint8Array): Uint8Array;

export function decodeChunk(buffer: ArrayBuffer | Uint8Array): { id: string; offset: number; bytes: Uint8Array } | null;

export function acceptChunk(
  received: number,
  offset: number,
  bytes: Uint8Array,
): { ok: boolean; received: number; fresh: Uint8Array };
