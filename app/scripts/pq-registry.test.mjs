import { describe, expect, it } from 'vitest';
import { concatBytes } from '../src/lib/authority/bytes.mjs';
import { SYSTEM_PROGRAM } from '../src/lib/authority/constants.mjs';
import { key, KEYS } from '../src/lib/authority/fixtures/vectors.mjs';
import { addressBytes, base58Encode, findProgramAddress, isAddress } from '../src/lib/authority/keys.mjs';
import { decodeRegistration, REGISTRY_PROGRAM_ID, registrationAddress, registrationOf } from './pq-registry.mjs';

// Synthetic bytes in the layout of the registry's interface/src/state.rs. No account of the registry exists to record.
const fill = (n, length) => new Uint8Array(length).fill(n);
const WALLET = KEYS.singleKey;
const PROGRAM = key(9);
const account = ({ version = 1, bump = 254, wallet = WALLET } = {}) =>
  concatBytes(Uint8Array.of(version, bump), addressBytes(wallet), fill(0xaa, 32), fill(0xbb, 16), fill(0xcc, 32));

describe('decodeRegistration', () => {
  it('reads each field at its place in the 114 bytes', () => {
    expect(account()).toHaveLength(114);
    expect(decodeRegistration(account())).toEqual({ bump: 254, wallet: WALLET, root: 'aa'.repeat(32), lockNonce: 'bb'.repeat(16), lock: 'cc'.repeat(32) });
  });

  it('refuses another length, another version, and what is no byte array', () => {
    for (const bytes of [account().subarray(0, 113), concatBytes(account(), Uint8Array.of(0)), account({ version: 0 }), account({ version: 2 }), new Uint8Array(114), null, 'x'])
      expect(decodeRegistration(bytes)).toBeNull();
  });
});

describe('registrationAddress', () => {
  it('derives ["registry", wallet] under the program', async () => {
    expect(await registrationAddress(WALLET, PROGRAM)).toBe((await findProgramAddress(['registry', addressBytes(WALLET)], PROGRAM))[0]);
  });

  it('never derives from the placeholder of 32 zero bytes, nor without a program address', async () => {
    expect(base58Encode(new Uint8Array(32))).toBe(SYSTEM_PROGRAM);
    for (const id of [SYSTEM_PROGRAM, REGISTRY_PROGRAM_ID, undefined, '', 'registry']) {
      await expect(registrationAddress(WALLET, id), String(id)).rejects.toThrow('has no program address');
      expect(() => registrationOf(WALLET, null, id), String(id)).toThrow('has no program address');
    }
  });

  it('refuses an address that has no private key, such as a vault', async () => {
    for (const address of [KEYS.pda, KEYS.burned]) await expect(registrationAddress(address, PROGRAM)).rejects.toThrow('cannot register');
  });

  it('has no program address to work with yet, or a real one', () => {
    expect(REGISTRY_PROGRAM_ID === null || (isAddress(REGISTRY_PROGRAM_ID) && REGISTRY_PROGRAM_ID !== SYSTEM_PROGRAM)).toBe(true);
  });
});

describe('registrationOf', () => {
  const at = (owner, bytes) => registrationOf(WALLET, { owner, bytes }, PROGRAM);

  it('is registered only for an account of the registry that holds this wallet', () => {
    expect(at(PROGRAM, account())).toBe('registered');
    expect(at(PROGRAM, account({ wallet: key(1) }))).toBe('not_determined');
    expect(at(PROGRAM, account({ version: 2 }))).toBe('not_determined');
    expect(at(PROGRAM, account().subarray(0, 100))).toBe('not_determined');
    expect(at(key(8), account())).toBe('not_determined');
  });

  it('is not registered without an account, or when someone only sent SOL to the address', () => {
    expect(registrationOf(WALLET, null, PROGRAM)).toBe('not_registered');
    expect(at(SYSTEM_PROGRAM, new Uint8Array(0))).toBe('not_registered');
  });
});
