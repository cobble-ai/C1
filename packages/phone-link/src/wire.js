/** Shared by the editor and the phone page. No network. Media bytes are not stored here. */

export const CHUNK_BYTES = 64 * 1024;
export const PIPELINE = 16;

export function encodeChunk(id, offset, bytes) {
  const idBytes = new TextEncoder().encode(id);
  if (idBytes.length < 1 || idBytes.length > 200) throw new Error("bad file id");
  const payload = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const out = new Uint8Array(2 + idBytes.length + 8 + payload.byteLength);
  const view = new DataView(out.buffer);
  out[0] = 1;
  out[1] = idBytes.length;
  out.set(idBytes, 2);
  const at = 2 + idBytes.length;
  view.setUint32(at, Math.floor(offset / 4294967296));
  view.setUint32(at + 4, offset >>> 0);
  out.set(payload, at + 8);
  return out;
}

export function decodeChunk(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes[0] !== 1 || bytes.length < 12) return null;
  const idLen = bytes[1];
  const at = 2 + idLen;
  if (at + 8 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = view.getUint32(at) * 4294967296 + view.getUint32(at + 4);
  return { id: new TextDecoder().decode(bytes.subarray(2, at)), offset, bytes: bytes.subarray(at + 8) };
}

/** Append a chunk. A gap is refused and the received offset is unchanged. Overlap is ignored. */
export function acceptChunk(received, offset, bytes) {
  if (offset > received) return { ok: false, received, fresh: new Uint8Array(0) };
  if (offset + bytes.byteLength <= received) return { ok: true, received, fresh: new Uint8Array(0) };
  const skip = received - offset;
  const fresh = bytes.subarray(skip);
  return { ok: true, received: received + fresh.byteLength, fresh };
}
