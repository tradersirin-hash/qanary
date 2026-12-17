import { describe, expect, it } from 'vitest';
import { key } from './authority/fixtures/vectors.mjs';
import { signerFingerprint } from './signerFingerprint';

// Made-up addresses: 25hj…, Cktr… and cGfH…, which a locale would sort in another order than their character codes.
const SET = [16, 3, 9].map(key);

describe('signerFingerprint', () => {
  // The value is the one of:  printf '%s\n' <addresses> | LC_ALL=C sort -u | sha256sum
  it('is the SHA-256 that docs/atlas.md describes', async () => {
    expect(await signerFingerprint(SET)).toBe('41f4dfc300dc4603bee2c67369cf294ea5170190aa8e47704246e29e1c7be6f5');
  });

  it('is the same in any order and with a key listed twice', async () => {
    const value = await signerFingerprint(SET);
    expect(await signerFingerprint([...SET].reverse())).toBe(value);
    expect(await signerFingerprint([SET[1], ...SET])).toBe(value);
  });

  it('differs when a key is replaced, added or removed', async () => {
    const values = await Promise.all([SET, [...SET.slice(1), key(4)], [...SET, key(4)], SET.slice(1)].map(signerFingerprint));
    expect(new Set(values).size).toBe(values.length);
  });
});
