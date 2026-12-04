import { describe, expect, it } from 'vitest';
import { CORAL_MULTISIG, SQUADS_V3, SQUADS_V4 } from './constants.mjs';
import { maskBytes } from './bytes.mjs';
import { addressBytes, createProgramAddress, findProgramAddress, keyKind } from './keys.mjs';
import { CORAL_KEEP, coralSignerFromNonce, coralSignerPda, decodeCoral, summarizeCoral } from './coral.mjs';
import { decodeSquadsV4 } from './squads.mjs';
import { coralBytes, key, KEYS, squadsV3Bytes, squadsV4Bytes } from './fixtures/vectors.mjs';

const thirteen = Array.from({ length: 13 }, (_, i) => key(40 + i));
const coral = (bytes) => decodeCoral({ owner: CORAL_MULTISIG, bytes });

describe('Coral multisig account', () => {
  it('decodes the owners, threshold, nonce and owner_set_seqno and summarizes them in readiness.mjs\'s shape', () => {
    const owners = [KEYS.singleKey, KEYS.pda, KEYS.burned];
    const d = coral(coralBytes({ owners, threshold: 2, nonce: 253, seqno: 7 }));
    expect(d).toEqual({ owners, threshold: 2, nonce: 253, ownerSetSeqno: 7 });
    expect(summarizeCoral(d)).toEqual({ threshold: 2, members: 3, member_kinds: { single_key: 1, pda: 1, burned: 1 } });
  });

  it('decodes 0, 1 and 13 owners, and a threshold above 32 bits', () => {
    expect(coral(coralBytes({ owners: [] }))).toEqual({ owners: [], threshold: 1, nonce: 255, ownerSetSeqno: 0 });
    expect(coral(coralBytes({ owners: [key(3)] }))?.owners).toEqual([key(3)]);
    const d = coral(coralBytes({ owners: thirteen, threshold: 6, seqno: 0xffffffff }));
    expect(d?.owners).toEqual(thirteen);
    expect(d?.ownerSetSeqno).toBe(0xffffffff);
    expect(summarizeCoral(d).member_kinds).toEqual(countKinds(thirteen));
    expect(coral(coralBytes({ owners: [key(3)], threshold: 2 ** 40 }))?.threshold).toBe(2 ** 40);
  });

  it('reads an account allocated for more owners as its struct', () => {
    const struct = coralBytes({ owners: thirteen, threshold: 6, nonce: 251, seqno: 1 });
    expect(coral(coralBytes({ owners: thirteen, threshold: 6, nonce: 251, seqno: 1, size: 825 }))).toEqual(coral(struct));
  });

  it('refuses Coral bytes under the Squads v4 owner, and Squads v4 bytes under the Coral owner', () => {
    const coralAccount = coralBytes({ owners: thirteen, threshold: 6 });
    expect(decodeCoral({ owner: SQUADS_V4, bytes: coralAccount })).toBeNull();
    expect(decodeCoral({ owner: SQUADS_V3, bytes: coralAccount })).toBeNull();
    const squadsAccount = squadsV4Bytes({ threshold: 2, members: thirteen.slice(0, 3).map((k) => ({ key: k, mask: 7 })) });
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsAccount })).not.toBeNull();
    expect(decodeSquadsV4({ owner: CORAL_MULTISIG, bytes: squadsAccount })).toBeNull();
    expect(decodeSquadsV4({ owner: CORAL_MULTISIG, bytes: coralAccount })).toBeNull();
    expect(decodeCoral({ owner: SQUADS_V4, bytes: squadsAccount })).toBeNull();
  });

  it('refuses another discriminator and input that is not an account', () => {
    expect(coral(coralBytes({ owners: [key(3)], disc: '0000000000000000' }))).toBeNull();
    expect(coral(squadsV3Bytes({ keys: [key(3)] }))).toBeNull();
    expect(decodeCoral({ owner: CORAL_MULTISIG })).toBeNull();
    expect(decodeCoral({ owner: CORAL_MULTISIG, bytes: [...coralBytes()] })).toBeNull();
    expect(decodeCoral()).toBeNull();
    expect(decodeCoral(null)).toBeNull();
  });

  it('refuses an owner vector past the end and bytes that end before owner_set_seqno', () => {
    expect(coral(coralBytes({ owners: [key(3)], count: 2 }))).toBeNull();
    expect(coral(coralBytes({ owners: [key(3)], count: 0xffffffff }))).toBeNull();
    const full = coralBytes({ owners: thirteen, threshold: 6, nonce: 252, seqno: 3 });
    for (let n = 0; n < full.length; n++) expect(coral(full.slice(0, n))).toBeNull();
    expect(coral(full)).not.toBeNull();
  });

  it('keeps every byte in the fingerprint, so a stored fingerprint decodes as it is', () => {
    const bytes = coralBytes({ owners: thirteen, threshold: 6, nonce: 252, seqno: 3, size: 825 });
    expect(maskBytes(bytes, CORAL_KEEP)).toEqual(bytes);
    expect(coral(maskBytes(bytes, CORAL_KEEP))).toEqual(coral(bytes));
    for (const change of [{ threshold: 5 }, { seqno: 4 }, { nonce: 251 }, { owners: thirteen.slice(1) }, { owners: [...thirteen.slice(0, 12), key(99)] }]) {
      const changed = coralBytes({ owners: thirteen, threshold: 6, nonce: 252, seqno: 3, size: 825, ...change });
      expect(maskBytes(changed, CORAL_KEEP), JSON.stringify(change)).not.toEqual(maskBytes(bytes, CORAL_KEEP));
    }
  });
});

describe('Coral signer PDA', () => {
  const ms = key(7);

  /** The first nonce below the highest bump that gives a PDA, and the first that does not. */
  async function lowerNonces(bump) {
    let valid = null;
    let invalid = null;
    for (let n = bump - 1; n >= 0 && (valid === null || invalid === null); n--) {
      const pda = await createProgramAddress([addressBytes(ms), Uint8Array.of(n)], CORAL_MULTISIG);
      if (pda && valid === null) valid = [n, pda];
      if (!pda && invalid === null) invalid = n;
    }
    return { valid, invalid };
  }

  it('coralSignerPda(ms) is findProgramAddress([multisig]), the highest bump, as readiness.mjs derives it before any read', async () => {
    const [highest] = await findProgramAddress([addressBytes(ms)], CORAL_MULTISIG);
    expect(await coralSignerPda(ms)).toBe(highest);
    expect(keyKind(highest)).toBe('pda');
    await expect(coralSignerPda('not an address')).rejects.toThrow(TypeError);
  });

  it('coralSignerFromNonce derives [multisig, nonce] with the stored nonce, which need not be the highest bump', async () => {
    const [highest, bump] = await findProgramAddress([addressBytes(ms)], CORAL_MULTISIG);
    expect(await coralSignerFromNonce(ms, bump)).toBe(highest);
    const { valid, invalid } = await lowerNonces(bump);
    expect(valid).not.toBeNull();
    expect(invalid).not.toBeNull();
    expect(await coralSignerFromNonce(ms, valid[0])).toBe(valid[1]);
    expect(valid[1]).not.toBe(highest);
    expect(valid[1]).not.toBe(await coralSignerPda(ms), 'a lower stored nonce names another signer than readiness.mjs does');
    expect(keyKind(valid[1])).toBe('pda');
    expect(await coralSignerFromNonce(ms, invalid)).toBeNull();
  });

  it('coralSignerFromNonce gives null for a nonce that is not a byte and throws for a multisig that is not an address', async () => {
    for (const nonce of [256, -1, 1.5, '253', undefined, null, 253n]) expect(await coralSignerFromNonce(ms, nonce)).toBeNull();
    await expect(coralSignerFromNonce('not an address', 255)).rejects.toThrow(TypeError);
  });
});

/** Key-kind counts of `keys`, worked out here rather than by kindCounts. */
function countKinds(keys) {
  const counts = { single_key: 0, pda: 0, burned: 0 };
  for (const k of keys) counts[keyKind(k)]++;
  return counts;
}
