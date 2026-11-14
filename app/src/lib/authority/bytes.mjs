// Byte helpers on Uint8Array and DataView: hex, base64 (atob/btoa), little-endian reads and masks. They replace the
// Buffer calls of readiness.mjs, which a Worker or a browser does not have.

const HEX = /^(?:[0-9a-fA-F]{2})*$/;

/** True for a Uint8Array (a Node Buffer is one), the only input the decoders read. */
export const isBytes = (b) => b instanceof Uint8Array;

/** Bytes of an even-length hex string; throws on anything else. */
export function hexToBytes(s) {
  if (typeof s !== 'string' || !HEX.test(s)) throw new TypeError('not a hex string');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function bytesToHex(b) {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

/** Bytes of a base64 string (standard alphabet, as JSON-RPC returns account data); throws on invalid input. */
export function base64ToBytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64(b) {
  let bin = '';
  // Chunks keep String.fromCharCode below the argument-count limit of every runtime.
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function concatBytes(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export const utf8 = (s) => new TextEncoder().encode(s);

const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
/** Little-endian reads at byte offset `o`. They throw a RangeError past the end, so decoders check lengths first. */
export const u16le = (b, o) => view(b).getUint16(o, true);
export const u32le = (b, o) => view(b).getUint32(o, true);
export const u64le = (b, o) => view(b).getBigUint64(o, true);

/** The 4 little-endian bytes of an unsigned 32-bit integer (a PDA seed such as a Squads v3 authority index). */
export function u32leBytes(n) {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n, true);
  return out;
}

/** A copy of `b` of the same length in which every byte outside `keepRanges` ([start, end) pairs; end may be
 *  Infinity) is zero. Watch compares masked bytes, so counters that change on every use do not look like a change. */
export function maskBytes(b, keepRanges) {
  const out = new Uint8Array(b.length);
  for (const [start, end] of keepRanges) {
    const from = Math.max(0, start);
    const to = Math.min(b.length, end);
    if (to > from) out.set(b.subarray(from, to), from);
  }
  return out;
}
