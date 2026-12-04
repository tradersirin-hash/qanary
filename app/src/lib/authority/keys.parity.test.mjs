// keys.mjs against @solana/kit 8.3.0 (and @noble/hashes for sha256), which the engine replaces so that it runs in a
// Worker without kit's Node build. Every case is generated from a fixed seed, so a failure reproduces.
import { describe, expect, it } from 'vitest';
import {
  getAddressDecoder, getAddressEncoder, getBase58Decoder, getBase58Encoder, getProgramDerivedAddress, isAddress as kitIsAddress, isOffCurveAddress,
} from '@solana/kit';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2';
import { DISC } from './constants.mjs';
import { bytesToHex, concatBytes, hexToBytes, utf8 } from './bytes.mjs';
import {
  addressBytes, addrAt, base58Decode, base58Encode, createProgramAddress, findProgramAddress, isAddress, isOnCurve, keyKind, kindCounts, sha256, SMALL_ORDER,
} from './keys.mjs';
import { KEYS, prng, randomBytes } from './fixtures/vectors.mjs';

const addressDecoder = getAddressDecoder();
const addressEncoder = getAddressEncoder();
const base58ToBytes = getBase58Encoder();
const bytesToBase58 = getBase58Decoder();

/** kit's view of a 32-byte key: on the curve or not. */
const kitOnCurve = (b) => !isOffCurveAddress(addressDecoder.decode(b));
/** kit-based key kind, as readiness.mjs computes it today. */
const kitKind = (a) => (SMALL_ORDER.has(a) ? 'burned' : isOffCurveAddress(a) ? 'pda' : 'single_key');

/** Little-endian 32 bytes of y, with the sign bit set when `sign`. */
function encodeY(y, sign) {
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i++) b[i] = Number((y >> BigInt(8 * i)) & 0xffn);
  if (sign) b[31] |= 0x80;
  return b;
}
const P = 2n ** 255n - 19n;

describe('isOnCurve', () => {
  it('agrees with kit on 20,000 seeded random keys', () => {
    const next = prng(0x51a7e);
    let onCurve = 0;
    for (let i = 0; i < 20_000; i++) {
      const b = randomBytes(next, 32);
      const mine = isOnCurve(b);
      if (mine !== kitOnCurve(b)) throw new Error(`curve check differs from kit for ${bytesToHex(b)}`);
      if (mine) onCurve++;
    }
    // About half of all 32-byte strings decode as points.
    expect(onCurve).toBeGreaterThan(9_000);
    expect(onCurve).toBeLessThan(11_000);
  }, 120_000);

  it('agrees with kit on the 7 small-order encodings, which are points', () => {
    expect(SMALL_ORDER.size).toBe(7);
    for (const a of SMALL_ORDER) {
      expect(isOnCurve(addressBytes(a))).toBe(true);
      expect(kitOnCurve(addressBytes(a))).toBe(true);
      expect(keyKind(a)).toBe('burned');
    }
  });

  it('refuses both "negative zero" encodings (x = 0 with the sign bit), as kit does', () => {
    for (const y of [1n, P - 1n]) {
      expect(isOnCurve(encodeY(y, true))).toBe(false);
      expect(kitOnCurve(encodeY(y, true))).toBe(false);
      expect(isOnCurve(encodeY(y, false))).toBe(true);
    }
  });

  it('agrees with kit on the 19 non-canonical encodings y >= p, with and without the sign bit', () => {
    for (let k = 0n; k < 19n; k++) {
      for (const sign of [false, true]) {
        const b = encodeY(P + k, sign);
        expect(isOnCurve(b), `y = p + ${k}, sign ${sign}`).toBe(kitOnCurve(b));
      }
    }
  });

  it('gives the self-test key kinds and kit\'s on known addresses', () => {
    const known = {
      EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'single_key',
      '3gvYRKWyXRR9xKWe1ZjPhLY5ZJRN7KDB4rFZFGoJfFk2': 'pda',
      GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW: 'pda',
      AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz: 'pda',
      DDNM18i4XcRS2n2Uwh8BaYQcJhJZBz4hRjK4pyZbbq1Q: 'pda',
      '4H3XvrAPRRJuSaTZJt3XSRpEVPCPKJjWy69jDkx1VNwZ': 'single_key',
      '42XHrxUX5skic589HER817BWiJ5xvhJurrFVKjYCPwnb': 'single_key',
      '11111111111111111111111111111111': 'burned',
    };
    for (const [a, kind] of Object.entries(known)) {
      expect(keyKind(a), a).toBe(kind);
      expect(kitKind(a), a).toBe(kind);
    }
    expect(kindCounts(Object.keys(known))).toEqual({ single_key: 3, pda: 4, burned: 1 });
  });

  it('is false for anything but 32 bytes', () => {
    expect(isOnCurve(new Uint8Array(31))).toBe(false);
    expect(isOnCurve(new Uint8Array(33))).toBe(false);
    expect(isOnCurve(undefined)).toBe(false);
  });
});

describe('base58', () => {
  it('matches kit on random byte strings with leading zero bytes, both ways', () => {
    const next = prng(58);
    for (let i = 0; i < 2_000; i++) {
      const b = concatBytes(new Uint8Array(next() % 5), randomBytes(next, next() % 65));
      const s = base58Encode(b);
      expect(s).toBe(bytesToBase58.decode(b));
      expect(base58Decode(s)).toEqual(new Uint8Array(base58ToBytes.encode(s)));
    }
    for (let n = 0; n <= 40; n++) expect(base58Encode(new Uint8Array(n))).toBe('1'.repeat(n));
    expect(base58Encode(new Uint8Array(0))).toBe('');
    expect(base58Decode('')).toEqual(new Uint8Array(0));
  });

  it('round-trips 32-byte keys and matches kit\'s address codec', () => {
    const next = prng(32);
    for (let i = 0; i < 2_000; i++) {
      const b = randomBytes(next, 32);
      const a = base58Encode(b);
      expect(a).toBe(addressDecoder.decode(b));
      expect(addressBytes(a)).toEqual(new Uint8Array(addressEncoder.encode(a)));
      expect(addrAt(concatBytes(Uint8Array.of(9, 9), b), 2)).toBe(a);
    }
  });

  it('refuses characters outside the alphabet', () => {
    for (const s of ['0', 'O', 'I', 'l', '+', '/', ' ', '1111111111111111111111111111111O', 'é']) expect(base58Decode(s)).toBeNull();
    expect(base58Decode(42)).toBeNull();
  });

  it('accepts exactly what kit\'s isAddress accepts', () => {
    const next = prng(44);
    const samples = ['', '1', '11111111111111111111111111111111', '1111111111111111111111111111111', '111111111111111111111111111111111', ...Object.values(KEYS)];
    for (let i = 0; i < 2_000; i++) {
      // Lengths around the 32..44 window and byte lengths around 32.
      const b = randomBytes(next, 30 + (next() % 5));
      const s = base58Encode(b);
      samples.push(s, s.slice(1), `${s}1`, s.replace(/[1-9]/, '0'));
    }
    for (const s of samples) expect(isAddress(s), JSON.stringify(s)).toBe(kitIsAddress(s));
    expect(isAddress(null)).toBe(false);
    expect(() => addressBytes('not an address')).toThrow(TypeError);
    expect(() => addrAt(new Uint8Array(40), 9)).toThrow(RangeError);
  });
});

describe('program-derived addresses', () => {
  it('match kit\'s getProgramDerivedAddress, bump included, on seeded random seeds', async () => {
    const next = prng(255);
    for (let i = 0; i < 300; i++) {
      const programId = base58Encode(randomBytes(next, 32));
      const seeds = Array.from({ length: next() % 4 }, () => (next() % 3 === 0 ? `seed${next() % 1000}` : randomBytes(next, next() % 33)));
      const [kitPda, kitBump] = await getProgramDerivedAddress({ programAddress: programId, seeds });
      expect(await findProgramAddress(seeds, programId)).toEqual([kitPda, kitBump]);
      // Every higher bump hashes onto the curve, which createProgramAddress reports as null.
      for (let bump = 255; bump > kitBump; bump--) expect(await createProgramAddress([...seeds, Uint8Array.of(bump)], programId)).toBeNull();
      expect(await createProgramAddress([...seeds, Uint8Array.of(kitBump)], programId)).toBe(kitPda);
    }
  }, 60_000);

  it('refuses more than 16 seeds (bump included) and a seed over 32 bytes, as kit does', async () => {
    const programId = KEYS.pda;
    const fifteen = Array.from({ length: 15 }, () => 'x');
    await expect(findProgramAddress(fifteen, programId)).resolves.toHaveLength(2);
    await expect(findProgramAddress([...fifteen, 'x'], programId)).rejects.toThrow(RangeError);
    await expect(getProgramDerivedAddress({ programAddress: programId, seeds: [...fifteen, 'x'] })).rejects.toThrow();
    await expect(findProgramAddress([new Uint8Array(33)], programId)).rejects.toThrow(RangeError);
    await expect(getProgramDerivedAddress({ programAddress: programId, seeds: [new Uint8Array(33)] })).rejects.toThrow();
    await expect(findProgramAddress([new Uint8Array(32)], programId)).resolves.toHaveLength(2);
  });
});

describe('hashes', () => {
  it('sha256 through crypto.subtle matches @noble/hashes', async () => {
    const next = prng(256);
    for (const n of [0, 1, 55, 56, 64, 1000]) {
      const b = randomBytes(next, n);
      expect(await sha256(b)).toEqual(nobleSha256(b));
    }
  });

  it('the hard-coded Anchor discriminators are sha256("account:<Name>")[0..8]', () => {
    expect(DISC.squadsV4Multisig).toBe(bytesToHex(nobleSha256(utf8('account:Multisig')).subarray(0, 8)));
    expect(DISC.squadsV3Ms).toBe(bytesToHex(nobleSha256(utf8('account:Ms')).subarray(0, 8)));
    expect(hexToBytes(DISC.squadsV4Multisig)).toHaveLength(8);
  });
});
