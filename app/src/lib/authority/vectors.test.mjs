import { describe, expect, it } from 'vitest';
import { CORAL_MULTISIG, SQUADS_V3, SQUADS_V4, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from './constants.mjs';
import { base64ToBytes, bytesEqual, bytesToBase64, bytesToHex, concatBytes, hexToBytes, maskBytes, u16le, u32le, u32leBytes, u64le, utf8 } from './bytes.mjs';
import { decodeBuffer, decodeLoaderV4, decodeProgramAccount, decodeProgramData, LOADER_V4_KEEP, PROGRAMDATA_KEEP, upgradeableKind } from './program.mjs';
import { decodeMintBase, decodeSplMultisig, decodeTokenAccountBase, MINT_KEEP, mintAuthorityFields, splMultisigFromParsed, splMultisigSummary, tokenAccountType } from './token.mjs';
import {
  decodeSquadsV3, decodeSquadsV3Kept, decodeSquadsV4, decodeSquadsV4Kept, permissionNames, SQUADS_V3_KEEP, SQUADS_V4_KEEP, summarizeSquadsV3, summarizeSquadsV4,
} from './squads.mjs';
import { decodeCoral } from './coral.mjs';
import { decodeGovernance, governanceLoggers, SPL_GOVERNANCE } from './governance.mjs';
import { decodeStakePool, decodeStakePoolHead } from './stakePool.mjs';
import { keyKind } from './keys.mjs';
import {
  bufferBytes, coralBytes, key, KEYS, loaderV4Bytes, mintBytes, prng, programAccountBytes, programDataBytes, randomBytes, splMultisigBytes, squadsV3Bytes, squadsV4Bytes,
  tokenAccountBytes,
} from './fixtures/vectors.mjs';

const A = key(7);
const B = key(8);

describe('bytes', () => {
  it('round-trips hex and base64, including empty and odd lengths', () => {
    const next = prng(1);
    for (const n of [0, 1, 2, 3, 4, 31, 32, 33, 100, 70_000]) {
      const b = randomBytes(next, n);
      expect(hexToBytes(bytesToHex(b))).toEqual(b);
      expect(base64ToBytes(bytesToBase64(b))).toEqual(b);
    }
    expect(bytesToHex(Uint8Array.of(0, 15, 255))).toBe('000fff');
    expect(bytesToBase64(utf8('Qanary'))).toBe('UWFuYXJ5');
    expect(() => hexToBytes('abc')).toThrow();
    expect(() => hexToBytes('zz')).toThrow();
  });

  it('reads little-endian integers at an offset of a subarray', () => {
    const b = Uint8Array.of(9, 0x34, 0x12, 0x78, 0x56, 0x34, 0x12, 1, 0, 0, 0, 0, 0, 0, 0x80).subarray(1);
    expect(u16le(b, 0)).toBe(0x1234);
    expect(u32le(b, 2)).toBe(0x12345678);
    expect(u64le(b, 6)).toBe(0x8000000000000001n);
    expect(u32leBytes(0x01020304)).toEqual(Uint8Array.of(4, 3, 2, 1));
    expect(() => u64le(b, 7)).toThrow(RangeError);
  });

  it('masks every byte outside the kept ranges and keeps the length', () => {
    const b = Uint8Array.from({ length: 10 }, (_, i) => i + 1);
    expect(maskBytes(b, [[0, 2], [5, Infinity]])).toEqual(Uint8Array.of(1, 2, 0, 0, 0, 6, 7, 8, 9, 10));
    expect(maskBytes(b, [[8, 40]])).toEqual(Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 0, 9, 10));
    expect(maskBytes(b, [])).toEqual(new Uint8Array(10));
    expect(maskBytes(b.subarray(0, 3), [[-5, 2]])).toEqual(Uint8Array.of(1, 2, 0));
    expect(b[3]).toBe(4); // the input is untouched
  });

  it('compares and concatenates', () => {
    expect(bytesEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 2))).toBe(true);
    expect(bytesEqual(Uint8Array.of(1, 2), Uint8Array.of(1, 3))).toBe(false);
    expect(bytesEqual(Uint8Array.of(1), Uint8Array.of(1, 0))).toBe(false);
    expect(concatBytes(Uint8Array.of(1), new Uint8Array(0), Uint8Array.of(2, 3))).toEqual(Uint8Array.of(1, 2, 3));
  });
});

describe('upgradeable loader and loader v4', () => {
  it('reads the ProgramData address from a program account', () => {
    expect(decodeProgramAccount(programAccountBytes(A))).toEqual({ programData: A });
    expect(decodeProgramAccount(programAccountBytes(A).slice(0, 35))).toBeNull();
    expect(decodeProgramAccount(programDataBytes({ authority: A }))).toBeNull();
    expect(upgradeableKind(programAccountBytes(A))).toBe('program');
  });

  it('decodes ProgramData with and without an upgrade authority', () => {
    expect(decodeProgramData(programDataBytes({ slot: 466_443_963, authority: A }))).toEqual({ deploySlot: 466_443_963n, authority: A });
    expect(decodeProgramData(programDataBytes({ slot: 7, authority: null }))).toEqual({ deploySlot: 7n, authority: null });
    // A None is complete after the option byte.
    expect(decodeProgramData(programDataBytes({ slot: 7, authority: null, length: 13 }))).toEqual({ deploySlot: 7n, authority: null });
    expect(upgradeableKind(programDataBytes({ authority: A }))).toBe('program_data');
  });

  it('treats a truncated Some as unreadable, never as "no authority"', () => {
    const full = programDataBytes({ slot: 1, authority: A });
    for (let n = 0; n < 45; n++) expect(decodeProgramData(full.slice(0, n))).toBeNull();
  });

  it('refuses an option byte other than 0 or 1 and a tag other than 3', () => {
    expect(decodeProgramData(programDataBytes({ authority: A, option: 2 }))).toBeNull();
    const wrongTag = programDataBytes({ authority: A });
    wrongTag[0] = 2;
    expect(decodeProgramData(wrongTag)).toBeNull();
    const highTag = programDataBytes({ authority: A });
    highTag[1] = 1; // tag 0x103, not 3
    expect(decodeProgramData(highTag)).toBeNull();
  });

  it('decodes a buffer authority', () => {
    expect(decodeBuffer(bufferBytes({ authority: A }))).toEqual({ authority: A });
    expect(decodeBuffer(bufferBytes())).toEqual({ authority: null });
    expect(decodeBuffer(bufferBytes({ authority: A }).slice(0, 36))).toBeNull();
    expect(upgradeableKind(bufferBytes())).toBe('buffer');
    expect(upgradeableKind(new Uint8Array(4))).toBe('uninitialized');
    expect(upgradeableKind(Uint8Array.of(4, 0, 0, 0))).toBeNull();
  });

  it('decodes loader v4 in each status', () => {
    expect(decodeLoaderV4(loaderV4Bytes({ slot: 5, authority: A, status: 0 }))).toEqual({ deploySlot: 5n, authority: A, status: 'retracted' });
    expect(decodeLoaderV4(loaderV4Bytes({ slot: 6, authority: A, status: 1 }))).toEqual({ deploySlot: 6n, authority: A, status: 'deployed' });
    expect(decodeLoaderV4(loaderV4Bytes({ slot: 7, authority: B, status: 2 }))).toEqual({ deploySlot: 7n, authority: null, nextVersion: B, status: 'finalized' });
    expect(decodeLoaderV4(loaderV4Bytes({ slot: 8, authority: A, status: 3 }))).toEqual({ deploySlot: 8n, authority: A, status: 'unknown' });
    expect(decodeLoaderV4(loaderV4Bytes({ authority: A }).slice(0, 47))).toBeNull();
  });

  it('keeps the whole head of ProgramData and loader v4 in the fingerprint', () => {
    const pd = programDataBytes({ slot: 9, authority: A });
    expect(maskBytes(pd, PROGRAMDATA_KEEP)).toEqual(pd);
    const v4 = loaderV4Bytes({ slot: 9, authority: A });
    expect(maskBytes(v4, LOADER_V4_KEEP)).toEqual(v4);
  });
});

describe('token programs', () => {
  it('tells mints, accounts and multisigs apart by size and the Token-2022 type byte', () => {
    expect(tokenAccountType({ owner: TOKEN_PROGRAM, bytes: mintBytes() })).toBe('mint');
    expect(tokenAccountType({ owner: TOKEN_PROGRAM, bytes: new Uint8Array(82), space: 165 })).toBe('account');
    expect(tokenAccountType({ owner: TOKEN_2022_PROGRAM, bytes: splMultisigBytes({ m: 1, n: 1, signers: [A] }) })).toBe('multisig');
    expect(tokenAccountType({ owner: TOKEN_2022_PROGRAM, bytes: mintBytes({ size: 234, accountType: 1 }) })).toBe('mint');
    expect(tokenAccountType({ owner: TOKEN_2022_PROGRAM, bytes: mintBytes({ size: 234, accountType: 1 }).slice(0, 170), space: 234 })).toBe('mint');
    expect(tokenAccountType({ owner: TOKEN_2022_PROGRAM, bytes: mintBytes({ size: 182, accountType: 2 }) })).toBe('account');
    expect(tokenAccountType({ owner: TOKEN_2022_PROGRAM, bytes: mintBytes({ size: 182, accountType: 0 }) })).toBeNull();
    // An extended size needs byte 165 in the slice; legacy Token has no extensions.
    expect(tokenAccountType({ owner: TOKEN_2022_PROGRAM, bytes: mintBytes(), space: 234 })).toBeNull();
    expect(tokenAccountType({ owner: TOKEN_PROGRAM, bytes: mintBytes({ size: 234 }) })).toBeNull();
    expect(tokenAccountType({ owner: SQUADS_V4, bytes: mintBytes() })).toBeNull();
    expect(tokenAccountType()).toBeNull();
    expect(tokenAccountType(null)).toBeNull();
  });

  it('decodes the base mint with and without authorities', () => {
    const both = mintBytes({ mintAuthority: A, supply: 2n ** 64n - 1n, decimals: 6, freezeAuthority: B });
    expect(decodeMintBase(both)).toEqual({ mintAuthority: A, supply: 2n ** 64n - 1n, decimals: 6, initialized: true, freezeAuthority: B });
    expect(decodeMintBase(mintBytes({ decimals: 9 }))).toEqual({ mintAuthority: null, supply: 0n, decimals: 9, initialized: true, freezeAuthority: null });
    expect(decodeMintBase(mintBytes({ initialized: 0 }))?.initialized).toBe(false);
  });

  it('decodes the base of an extended Token-2022 mint', () => {
    const extended = mintBytes({ mintAuthority: A, supply: 5, decimals: 2, size: 300 });
    expect(extended.length).toBe(300);
    expect(decodeMintBase(extended)).toEqual({ mintAuthority: A, supply: 5n, decimals: 2, initialized: true, freezeAuthority: null });
  });

  it('refuses short mints and tags or flags other than 0 or 1', () => {
    expect(decodeMintBase(mintBytes({ mintAuthority: A }).slice(0, 81))).toBeNull();
    expect(decodeMintBase(mintBytes({ mintAuthority: A, mintTag: 2 }))).toBeNull();
    expect(decodeMintBase(mintBytes({ freezeAuthority: A, freezeTag: 256 }))).toBeNull();
    expect(decodeMintBase(mintBytes({ initialized: 2 }))).toBeNull();
  });

  it('masks the supply out of a mint fingerprint and nothing else', () => {
    const before = mintBytes({ mintAuthority: A, supply: 1, decimals: 6 });
    const minted = mintBytes({ mintAuthority: A, supply: 1_000_000, decimals: 6 });
    const handedOver = mintBytes({ mintAuthority: B, supply: 1, decimals: 6 });
    const frozenToo = mintBytes({ mintAuthority: A, supply: 1, decimals: 6, freezeAuthority: B });
    expect(maskBytes(minted, MINT_KEEP)).toEqual(maskBytes(before, MINT_KEEP));
    expect(maskBytes(handedOver, MINT_KEEP)).not.toEqual(maskBytes(before, MINT_KEEP));
    expect(maskBytes(frozenToo, MINT_KEEP)).not.toEqual(maskBytes(before, MINT_KEEP));
    expect(decodeMintBase(maskBytes(before, MINT_KEEP))).toEqual({ ...decodeMintBase(before), supply: 0n });
  });

  it('decodes the base token account with every optional field set', () => {
    const bytes = tokenAccountBytes({
      mint: A, owner: B, amount: 2n ** 64n - 1n, delegate: key(3), state: 1, isNative: 2_039_280, delegatedAmount: 5, closeAuthority: key(4),
    });
    expect(bytes).toHaveLength(165);
    expect(decodeTokenAccountBase(bytes)).toEqual({
      mint: A, owner: B, amount: 2n ** 64n - 1n, delegate: key(3), state: 'initialized', isNative: 2_039_280n, delegatedAmount: 5n, closeAuthority: key(4),
    });
  });

  it('decodes a token account without a delegate, native amount or close authority, in each state', () => {
    const none = { mint: A, owner: B, amount: 7n, delegate: null, isNative: null, delegatedAmount: 0n, closeAuthority: null };
    expect(decodeTokenAccountBase(tokenAccountBytes({ mint: A, owner: B, amount: 7 }))).toEqual({ ...none, state: 'initialized' });
    expect(decodeTokenAccountBase(tokenAccountBytes({ mint: A, owner: B, amount: 7, state: 2 }))).toEqual({ ...none, state: 'frozen' });
    expect(decodeTokenAccountBase(tokenAccountBytes({ mint: A, owner: B, amount: 7, state: 0 }))).toEqual({ ...none, state: 'uninitialized' });
    // A tag of 0 leaves whatever the slot holds unread.
    expect(decodeTokenAccountBase(tokenAccountBytes({ delegate: A, delegateTag: 0, closeAuthority: B, closeTag: 0, isNative: 9, nativeTag: 0 }))).toMatchObject({
      delegate: null, closeAuthority: null, isNative: null,
    });
  });

  it('decodes the base of an extended Token-2022 account', () => {
    const extended = tokenAccountBytes({ mint: A, owner: B, amount: 3, closeAuthority: key(5), size: 182 });
    expect(extended).toHaveLength(182);
    expect(tokenAccountType({ owner: TOKEN_2022_PROGRAM, bytes: extended })).toBe('account');
    expect(decodeTokenAccountBase(extended)).toMatchObject({ mint: A, owner: B, amount: 3n, closeAuthority: key(5), state: 'initialized' });
  });

  it('refuses a short token account, a tag other than 0 or 1 and a state above 2', () => {
    expect(decodeTokenAccountBase(tokenAccountBytes().slice(0, 164))).toBeNull();
    for (const tag of [2, 256, 2 ** 32 - 1]) {
      expect(decodeTokenAccountBase(tokenAccountBytes({ delegate: A, delegateTag: tag }))).toBeNull();
      expect(decodeTokenAccountBase(tokenAccountBytes({ isNative: 1, nativeTag: tag }))).toBeNull();
      expect(decodeTokenAccountBase(tokenAccountBytes({ closeAuthority: A, closeTag: tag }))).toBeNull();
    }
    for (const state of [3, 255]) expect(decodeTokenAccountBase(tokenAccountBytes({ state }))).toBeNull();
    for (const input of [undefined, null, [...tokenAccountBytes()], 'AAAA', {}]) expect(decodeTokenAccountBase(input)).toBeNull();
  });

  it('decodes an SPL Token multisig of 355 bytes', () => {
    const signers = [key(1), key(2), key(3), key(4)];
    expect(decodeSplMultisig(splMultisigBytes({ m: 2, n: 4, signers }))).toEqual({ m: 2, n: 4, initialized: true, signers });
    const eleven = Array.from({ length: 11 }, (_, i) => key(i + 1));
    expect(decodeSplMultisig(splMultisigBytes({ m: 11, n: 11, signers: eleven }))?.signers).toEqual(eleven);
    expect(decodeSplMultisig(new Uint8Array(355))).toEqual({ m: 0, n: 0, initialized: false, signers: [] });
  });

  it('refuses an SPL Token multisig that is short or out of its bounds', () => {
    expect(decodeSplMultisig(splMultisigBytes({ m: 1, n: 1, signers: [A] }).slice(0, 354))).toBeNull();
    expect(decodeSplMultisig(splMultisigBytes({ m: 1, n: 12, signers: [A] }))).toBeNull();
    expect(decodeSplMultisig(splMultisigBytes({ m: 0, n: 2, signers: [A, B] }))).toBeNull();
    expect(decodeSplMultisig(splMultisigBytes({ m: 3, n: 2, signers: [A, B] }))).toBeNull();
    expect(decodeSplMultisig(splMultisigBytes({ m: 1, n: 1, initialized: 2, signers: [A] }))).toBeNull();
  });

  it('applies readiness.mjs\'s rule to a jsonParsed multisig and summarizes it in its shape', () => {
    const info = { isInitialized: true, numRequiredSigners: 2, numValidSigners: 3, signers: [KEYS.singleKey, KEYS.pda, 'not an address', KEYS.burned] };
    const parsed = splMultisigFromParsed(info);
    expect(parsed).toEqual({ m: 2, signers: [KEYS.singleKey, KEYS.pda, KEYS.burned] });
    expect(splMultisigSummary(parsed)).toEqual({
      type: 'spl_token', m: 2, n: 3,
      signers: [{ address: KEYS.singleKey, kind: 'single_key' }, { address: KEYS.pda, kind: 'pda' }, { address: KEYS.burned, kind: 'burned' }],
      exposed_signers: 1, keys_alone_reach_threshold: false,
    });
    expect(splMultisigFromParsed({ ...info, isInitialized: false })).toBeNull();
    expect(splMultisigFromParsed({ ...info, numRequiredSigners: 0 })).toBeNull();
    expect(splMultisigFromParsed({ ...info, numRequiredSigners: 4 })).toBeNull();
    expect(splMultisigFromParsed({ ...info, numRequiredSigners: '2.5' })).toBeNull();
    expect(splMultisigFromParsed(null)).toBeNull();
  });

  it('lists the authority fields of a jsonParsed mint as readiness.mjs classifies them', () => {
    const info = {
      mintAuthority: A, freezeAuthority: null,
      extensions: [
        { extension: 'transferHook', state: { authority: B, programId: KEYS.pda } },
        { extension: 'tokenMetadata', state: { updateAuthority: A, symbol: 'TKN', name: 'Token', mint: KEYS.singleKey } },
        { extension: 'permanentDelegate', state: { delegate: null } },
        { extension: 'confidentialTransferMint', state: { authority: B, auditorElgamalPubkey: 'AAAA', autoApproveNewAccounts: false } },
        { extension: 'mintCloseAuthority', state: { closeAuthority: 'not an address' } },
      ],
    };
    expect(mintAuthorityFields(info)).toEqual({
      mintAuthority: A,
      freezeAuthority: null,
      extensions: [
        { name: 'transferHook', fields: [{ field: 'authority', value: B, tokenMultisig: true }], details: { programId: KEYS.pda } },
        { name: 'tokenMetadata', fields: [{ field: 'updateAuthority', value: A, tokenMultisig: false }] },
        { name: 'permanentDelegate', fields: [{ field: 'delegate', value: null }] },
        { name: 'confidentialTransferMint', fields: [{ field: 'authority', value: B, tokenMultisig: false }], details: { autoApproveNewAccounts: false } },
        { name: 'mintCloseAuthority', fields: [] },
      ],
      metadata: { symbol: 'TKN', name: 'Token' },
    });
    expect(mintAuthorityFields({})).toEqual({ mintAuthority: null, freezeAuthority: null, extensions: [] });
  });
});

describe('Squads v4', () => {
  const thirteen = Array.from({ length: 13 }, (_, i) => ({ key: key(20 + i), mask: [1, 2, 4, 3, 5, 6, 7][i % 7] }));

  it('decodes a multisig without a rent collector and with an all-zero config authority', () => {
    const bytes = squadsV4Bytes({ createKey: A, threshold: 2, timeLock: 3600, transactionIndex: 41, staleTransactionIndex: 40, bump: 254, members: thirteen.slice(0, 3) });
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes })).toEqual({
      createKey: A, configAuthority: null, threshold: 2, timeLockSeconds: 3600, transactionIndex: 41n, staleTransactionIndex: 40n,
      rentCollector: null, bump: 254, members: thirteen.slice(0, 3),
    });
  });

  it('decodes a rent collector and a config authority', () => {
    const d = decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ configAuthority: B, rentCollector: A, members: [{ key: key(3), mask: 7 }] }) });
    expect(d).toMatchObject({ configAuthority: B, rentCollector: A, members: [{ key: key(3), mask: 7 }] });
  });

  it('decodes 0, 1 and 13 members with every mask', () => {
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ members: [] }) })?.members).toEqual([]);
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ members: [{ key: A, mask: 7 }] }) })?.members).toEqual([{ key: A, mask: 7 }]);
    const d = decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold: 3, rentCollector: B, members: thirteen }) });
    expect(d?.members).toEqual(thirteen);
    expect(summarizeSquadsV4(d)).toEqual({
      threshold: 3, time_lock_seconds: 0, members: 13, voters: thirteen.filter((m) => m.mask & 2).length,
      member_kinds: countKinds(thirteen.map((m) => m.key)), config_authority: null,
    });
    expect(thirteen.map((m) => permissionNames(m.mask).join('+')).slice(0, 7)).toEqual(['initiate', 'vote', 'execute', 'initiate+vote', 'initiate+execute', 'vote+execute', 'initiate+vote+execute']);
  });

  it('summarizes the config authority with its key kind', () => {
    const d = decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ configAuthority: KEYS.pda, members: [{ key: KEYS.singleKey, mask: 7 }] }) });
    expect(summarizeSquadsV4(d).config_authority).toEqual({ address: KEYS.pda, kind: 'pda' });
    expect(summarizeSquadsV4(d).member_kinds).toEqual({ single_key: 1, pda: 0, burned: 0 });
  });

  it('refuses another owner, a Coral account and a wrong discriminator', () => {
    const coral = coralBytes({ owners: thirteen.map((m) => m.key), threshold: 6 });
    expect(decodeSquadsV4({ owner: CORAL_MULTISIG, bytes: coral })).toBeNull();
    expect(() => decodeSquadsV4({ owner: SQUADS_V4, bytes: coral })).not.toThrow();
    expect(decodeSquadsV4({ owner: SQUADS_V3, bytes: squadsV4Bytes() })).toBeNull();
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ disc: '0000000000000000' }) })).toBeNull();
    expect(decodeSquadsV4({ owner: SQUADS_V4 })).toBeNull();
    expect(decodeSquadsV4()).toBeNull();
    expect(decodeSquadsV4(null)).toBeNull();
    expect(decodeSquadsV3(null)).toBeNull();
  });

  it('refuses a rent collector tag other than 0 or 1 and a member vector past the end', () => {
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ rentTag: 2 }) })).toBeNull();
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ members: [{ key: A, mask: 7 }], count: 2 }) })).toBeNull();
    expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: squadsV4Bytes({ count: 0xffffffff }) })).toBeNull();
    const full = squadsV4Bytes({ rentCollector: A, members: thirteen });
    for (let n = 0; n < full.length; n++) expect(decodeSquadsV4({ owner: SQUADS_V4, bytes: full.slice(0, n) })).toBeNull();
  });

  it('masks the transaction indices out of the fingerprint, which still decodes', () => {
    const base = { threshold: 2, timeLock: 60, rentCollector: A, members: thirteen.slice(0, 4) };
    const before = squadsV4Bytes({ ...base, transactionIndex: 10, staleTransactionIndex: 9 });
    const proposed = squadsV4Bytes({ ...base, transactionIndex: 11, staleTransactionIndex: 9 });
    const changed = squadsV4Bytes({ ...base, transactionIndex: 11, staleTransactionIndex: 9, threshold: 3 });
    expect(maskBytes(proposed, SQUADS_V4_KEEP)).toEqual(maskBytes(before, SQUADS_V4_KEEP));
    expect(maskBytes(changed, SQUADS_V4_KEEP)).not.toEqual(maskBytes(before, SQUADS_V4_KEEP));
    const { createKey: _c, transactionIndex: _t, staleTransactionIndex: _s, ...kept } = decodeSquadsV4({ owner: SQUADS_V4, bytes: before });
    expect(decodeSquadsV4Kept(maskBytes(before, SQUADS_V4_KEEP))).toEqual(kept);
    expect(decodeSquadsV4Kept(maskBytes(squadsV4Bytes({ rentTag: 2 }), SQUADS_V4_KEEP))).toBeNull();
    expect(decodeSquadsV4Kept(new Uint8Array(4))).toBeNull();
  });
});

describe('Squads v3', () => {
  it('decodes and summarizes in readiness.mjs\'s shape', () => {
    const keys = [KEYS.singleKey, KEYS.pda, key(3)];
    const d = decodeSquadsV3({ owner: SQUADS_V3, bytes: squadsV3Bytes({ threshold: 2, authorityIndex: 4, transactionIndex: 9, msChangeIndex: 2, bump: 250, createKey: A, keys }) });
    expect(d).toEqual({ threshold: 2, authorityIndex: 4, transactionIndex: 9, msChangeIndex: 2, bump: 250, createKey: A, allowExternalExecute: false, keys });
    expect(summarizeSquadsV3(d)).toEqual({ threshold: 2, authority_index_max: 4, members: 3, member_kinds: countKinds(keys) });
  });

  it('refuses another owner, the v4 discriminator and a key vector past the end', () => {
    expect(decodeSquadsV3({ owner: SQUADS_V4, bytes: squadsV3Bytes({ keys: [A] }) })).toBeNull();
    expect(decodeSquadsV3({ owner: SQUADS_V3, bytes: squadsV4Bytes() })).toBeNull();
    const full = squadsV3Bytes({ keys: [A, B] });
    for (let n = 0; n < full.length; n++) expect(decodeSquadsV3({ owner: SQUADS_V3, bytes: full.slice(0, n) })).toBeNull();
  });

  it('masks transaction_index out of the fingerprint and keeps every other field', () => {
    const base = { threshold: 2, authorityIndex: 3, msChangeIndex: 5, bump: 250, createKey: A, allowExternalExecute: 0, keys: [KEYS.singleKey, KEYS.pda, key(3)] };
    const before = squadsV3Bytes({ ...base, transactionIndex: 10 });
    const proposed = squadsV3Bytes({ ...base, transactionIndex: 11 });
    expect(maskBytes(proposed, SQUADS_V3_KEEP)).toEqual(maskBytes(before, SQUADS_V3_KEEP));
    const changes = [
      { threshold: 3 }, { authorityIndex: 4 }, { msChangeIndex: 11 }, { bump: 249 }, { createKey: B }, { allowExternalExecute: 1 },
      { keys: [KEYS.singleKey, KEYS.pda] }, { keys: [KEYS.singleKey, KEYS.pda, key(4)] },
    ];
    for (const change of changes) {
      const changed = squadsV3Bytes({ ...base, transactionIndex: 11, ...change });
      expect(maskBytes(changed, SQUADS_V3_KEEP), JSON.stringify(change)).not.toEqual(maskBytes(before, SQUADS_V3_KEEP));
    }
  });

  it('decodes a masked fingerprint without the transaction index', () => {
    const bytes = squadsV3Bytes({ threshold: 2, authorityIndex: 4, transactionIndex: 9, msChangeIndex: 2, bump: 250, createKey: A, allowExternalExecute: 1, keys: [A, B] });
    const { transactionIndex: _t, ...kept } = decodeSquadsV3({ owner: SQUADS_V3, bytes });
    expect(kept).toEqual({ threshold: 2, authorityIndex: 4, msChangeIndex: 2, bump: 250, createKey: A, allowExternalExecute: true, keys: [A, B] });
    expect(decodeSquadsV3Kept(maskBytes(bytes, SQUADS_V3_KEEP))).toEqual(kept);
    // The discriminator is written back before decoding, so unmasked bytes decode the same; the key vector must still fit.
    expect(decodeSquadsV3Kept(bytes)).toEqual(kept);
    const masked = maskBytes(bytes, SQUADS_V3_KEEP);
    for (let n = 0; n < masked.length; n++) expect(decodeSquadsV3Kept(masked.slice(0, n))).toBeNull();
    expect(decodeSquadsV3Kept(null)).toBeNull();
    expect(decodeSquadsV3Kept([0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });
});

describe('decoders on arbitrary input', () => {
  it('return null or a value and never throw', () => {
    const next = prng(42);
    const decoders = [
      decodeProgramAccount, decodeProgramData, decodeBuffer, decodeLoaderV4, upgradeableKind, decodeMintBase, decodeSplMultisig, decodeSquadsV4Kept, decodeSquadsV3Kept,
      (b) => decodeSquadsV4({ owner: SQUADS_V4, bytes: b }), (b) => decodeSquadsV3({ owner: SQUADS_V3, bytes: b }), (b) => decodeCoral({ owner: CORAL_MULTISIG, bytes: b }),
      (b) => tokenAccountType({ owner: TOKEN_2022_PROGRAM, bytes: b }), decodeStakePoolHead, governanceLoggers, decodeTokenAccountBase,
      (b) => decodeGovernance({ owner: SPL_GOVERNANCE, bytes: b }), (b) => decodeStakePool({ owner: 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy', bytes: b }),
    ];
    const inputs = [undefined, null, 'AAAA', [3, 0, 0, 0], {}, new Uint8Array(0)];
    for (let i = 0; i < 400; i++) {
      const b = randomBytes(next, next() % 600);
      // Valid tags and discriminators make the decoders read further into random bytes.
      if (i % 4 === 1 && b.length >= 4) b.set(u32leBytes(next() % 4), 0);
      if (i % 4 === 2 && b.length >= 8) b.set(hexToBytes(i % 8 === 2 ? 'e07479ba44a14fec' : '4676096cfed71f78'), 0);
      inputs.push(b);
    }
    for (const decode of decoders) for (const b of inputs) expect(() => decode(b)).not.toThrow();
  });
});

/** Key-kind counts of `keys`, worked out here rather than by kindCounts. */
function countKinds(keys) {
  const counts = { single_key: 0, pda: 0, burned: 0 };
  for (const k of keys) counts[keyKind(k)]++;
  return counts;
}
