// Solana addresses without @solana/kit: base58, the Ed25519 curve check and program-derived addresses through
// crypto.subtle. keys.parity.test.mjs checks every function here against @solana/kit 8.3.0.

import { frozenSet } from './constants.mjs';
import { concatBytes, utf8 } from './bytes.mjs';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export function base58Encode(b) {
  let zeros = 0;
  while (zeros < b.length && b[zeros] === 0) zeros++;
  const digits = []; // base 58, least significant first
  for (let i = zeros; i < b.length; i++) {
    let carry = b[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] * 256;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry > 0) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  let s = '1'.repeat(zeros);
  for (let i = digits.length - 1; i >= 0; i--) s += ALPHABET[digits[i]];
  return s;
}

/** The bytes of a base58 string, or null if it holds a character outside the alphabet. */
export function base58Decode(s) {
  if (typeof s !== 'string') return null;
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros++;
  const bytes = []; // base 256, least significant first
  for (let i = zeros; i < s.length; i++) {
    let carry = ALPHABET.indexOf(s[i]);
    if (carry < 0) return null;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  const out = new Uint8Array(zeros + bytes.length);
  for (let i = 0; i < bytes.length; i++) out[out.length - 1 - i] = bytes[i];
  return out;
}

/** A base58 string of 32 to 44 characters that decodes to 32 bytes, as @solana/kit's isAddress. */
export function isAddress(s) {
  return typeof s === 'string' && ADDRESS.test(s) && base58Decode(s).length === 32;
}

/** The 32 bytes of an address; throws a TypeError if `s` is not one. */
export function addressBytes(s) {
  if (!isAddress(s)) throw new TypeError('not a base58 address');
  return base58Decode(s);
}

/** The address stored at byte offset `o`; throws a RangeError if the 32 bytes are not all there. */
export function addrAt(b, o) {
  if (o < 0 || o + 32 > b.length) throw new RangeError(`no 32-byte key at offset ${o}`);
  return base58Encode(b.subarray(o, o + 32));
}

// ---------------------------------------------------------------------------------------------------------------
// Ed25519 curve check

const P = 2n ** 255n - 19n;
const D = 37095705934669439343138083508754565189542113879843219016388785533085940283555n;
const mod = (a) => ((a % P) + P) % P;

/** The Jacobi symbol (a/n) for odd n > 0. */
function jacobi(a, n) {
  a %= n;
  let t = 1;
  while (a !== 0n) {
    while ((a & 1n) === 0n) {
      a >>= 1n;
      const r = n & 7n;
      if (r === 3n || r === 5n) t = -t;
    }
    [a, n] = [n, a];
    if ((a & 3n) === 3n && (n & 3n) === 3n) t = -t;
    a %= n;
  }
  return n === 1n ? t : 0;
}

/** True if the 32 bytes decode as an Ed25519 point (so a private key can exist), exactly when @solana/kit's
 *  isOffCurveAddress is false. A compressed point is y (255 bits, not reduced mod p, as kit reads it) plus the sign
 *  of x in the top bit; x² = (y² − 1) / (d·y² + 1) must be a square mod p. The denominator is never 0 for Ed25519,
 *  so the ratio is a square exactly when the product is, and one Jacobi symbol answers it without a square root. */
export function isOnCurve(b) {
  if (!b || b.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? b[i] & 0x7f : b[i]);
  const y2 = mod(y * y);
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  if (u === 0n) return (b[31] & 0x80) === 0; // x = 0: kit refuses the sign bit ("negative zero")
  return jacobi(mod(u * v), P) === 1;
}

/** Small-order Ed25519 encodings (the same list as app/src/lib/solana.ts). They decode as curve points, but no key
 *  can sign for them, so an authority set to one of them (typically the all-zero System Program id) is burned. */
export const SMALL_ORDER = frozenSet(
  [
    '0000000000000000000000000000000000000000000000000000000000000000',
    '0100000000000000000000000000000000000000000000000000000000000000',
    'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  ].map((hex) => base58Encode(Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16)))),
);

/** 'single_key' (on the curve, so a private key exists), 'pda' (off the curve) or 'burned' (small order).
 *  Throws a TypeError if `a` is not an address. */
export function keyKind(a) {
  if (SMALL_ORDER.has(a)) return 'burned';
  return isOnCurve(addressBytes(a)) ? 'single_key' : 'pda';
}

export function kindCounts(list) {
  const counts = { single_key: 0, pda: 0, burned: 0 };
  for (const a of list) counts[keyKind(a)]++;
  return counts;
}

// ---------------------------------------------------------------------------------------------------------------
// Program-derived addresses

const MAX_SEEDS = 16;
const MAX_SEED_LENGTH = 32;

export async function sha256(b) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', b));
}

/** Seeds are Uint8Arrays or strings (UTF-8), as in @solana/kit; more than 16 seeds or a seed over 32 bytes throws. */
function seedBytes(seeds) {
  if (seeds.length > MAX_SEEDS) throw new RangeError(`at most ${MAX_SEEDS} seeds, bump included`);
  return seeds.map((seed) => {
    const bytes = typeof seed === 'string' ? utf8(seed) : seed;
    if (bytes.length > MAX_SEED_LENGTH) throw new RangeError(`a seed holds at most ${MAX_SEED_LENGTH} bytes`);
    return bytes;
  });
}

/** sha256(seeds ‖ program id ‖ "ProgramDerivedAddress") as an address, or null when the hash is on the curve (then
 *  a private key could exist for it, so the runtime refuses it as a PDA). */
export async function createProgramAddress(seeds, programId) {
  const hash = await sha256(concatBytes(...seedBytes(seeds), addressBytes(programId), utf8('ProgramDerivedAddress')));
  return isOnCurve(hash) ? null : base58Encode(hash);
}

/** The PDA of `seeds` with the highest bump that gives one, and that bump. Bumps run from 255 down to 1, as in
 *  @solana/kit and the Rust SDK's find_program_address (neither tries 0). */
export async function findProgramAddress(seeds, programId) {
  for (let bump = 255; bump > 0; bump--) {
    const pda = await createProgramAddress([...seeds, Uint8Array.of(bump)], programId);
    if (pda) return [pda, bump];
  }
  throw new Error('no bump seed gives a program-derived address');
}

/** A search for the index `i` in 0..maxIndex whose `derive(i)` equals `target`. The derived lists are kept per `key`
 *  (such as a multisig) in `cache`, which belongs to the caller's run, so later searches reuse earlier derivations.
 *  A search may pass its own highest index as a fourth argument (`max`), which replaces maxIndex for that search.
 *  Returns -1 when no index matches. */
export function derivedIndexFinder({ maxIndex, cache = new Map() }) {
  return async (key, derive, target, max = maxIndex) => {
    let list = cache.get(key);
    if (!list) cache.set(key, (list = []));
    for (let i = 0; i <= max; i++) {
      if (list[i] === undefined) list[i] = await derive(i);
      if (list[i] === target) return i;
    }
    return -1;
  };
}
