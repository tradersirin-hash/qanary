// Controller facts, derivations and keys to act, on the recorded self-test accounts and hand-built vectors.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CORAL_MULTISIG, SPL_GOVERNANCE, SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM, TOKEN_PROGRAM } from './constants.mjs';
import { base64ToBytes } from './bytes.mjs';
import { addressBytes, derivedIndexFinder, SMALL_ORDER } from './keys.mjs';
import { v3AuthorityPda, v4VaultPda } from './squads.mjs';
import { candidateAccounts, controllerOfAccount, controllerTypeOfHead, memberKeysToAct, signerAddresses, signsAs } from './classify.mjs';
import { governanceBytes, key, mintBytes, prng, randomBytes, squadsV4Bytes } from './fixtures/vectors.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/selftest-accounts.json', import.meta.url), 'utf8'));
/** A recorded account as the engine takes it: { owner, bytes, space }. */
function account(address) {
  const a = fixture.accounts[address];
  if (!a) throw new Error(`${address} is not in the recording`);
  return { owner: a.owner, bytes: base64ToBytes(a.data), space: a.space };
}

const V4_KAMINO = '6hhBGCtmg7tPWUSgp3LG6X2rsmYWAc4tNsA6G4CnfQbM';
const V4_JUPITER = '5rD6j4PWHJLdCuiR8Nc5eyRcuRNS5ZyCBXqTmWV36xHg';
const V3 = 'BnD53519LK7QM4ERBGvLedZDe1VoTPgtiBkGPWAACiMZ';
const CORAL = 'magrsHFQxkkioAy45VWnZnFBBdKVdy2ZiRoRGYT9Wed';
const POOL = 'Jito4APyf642JPZPx3hGc6WWJ8zPKtRbRs4P815Awbb';
const POOL_PROGRAM = 'SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy';
const POOL_MINT = 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn';
const FORK = 'GoVERLMGbGF8kwAwhyNgF1BQ2uyQPawHCWbnFRmLZCf';
const GOVERNANCE = '6rFUnQik5dhUsxJaxN2dKGJRD3cX8kQM3cyLD1kbaoCF';
const VAULT_0 = 'GzFgdRJXmawPhGeBsyRCDLx4jAKPsvbUqoqitzppkzkW';
const JUPITER_VAULT_0 = 'A4CcB3kdi3w4fJgAim4sdN8DvadZnN4R4PPbECQqz6j7';
const V3_AUTHORITY_1 = 'AeLmXCbPaQHGWRLr2saFsEVfmMNuKnxRAbWCT9P5twgz';
const CORAL_SIGNER = '551FBXSXdhcRDDkdcb3ThDRg84Mwe5Zs6YjJ1EEoyzBp';
const WITHDRAW = '6iQKfEyhr3bZMotVkW6beNZz5CPAkiwvgV2CTje9pVSS';
const TREASURY = 'HF7gCq7BMB6cFfhharTGGm31sqDdpmvLTgF4WEoW8y9n';
/** An Ed25519 key and a program-derived address from the app's own tests. */
const KEY = 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG';
const PDA = 'CvQZZ23qYDWF2RUpxYJ8y9K4skmuvYEEjH7fK58jtipQ';

const governanceAccount = (owner = FORK, options = {}) => ({ owner, bytes: governanceBytes(options), space: 236 });
const forkOnly = { governancePrograms: new Set([FORK]) };
const ALL = { initiate: true, vote: true, execute: true };

/** A finder that records the cache keys it is asked for. */
function recordingFinder() {
  const keys = [];
  const find = derivedIndexFinder({ maxIndex: 255 });
  return { keys, findIndex: (k, derive, target, max) => (keys.push(k), find(k, derive, target, max)) };
}

describe('controllerOfAccount', () => {
  it('reads the recorded Squads v4 multisigs with their members\' permissions', () => {
    const kamino = controllerOfAccount(V4_KAMINO, account(V4_KAMINO));
    expect(kamino).toMatchObject({ type: 'squads_v4', program: SQUADS_V4, multisig: V4_KAMINO, threshold: 5, timeLockSeconds: 86_400, configAuthority: null });
    expect(kamino.members).toHaveLength(10);
    for (const m of kamino.members) expect(m).toEqual({ address: m.address, kind: 'single_key', ...ALL });
    expect(new Set(kamino.members.map((m) => m.address)).size).toBe(10);
    expect(controllerOfAccount(V4_JUPITER, account(V4_JUPITER))).toMatchObject({ type: 'squads_v4', threshold: 6, timeLockSeconds: 43_200, configAuthority: null });
  });

  it('reads the recorded Squads v3 and Coral multisigs, whose members can all act', () => {
    const v3 = controllerOfAccount(V3, account(V3));
    expect(v3).toMatchObject({ type: 'squads_v3', program: SQUADS_V3, multisig: V3, threshold: 4, authorityIndex: 1 });
    expect(v3.members).toHaveLength(6);
    for (const m of v3.members) expect(m).toMatchObject({ kind: 'single_key', ...ALL });
    const coral = controllerOfAccount(CORAL, account(CORAL));
    expect(coral).toMatchObject({ type: 'coral', program: CORAL_MULTISIG, multisig: CORAL, threshold: 6, nonce: 253, ownerSetSeqno: 1 });
    expect(coral.members).toHaveLength(13);
    for (const m of coral.members) expect(m).toMatchObject({ kind: 'single_key', ...ALL });
  });

  it('reads the recorded stake pool with its manager, staker and deposit authority', () => {
    const pool = controllerOfAccount(POOL, account(POOL));
    expect(pool).toEqual({
      type: 'stake_pool', program: POOL_PROGRAM, pool: POOL, manager: { address: '5eosrve6LktMZgVNszYzebgmmC7BjLK8NoWyRQtcmGTF', kind: 'pda' },
      staker: { address: pool.staker.address, kind: 'pda' }, depositAuthority: { address: pool.depositAuthority.address, kind: 'pda' }, poolMint: POOL_MINT, withdrawBump: 253,
    });
    // A fork's pool is read only under the programs the caller names.
    const forkPool = { ...account(POOL), owner: key(9) };
    expect(controllerOfAccount(POOL, forkPool)).toBeNull();
    expect(controllerOfAccount(POOL, forkPool, { stakePoolPrograms: new Set([key(9)]) })).toMatchObject({ type: 'stake_pool', program: key(9), withdrawBump: 253 });
  });

  it('reads a governance account under the programs it is given, and says whether Realms lists the program', () => {
    expect(controllerOfAccount(GOVERNANCE, governanceAccount())).toBeNull();
    expect(controllerOfAccount(GOVERNANCE, governanceAccount(), forkOnly)).toEqual({
      type: 'governance', program: FORK, governance: GOVERNANCE, accountType: 18, realm: key(1), governedAccount: key(2), listed: false,
    });
    expect(controllerOfAccount(GOVERNANCE, governanceAccount(SPL_GOVERNANCE, { type: 4 }))).toMatchObject({ program: SPL_GOVERNANCE, accountType: 4, listed: true });
  });

  it('is null for other accounts, refused bytes and missing bytes, and never throws', () => {
    expect(controllerOfAccount(GOVERNANCE, governanceAccount(SPL_GOVERNANCE, { type: 17 }))).toBeNull();
    expect(controllerOfAccount(GOVERNANCE, governanceAccount(SPL_GOVERNANCE, { length: 64 }))).toBeNull();
    expect(controllerOfAccount(CORAL, { ...account(CORAL), owner: SQUADS_V4 })).toBeNull();
    expect(controllerOfAccount(V4_KAMINO, { ...account(V4_KAMINO), owner: CORAL_MULTISIG })).toBeNull();
    expect(controllerOfAccount(V4_KAMINO, { ...account(V4_KAMINO), owner: SQUADS_V3 })).toBeNull();
    expect(controllerOfAccount(V4_KAMINO, { owner: SQUADS_V4, bytes: null, space: 528 })).toBeNull();
    expect(controllerOfAccount(POOL_MINT, account(POOL_MINT))).toBeNull();
    expect(controllerOfAccount('not an address', account(V4_KAMINO))).toBeNull();
    for (const a of [undefined, null, 'x', {}, { owner: SQUADS_V4 }]) expect(controllerOfAccount(V4_KAMINO, a)).toBeNull();
    const next = prng(5);
    const owners = [SQUADS_V4, SQUADS_V3, CORAL_MULTISIG, SPL_GOVERNANCE, POOL_PROGRAM, SYSTEM_PROGRAM];
    for (let i = 0; i < 300; i++) {
      const bytes = randomBytes(next, next() % 700);
      if (i % 3 === 0 && bytes.length >= 8) bytes.set(account(V4_KAMINO).bytes.subarray(0, 8), 0);
      for (const owner of owners) expect(() => controllerOfAccount(V4_KAMINO, { owner, bytes, space: bytes.length })).not.toThrow();
    }
  });

  it('keeps a config authority that a key, a program-derived address or no key holds, and reads all zeros as none', () => {
    const patched = (address) => {
      const bytes = account(V4_KAMINO).bytes.slice();
      bytes.set(addressBytes(address), 40);
      return controllerOfAccount(V4_KAMINO, { owner: SQUADS_V4, bytes }).configAuthority;
    };
    expect(patched(KEY)).toEqual({ address: KEY, kind: 'single_key' });
    expect(patched(PDA)).toEqual({ address: PDA, kind: 'pda' });
    // All zeros (Pubkey::default()) is Squads v4's "no config authority". Any other small-order key is a config
    // authority no key can sign for: the config can then never change, which is not the same as none.
    expect(patched(SYSTEM_PROGRAM)).toBeNull();
    const others = [...SMALL_ORDER].filter((a) => a !== SYSTEM_PROGRAM);
    expect(others).toHaveLength(6);
    for (const burned of others) expect(patched(burned)).toEqual({ address: burned, kind: 'burned' });
  });

  it('takes each Squads v4 member\'s permissions from its mask', () => {
    const members = [{ key: KEY, mask: 1 }, { key: PDA, mask: 2 }, { key: key(3), mask: 4 }, { key: SYSTEM_PROGRAM, mask: 7 }, { key: key(4), mask: 0 }];
    const facts = controllerOfAccount(key(5), { owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold: 1, timeLock: 60, members }) });
    expect(facts.members).toEqual([
      { address: KEY, kind: 'single_key', initiate: true, vote: false, execute: false },
      { address: PDA, kind: 'pda', initiate: false, vote: true, execute: false },
      { address: key(3), kind: facts.members[2].kind, initiate: false, vote: false, execute: true },
      { address: SYSTEM_PROGRAM, kind: 'burned', ...ALL },
      { address: key(4), kind: facts.members[4].kind, initiate: false, vote: false, execute: false },
    ]);
    expect(facts.timeLockSeconds).toBe(60);
  });
});

describe('controllerTypeOfHead', () => {
  const head = (address, n = 48) => ({ ...account(address), bytes: account(address).bytes.slice(0, n) });

  it('tells the controller type from the owner and the first bytes of the recorded accounts', () => {
    expect(controllerTypeOfHead(head(V4_KAMINO))).toBe('squads_v4');
    expect(controllerTypeOfHead(head(V4_JUPITER))).toBe('squads_v4');
    expect(controllerTypeOfHead(head(V3))).toBe('squads_v3');
    expect(controllerTypeOfHead(head(CORAL))).toBe('coral');
    expect(controllerTypeOfHead(head(POOL))).toBe('stake_pool');
    expect(controllerTypeOfHead(head(V3, 8))).toBe('squads_v3');
  });

  it('reads a governance head under the programs it is given', () => {
    const gov = { owner: SPL_GOVERNANCE, bytes: governanceBytes().slice(0, 48) };
    expect(controllerTypeOfHead(gov)).toBe('governance');
    expect(controllerTypeOfHead({ ...gov, owner: FORK })).toBeNull();
    expect(controllerTypeOfHead({ ...gov, owner: FORK }, forkOnly)).toBe('governance');
    expect(controllerTypeOfHead({ owner: SPL_GOVERNANCE, bytes: governanceBytes({ type: 17 }).slice(0, 48) })).toBeNull();
  });

  it('is null for a head under another owner, another first byte or fewer than 8 bytes', () => {
    expect(controllerTypeOfHead({ ...head(V4_KAMINO), owner: SQUADS_V3 })).toBeNull();
    // Coral and Squads v4 share the discriminator: the head names the owner's type, and the full read decides.
    expect(controllerTypeOfHead({ ...head(V4_KAMINO), owner: CORAL_MULTISIG })).toBe('coral');
    expect(controllerTypeOfHead({ ...head(V3), owner: SQUADS_V4 })).toBeNull();
    const pool = head(POOL);
    pool.bytes[0] = 2;
    expect(controllerTypeOfHead(pool)).toBeNull();
    expect(controllerTypeOfHead({ ...head(POOL), owner: key(9) })).toBeNull();
    expect(controllerTypeOfHead({ ...head(POOL), owner: key(9) }, { stakePoolPrograms: new Set([key(9)]) })).toBe('stake_pool');
    expect(controllerTypeOfHead(head(V4_KAMINO, 7))).toBeNull();
    expect(controllerTypeOfHead({ owner: TOKEN_PROGRAM, bytes: mintBytes() })).toBeNull();
    for (const a of [undefined, null, {}, { owner: SQUADS_V4 }, { owner: SQUADS_V4, bytes: [...head(V4_KAMINO).bytes] }]) expect(controllerTypeOfHead(a)).toBeNull();
  });
});

describe('signsAs', () => {
  const facts = (address, options) => controllerOfAccount(address, address === GOVERNANCE ? governanceAccount() : account(address), options);

  it('derives the recorded vaults, authorities, signer, withdraw authority and treasury', async () => {
    expect(await signsAs(facts(V4_KAMINO), VAULT_0)).toEqual({ role: 'vault', index: 0 });
    expect(await signsAs(facts(V4_JUPITER), JUPITER_VAULT_0)).toEqual({ role: 'vault', index: 0 });
    expect(await signsAs(facts(V3), V3_AUTHORITY_1)).toEqual({ role: 'authority', index: 1 });
    expect(await signsAs(facts(CORAL), CORAL_SIGNER)).toEqual({ role: 'signer', index: null });
    expect(await signsAs(facts(POOL), WITHDRAW)).toEqual({ role: 'withdraw_authority', index: null });
    expect(await signsAs(facts(GOVERNANCE, forkOnly), TREASURY)).toEqual({ role: 'treasury', index: null });
    expect(await signsAs(facts(GOVERNANCE, forkOnly), GOVERNANCE)).toEqual({ role: 'governance', index: null });
  });

  it('refuses a v4 or v3 multisig as its own signer, a vault past maxIndex and the derived Squads v3 index 0', async () => {
    expect(await signsAs(facts(V4_KAMINO), V4_KAMINO)).toBeNull();
    // Squads v3 signs as the multisig itself (authority 0) only to run the multisig's own instructions.
    expect(await signsAs(facts(V3), V3)).toBeNull();
    const vault3 = await v4VaultPda(V4_KAMINO, 3);
    expect(await signsAs(facts(V4_KAMINO), vault3, { maxIndex: 2 })).toBeNull();
    expect(await signsAs(facts(V4_KAMINO), vault3, { maxIndex: 3 })).toEqual({ role: 'vault', index: 3 });
    expect(await signsAs(facts(V3), await v3AuthorityPda(V3, 0))).toBeNull();
    const authority5 = await v3AuthorityPda(V3, 5);
    expect(await signsAs(facts(V3), authority5, { v3MaxIndex: 4 })).toBeNull();
    expect(await signsAs(facts(V3), authority5, { v3MaxIndex: 5 })).toEqual({ role: 'authority', index: 5 });
    expect(await signsAs(facts(V4_JUPITER), VAULT_0)).toBeNull();
  });

  it('uses the stored nonce and bump: a different one does not sign as the recorded address', async () => {
    expect(await signsAs({ ...facts(CORAL), nonce: 252 }, CORAL_SIGNER)).toBeNull();
    expect(await signsAs({ ...facts(CORAL), nonce: 300 }, CORAL_SIGNER)).toBeNull();
    expect(await signsAs({ ...facts(POOL), withdrawBump: 252 }, WITHDRAW)).toBeNull();
    expect(await signsAs({ ...facts(POOL), withdrawBump: -1 }, WITHDRAW)).toBeNull();
    expect(await signsAs({ ...facts(GOVERNANCE, forkOnly), program: SPL_GOVERNANCE }, TREASURY)).toBeNull();
  });

  it('reuses the derivations of the finder it is given', async () => {
    const cache = new Map();
    let calls = 0;
    const find = derivedIndexFinder({ maxIndex: 255, cache });
    const findIndex = (k, derive, target, max) => find(k, (i) => (calls++, derive(i)), target, max);
    await signsAs(facts(V4_KAMINO), await v4VaultPda(V4_KAMINO, 2), { findIndex });
    expect(calls).toBe(3);
    await signsAs(facts(V4_KAMINO), VAULT_0, { findIndex });
    expect(calls).toBe(3);
    expect(cache.get(`v4:${V4_KAMINO}`)).toHaveLength(3);
  });

  it('is null for anything else and never throws', async () => {
    expect(await signsAs(null, VAULT_0)).toBeNull();
    expect(await signsAs({ type: 'other' }, VAULT_0)).toBeNull();
    expect(await signsAs({ type: 'squads_v4', multisig: 'not an address' }, VAULT_0)).toBeNull();
    expect(await signsAs({ type: 'governance', program: 'x', governance: GOVERNANCE }, TREASURY)).toBeNull();
    expect(await signsAs(facts(V4_KAMINO), undefined)).toBeNull();
    const failing = async () => {
      throw new Error('no crypto');
    };
    expect(await signsAs(facts(V4_KAMINO), VAULT_0, { findIndex: failing })).toBeNull();
  });
});

describe('candidateAccounts', () => {
  it('names a Squads v4 multisig from which the target derives, and nothing for one it does not', async () => {
    const instruction = { type: 'squads_v4', multisig: V4_KAMINO, source: 'instruction' };
    expect(await candidateAccounts(instruction, VAULT_0)).toEqual([{ account: V4_KAMINO, type: 'squads_v4' }]);
    expect(await candidateAccounts({ ...instruction, multisig: V4_JUPITER }, VAULT_0)).toEqual([]);
    expect(await candidateAccounts(instruction, V4_KAMINO)).toEqual([]);
  });

  it('searches vaults and authorities 0..15 only for a same-transaction candidate', async () => {
    const vault15 = await v4VaultPda(V4_KAMINO, 15);
    const vault16 = await v4VaultPda(V4_KAMINO, 16);
    const same = { type: 'squads_v4', multisig: V4_KAMINO, source: 'same_transaction' };
    expect(await candidateAccounts(same, vault15)).toEqual([{ account: V4_KAMINO, type: 'squads_v4' }]);
    expect(await candidateAccounts(same, vault16)).toEqual([]);
    expect(await candidateAccounts({ ...same, source: 'instruction' }, vault16)).toEqual([{ account: V4_KAMINO, type: 'squads_v4' }]);
    expect(await candidateAccounts({ ...same, source: 'instruction' }, vault16, { maxVaultIndex: 15 })).toEqual([]);
    const v3 = { type: 'squads_v3', multisig: V3, source: 'same_transaction' };
    expect(await candidateAccounts(v3, V3_AUTHORITY_1)).toEqual([{ account: V3, type: 'squads_v3' }]);
    expect(await candidateAccounts(v3, await v3AuthorityPda(V3, 0))).toEqual([]);
    expect(await candidateAccounts(v3, await v3AuthorityPda(V3, 16))).toEqual([]);
    expect(await candidateAccounts({ ...v3, source: 'instruction' }, await v3AuthorityPda(V3, 16))).toEqual([{ account: V3, type: 'squads_v3' }]);
  });

  it('always names a Coral multisig, whose stored nonce decides', async () => {
    const coral = { type: 'coral', multisig: CORAL, source: 'instruction' };
    const { keys, findIndex } = recordingFinder();
    expect(await candidateAccounts(coral, CORAL_SIGNER, { findIndex })).toEqual([{ account: CORAL, type: 'coral' }]);
    expect(await candidateAccounts(coral, VAULT_0, { findIndex })).toEqual([{ account: CORAL, type: 'coral' }]);
    expect(keys).toEqual([]);
    expect(await candidateAccounts(coral, CORAL)).toEqual([]);
  });

  it('names the governance accounts whose native treasury is the target', async () => {
    const candidate = { type: 'governance', program: FORK, accounts: [key(1), GOVERNANCE, TREASURY, GOVERNANCE, 'x'], source: 'instruction' };
    expect(await candidateAccounts(candidate, TREASURY)).toEqual([{ account: GOVERNANCE, type: 'governance', program: FORK }]);
    expect(await candidateAccounts({ ...candidate, program: SPL_GOVERNANCE }, TREASURY)).toEqual([]);
  });

  it('names the pools whose withdraw authority is the target, skipping the program and PLUMBING', async () => {
    const { keys, findIndex } = recordingFinder();
    const candidate = { type: 'stake_pool', program: POOL_PROGRAM, accounts: [POOL_PROGRAM, TOKEN_PROGRAM, WITHDRAW, POOL, key(50)], source: 'instruction' };
    expect(await candidateAccounts(candidate, WITHDRAW, { findIndex })).toEqual([{ account: POOL, type: 'stake_pool', program: POOL_PROGRAM }]);
    expect(keys).toEqual([`withdraw:${POOL_PROGRAM}:${POOL}`, `withdraw:${POOL_PROGRAM}:${key(50)}`]);
  });

  it('gives [] for anything else and never throws', async () => {
    for (const c of [null, undefined, 'x', {}, { type: 'other' }, { type: 'squads_v4', multisig: 7 }, { type: 'governance', program: 'x', accounts: [GOVERNANCE] }, { type: 'stake_pool', program: POOL_PROGRAM }]) {
      expect(await candidateAccounts(c, TREASURY)).toEqual([]);
    }
    const failing = async () => {
      throw new Error('no crypto');
    };
    expect(await candidateAccounts({ type: 'squads_v4', multisig: V4_KAMINO, source: 'instruction' }, VAULT_0, { findIndex: failing })).toEqual([]);
    expect(await candidateAccounts({ type: 'stake_pool', program: POOL_PROGRAM, accounts: [POOL] }, WITHDRAW, { findIndex: failing })).toEqual([]);
  });
});

describe('signerAddresses', () => {
  it('lists the addresses each recorded controller signs as', async () => {
    const v4 = await signerAddresses(controllerOfAccount(V4_KAMINO, account(V4_KAMINO)));
    expect(v4.map((s) => [s.role, s.index])).toEqual([['vault', 0], ['vault', 1], ['vault', 2], ['vault', 3]]);
    expect(v4[0].address).toBe(VAULT_0);
    expect(v4[3].address).toBe(await v4VaultPda(V4_KAMINO, 3));
    const v3 = await signerAddresses(controllerOfAccount(V3, account(V3)));
    expect(v3.slice(0, 2)).toEqual([{ role: 'self', index: 0, address: V3 }, { role: 'authority', index: 1, address: V3_AUTHORITY_1 }]);
    expect(v3.map((s) => s.index)).toEqual([0, 1, 2, 3, 4]);
    expect(await signerAddresses(controllerOfAccount(CORAL, account(CORAL)))).toEqual([{ role: 'signer', index: null, address: CORAL_SIGNER }]);
    expect(await signerAddresses(controllerOfAccount(GOVERNANCE, governanceAccount(), forkOnly))).toEqual([
      { role: 'governance', index: null, address: GOVERNANCE },
      { role: 'treasury', index: null, address: TREASURY },
    ]);
    expect(await signerAddresses(controllerOfAccount(POOL, account(POOL)))).toEqual([{ role: 'withdraw_authority', index: null, address: WITHDRAW }]);
  });

  it('takes the vault and authority counts, and leaves out a nonce or bump that gives no address', async () => {
    const v4 = controllerOfAccount(V4_KAMINO, account(V4_KAMINO));
    expect(await signerAddresses(v4, { vaults: 1 })).toEqual([{ role: 'vault', index: 0, address: VAULT_0 }]);
    expect(await signerAddresses(v4, { vaults: 0 })).toEqual([]);
    expect(await signerAddresses(controllerOfAccount(V3, account(V3)), { v3Authorities: 0 })).toEqual([{ role: 'self', index: 0, address: V3 }]);
    expect(await signerAddresses({ ...controllerOfAccount(CORAL, account(CORAL)), nonce: 999 })).toEqual([]);
    expect(await signerAddresses({ ...controllerOfAccount(POOL, account(POOL)), withdrawBump: 'x' })).toEqual([]);
    expect(await signerAddresses(null)).toEqual([]);
    expect(await signerAddresses({ type: 'squads_v4', multisig: 'not an address' })).toEqual([]);
  });
});

describe('memberKeysToAct', () => {
  let n = 0;
  /** A distinct synthetic member; `flags` is a string of i (initiate), v (vote) and x (execute). */
  const m = (flags, kind = 'single_key', address = key(100 + n++)) => ({ address, kind, initiate: flags.includes('i'), vote: flags.includes('v'), execute: flags.includes('x') });
  const v4 = (threshold, members) => ({ type: 'squads_v4', threshold, members });

  it('needs t keys when voters can also propose and execute', () => {
    expect(memberKeysToAct(v4(5, Array.from({ length: 10 }, () => m('ivx'))))).toBe(5);
    expect(memberKeysToAct(v4(1, [m('ivx')]))).toBe(1);
    expect(memberKeysToAct(v4(2, [m('iv'), m('vx')]))).toBe(2);
  });

  it('adds one key or two for members who cannot vote', () => {
    expect(memberKeysToAct(v4(1, [m('iv'), m('x')]))).toBe(2);
    expect(memberKeysToAct(v4(1, [m('v'), m('ix')]))).toBe(2);
    expect(memberKeysToAct(v4(1, [m('v'), m('i'), m('x')]))).toBe(3);
    expect(memberKeysToAct(v4(2, [m('vx'), m('vx'), m('i')]))).toBe(3);
    expect(memberKeysToAct(v4(2, [m('v'), m('v'), m('i'), m('x')]))).toBe(4);
  });

  it('is null when Ed25519 members cannot act alone', () => {
    expect(memberKeysToAct(v4(3, [m('ivx'), m('ivx'), m('ivx', 'pda')]))).toBeNull();
    expect(memberKeysToAct(v4(1, [m('iv'), m('x', 'pda')]))).toBeNull();
    expect(memberKeysToAct(v4(1, [m('vx'), m('i', 'pda')]))).toBeNull();
    expect(memberKeysToAct(v4(2, [m('ivx'), m('ivx', 'burned')]))).toBeNull();
    expect(memberKeysToAct(v4(1, [m('ivx', 'burned')]))).toBeNull();
  });

  it('counts a repeated address once, with every permission it holds', () => {
    const twice = m('ivx');
    expect(memberKeysToAct(v4(2, [twice, { ...twice }, m('ivx', 'pda')]))).toBeNull();
    const split = key(99);
    expect(memberKeysToAct(v4(1, [m('v', 'single_key', split), m('ix', 'single_key', split)]))).toBe(1);
  });

  it('is null for a threshold that is not an integer of at least 1, and for other controllers', () => {
    for (const t of [0, -1, 1.5, '2', null, undefined]) expect(memberKeysToAct(v4(t, [m('ivx'), m('ivx')]))).toBeNull();
    expect(memberKeysToAct(controllerOfAccount(POOL, account(POOL)))).toBeNull();
    expect(memberKeysToAct(controllerOfAccount(GOVERNANCE, governanceAccount(), forkOnly))).toBeNull();
    for (const f of [null, undefined, {}, { type: 'squads_v4', threshold: 1 }, { type: 'squads_v4', threshold: 1, members: [null, 7] }]) expect(memberKeysToAct(f)).toBeNull();
  });

  it('gives the threshold for the recorded multisigs, whose members are all Ed25519 keys', () => {
    expect(memberKeysToAct(controllerOfAccount(V4_KAMINO, account(V4_KAMINO)))).toBe(5);
    expect(memberKeysToAct(controllerOfAccount(V4_JUPITER, account(V4_JUPITER)))).toBe(6);
    expect(memberKeysToAct(controllerOfAccount(V3, account(V3)))).toBe(4);
    expect(memberKeysToAct(controllerOfAccount(CORAL, account(CORAL)))).toBe(6);
  });
});
