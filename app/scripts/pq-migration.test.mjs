import { describe, expect, it } from 'vitest';
import { concatBytes } from '../src/lib/authority/bytes.mjs';
import { controllerOfAccount } from '../src/lib/authority/classify.mjs';
import { SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM } from '../src/lib/authority/constants.mjs';
import { transactions as RECORDED } from '../src/lib/authority/fixtures/typed-transactions.json';
import { key, KEYS, squadsV3Bytes, squadsV4Bytes } from '../src/lib/authority/fixtures/vectors.mjs';
import { addressBytes, findProgramAddress, keyKind } from '../src/lib/authority/keys.mjs';
import { v3AuthorityPda, v4VaultPda } from '../src/lib/authority/squads.mjs';
import {
  addressKind, countPq, ed25519Alone, fileOf, historyOf, holdsNoData, MAX_VAULT_INDEX, memberPq, multisigPq, PQ_ACCOUNT_PROGRAMS, readRegistry, resolveMembers, SCHEMA,
  stepAnswers, systemAddressOf, upgradeSigners, vaultOf,
} from './pq-migration.mjs';

// Multisigs built from the documented layouts, an invented post-quantum account program, and transactions recorded on Edgenet
// that native post-quantum keys signed. No network.
const numbers = Array.from({ length: 255 }, (_, i) => key(i + 1));
const ed = numbers.filter((a) => keyKind(a) === 'single_key');
const off = numbers.filter((a) => keyKind(a) === 'pda');
const [PQ_A, PQ_B, VAULT] = off;
const PROGRAM = key(250);
const CHECKER = key(251);
const REVIEWED = [{ program: PROGRAM, layouts: [{ length: 100, nonce: 0, checker: 32 }], checkers: new Set([CHECKER]) }];
const pqAccount = ({ owner = PROGRAM, nonce = 7, checker = CHECKER, length = 100 } = {}) =>
  ({ owner, bytes: concatBytes(new Uint8Array(32).fill(nonce), addressBytes(checker), new Uint8Array(length - 64)) });
// The same program, reviewed with a second address for its accounts, whose bump is at byte 99.
const REVIEWED_SYSTEM = [{ ...REVIEWED[0], layouts: [{ ...REVIEWED[0].layouts[0], systemBump: 99 }] }];
// The second address of the account at `owner` under REVIEWED_SYSTEM, and that account with the bump in it.
async function secondAddress(owner, account = pqAccount()) {
  const [address, bump] = await findProgramAddress([addressBytes(owner)], PROGRAM);
  const bytes = Uint8Array.from(account.bytes);
  bytes[99] = bump;
  return { address, account: { ...account, bytes } };
}

const VOTE = 2;
const EXECUTE = 4;
const ALL = 7;
const accounts = new Map([...ed.map((a) => [a, null]), [PQ_A, pqAccount()], [PQ_B, pqAccount()], [VAULT, null]]);
const kindOf = (address) => addressKind(address, accounts.get(address) ?? null, REVIEWED);
const v4 = (threshold, members, extra = {}) =>
  controllerOfAccount(key(252), { owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold, members: members.map((m) => (typeof m === 'string' ? { key: m, mask: ALL } : m)), ...extra }) });

describe('addressKind', () => {
  it('has an empty list of reviewed programs, so nothing counts as post-quantum yet', () => {
    expect(PQ_ACCOUNT_PROGRAMS).toEqual([]);
    expect(addressKind(PQ_A, pqAccount())).toBe('other_address');
  });

  it('takes an address on the curve as an Ed25519 key, whatever its account holds', () => {
    for (const account of [null, { owner: SYSTEM_PROGRAM, bytes: new Uint8Array(0) }, pqAccount()]) expect(addressKind(ed[0], account, REVIEWED)).toBe('ed25519_key');
  });

  it('takes an address off the curve as post-quantum only for a finished account with a reviewed checker', () => {
    expect(addressKind(PQ_A, pqAccount(), REVIEWED)).toBe('pq_account');
    const others = {
      'no account': null, 'another owner': pqAccount({ owner: key(249) }), 'another length': pqAccount({ length: 101 }), 'a nonce of zeros': pqAccount({ nonce: 0 }),
      'a checker nobody reviewed': pqAccount({ checker: key(248) }), 'no bytes': { owner: PROGRAM },
    };
    for (const [name, account] of Object.entries(others)) expect(addressKind(PQ_A, account, REVIEWED), name).toBe('other_address');
    expect(addressKind(KEYS.burned, pqAccount(), REVIEWED)).toBe('other_address');
  });
});

describe('ed25519Alone', () => {
  const alone = (...args) => ed25519Alone(v4(...args), kindOf);
  const without = (address, permission) => ({ key: address, mask: ALL - permission });

  it('says whether the Ed25519 members can act with nobody else', () => {
    expect(alone(2, [ed[0], ed[1], PQ_A])).toBe('yes');
    expect(alone(2, [ed[0], PQ_A, PQ_B])).toBe('no');
    expect(alone(1, [PQ_A])).toBe('no');
  });

  it('counts only votes of members who may vote, and each address once', () => {
    expect(alone(2, [ed[0], without(ed[1], VOTE), PQ_A])).toBe('no');
    const v3 = controllerOfAccount(key(252), { owner: SQUADS_V3, bytes: squadsV3Bytes({ threshold: 2, keys: [ed[0], ed[0], PQ_A] }) });
    expect(ed25519Alone({ ...v3, members: [...v3.members, v3.members[0]] }, kindOf)).toBe('no');
  });

  it('asks for someone who may execute too, as Scan does: enough votes alone upgrade nothing', () => {
    const voters = [without(ed[0], EXECUTE), without(ed[1], EXECUTE)];
    expect(alone(2, [...voters, PQ_A])).toBe('no');
    expect(alone(2, [...voters, VAULT, PQ_A])).toBe('not_determined');
    expect(alone(2, [...voters, { key: ed[2], mask: EXECUTE }, PQ_A])).toBe('yes');
    expect(upgradeSigners({ kind: 'squads_v4' }, v4(2, [...voters, PQ_A]), kindOf)).toBe('post_quantum_signer_needed');
  });

  it('is not determined when an address that could be anything is what is missing', () => {
    expect(alone(2, [ed[0], VAULT, PQ_A])).toBe('not_determined');
    expect(alone(2, [ed[0], ed[1], VAULT])).toBe('yes');
    // Whatever stands behind the vault, a post-quantum member has to vote too.
    expect(alone(3, [ed[0], VAULT, PQ_A])).toBe('no');
    // More approvals than voters: nobody can approve, which no member kind explains.
    expect(ed25519Alone({ ...v4(1, [ed[0]]), threshold: 2 }, kindOf)).toBe('not_determined');
  });
});

describe('upgradeSigners and stepAnswers', () => {
  const squads = { kind: 'squads_v4' };
  const both = (control, facts) => [upgradeSigners(control, facts, kindOf), Object.values(stepAnswers(control, facts, kindOf)).join()];

  it('answers for a key, for a program nobody can upgrade, and for a governance or another program', () => {
    expect(both({ kind: 'key' }, null)).toEqual(['ed25519_keys', 'yes,no,no']);
    expect(both({ kind: 'none' }, null)).toEqual(['no_key', 'does_not_apply,does_not_apply,does_not_apply']);
    for (const kind of ['governance', 'program']) expect(both({ kind }, kind === 'governance' ? { type: kind } : null)).toEqual(['not_determined', 'not_determined,not_determined,not_determined']);
  });

  it('answers for a multisig from its voting members', () => {
    expect(both(squads, v4(2, [ed[0], ed[1]]))).toEqual(['ed25519_keys', 'yes,no,no']);
    expect(both(squads, v4(2, [ed[0], ed[1], PQ_A]))).toEqual(['ed25519_keys', 'yes,yes,no']);
    expect(both(squads, v4(2, [ed[0], ed[1], VAULT]))).toEqual(['ed25519_keys', 'not_determined,not_determined,no']);
    expect(both(squads, v4(2, [ed[0], ed[1], { key: PQ_A, mask: ALL - VOTE }]))).toEqual(['ed25519_keys', 'yes,no,no']);
  });

  it('never answers that the Ed25519 keys are removed: a member list does not show every way an Ed25519 key can act', () => {
    expect(both(squads, v4(2, [ed[0], PQ_A, PQ_B]))).toEqual(['post_quantum_signer_needed', 'yes,yes,not_determined']);
    expect(both(squads, v4(1, [PQ_A]))).toEqual(['post_quantum_signer_needed', 'yes,yes,not_determined']);
  });

  it('does not let a config authority without a private key change the answers for members who can act alone', () => {
    expect(both(squads, v4(2, [ed[0], ed[1]], { configAuthority: VAULT }))).toEqual(['ed25519_keys', 'yes,no,no']);
  });

  it('counts a config authority, which can change the members alone', () => {
    const config = (configAuthority) => both(squads, v4(1, [PQ_A], { configAuthority }))[0];
    expect(config(ed[0])).toBe('ed25519_keys');
    expect(config(VAULT)).toBe('not_determined');
    expect(config(PQ_B)).toBe('post_quantum_signer_needed');
    // No key signs for a small-order address, so it changes nothing.
    expect(upgradeSigners(squads, { ...v4(1, [PQ_A]), configAuthority: { address: KEYS.burned, kind: 'burned' } }, kindOf)).toBe('post_quantum_signer_needed');
  });
});

describe('countPq', () => {
  const group = (address, facts) => ({
    address, type: facts.type, threshold: facts.threshold, voters: facts.members.filter((m) => m.vote).length, members: facts.members.length,
    time_lock_seconds: facts.timeLockSeconds, config_authority_kind: facts.configAuthority?.kind ?? null,
  });
  const a = v4(2, [ed[0], ed[1], ed[2]]);
  const b = v4(2, [ed[0], PQ_A, PQ_B], { configAuthority: VAULT });
  const program = (kind, address = null) => ({ control: { kind, group: address } });
  const input = (extra = {}) => ({
    atlas: {
      totals: { signer_keys: 5 },
      groups: [group('A', a), group('B', b)],
      programs: [program('squads_v4', 'A'), program('squads_v4', 'A'), program('squads_v4', 'B'), program('key'), program('none'), program('program')],
    },
    facts: new Map([['A', a], ['B', b]]),
    accounts,
    registry: null,
    reviewed: REVIEWED,
    ...extra,
  });

  it('counts each signer once, each multisig once, and every program', () => {
    expect(countPq(input())).toEqual({
      reviewed_programs: [PROGRAM],
      keys: { total: 5, ed25519_key: 3, pq_account: 2, other_address: 0 },
      multisigs: {
        total: 2,
        with_a_post_quantum_member: 1,
        post_quantum_member_not_determined: 0,
        with_a_post_quantum_member_addresses: ['B'],
        ed25519_members_can_act_alone: { yes: 1, no: 1, not_determined: 0 },
        config_authority: { none: 1, ed25519_key: 0, pq_account: 0, other_address: 1 },
      },
      vaults: { total: 0, members: { total: 0, ed25519_key: 0, pq_account: 0, other_address: 0 } },
      programs: { total: 6, ed25519_keys: 3, post_quantum_signer_needed: 0, not_determined: 2, no_key: 1 },
      steps: {
        keys_known: { yes: 4, no: 0, not_determined: 1, does_not_apply: 1 },
        post_quantum_signer_added: { yes: 1, no: 3, not_determined: 1, does_not_apply: 1 },
        ed25519_keys_removed: { yes: 0, no: 3, not_determined: 2, does_not_apply: 1 },
      },
      registry: null,
    });
  });

  it('counts no post-quantum account while the list of reviewed programs is empty, and says the answer is not determined', () => {
    const counts = countPq(input({ reviewed: undefined }));
    expect(counts.keys).toEqual({ total: 5, ed25519_key: 3, pq_account: 0, other_address: 2 });
    expect(counts.programs.post_quantum_signer_needed).toBe(0);
    // The addresses off the curve could be anything: "none found" is not "none".
    expect(counts.reviewed_programs).toEqual([]);
    expect(counts.multisigs).toMatchObject({ with_a_post_quantum_member: 0, post_quantum_member_not_determined: 1, with_a_post_quantum_member_addresses: [] });
  });

  it('counts the second address of a reviewed post-quantum account as one', () => {
    const withSecond = v4(2, [ed[0], ed[1], VAULT]);
    const counts = countPq(input({
      atlas: { ...input().atlas, groups: [group('A', withSecond), group('B', b)] },
      facts: new Map([['A', withSecond], ['B', b]]),
      pqSigners: new Map([[VAULT, { account: PQ_A, program: PROGRAM }]]),
    }));
    expect(counts.keys).toEqual({ total: 5, ed25519_key: 2, pq_account: 3, other_address: 0 });
    expect(counts.multisigs).toMatchObject({ with_a_post_quantum_member: 2, post_quantum_member_not_determined: 0, with_a_post_quantum_member_addresses: ['A', 'B'] });
  });

  describe('a member that is the vault of another multisig', () => {
    const withVault = v4(2, [ed[0], ed[1], VAULT]);
    const [OTHER] = off.slice(3);
    const vaultInput = (below, extra = {}) => input({
      atlas: { ...input().atlas, groups: [group('A', withVault), group('B', b)] },
      facts: new Map([['A', withVault], ['B', b]]),
      accounts: new Map([...accounts, [OTHER, null]]),
      vaults: new Map([[VAULT, { multisig: key(253), index: 0, facts: v4(1, below) }]]),
      ...extra,
    });

    it('takes the answer from that multisig, one level down', () => {
      expect(countPq(vaultInput([ed[5], ed[6]])).multisigs).toMatchObject({ with_a_post_quantum_member: 1, post_quantum_member_not_determined: 0, with_a_post_quantum_member_addresses: ['B'] });
      expect(countPq(vaultInput([ed[5], PQ_A])).multisigs).toMatchObject({ with_a_post_quantum_member: 2, post_quantum_member_not_determined: 0, with_a_post_quantum_member_addresses: ['A', 'B'] });
      expect(countPq(vaultInput([ed[5], ed[6]])).vaults).toEqual({ total: 1, members: { total: 2, ed25519_key: 2, pq_account: 0, other_address: 0 } });
    });

    it('goes no deeper: any other address down there leaves the answer not determined', () => {
      expect(countPq(vaultInput([ed[5], OTHER])).multisigs).toMatchObject({ with_a_post_quantum_member: 1, post_quantum_member_not_determined: 1 });
    });

    it('is not determined when the vault was not shown, and a vault of no listed member changes nothing', () => {
      expect(countPq(vaultInput([ed[5]], { vaults: new Map() })).multisigs).toMatchObject({ with_a_post_quantum_member: 1, post_quantum_member_not_determined: 1 });
      const elsewhere = new Map([[OTHER, { multisig: key(253), index: 0, facts: v4(1, [PQ_A]) }]]);
      expect(countPq(vaultInput([ed[5]], { vaults: elsewhere })).vaults.total).toBe(0);
    });

    it('still counts the vault itself as an address of another kind, never as an Ed25519 key', () => {
      expect(countPq(vaultInput([ed[5], ed[6]])).keys).toEqual({ total: 5, ed25519_key: 2, pq_account: 2, other_address: 1 });
    });

    it('stops when a member down there was not read', () => {
      expect(() => countPq(vaultInput([ed[5], off[4]]))).toThrow('was not read');
    });
  });

  it('stops when a multisig is missing or differs from the Atlas, or when an account was not read', () => {
    const changed = 'build the Atlas again';
    expect(() => countPq(input({ facts: new Map([['A', a]]) }))).toThrow('B was not read');
    for (const other of [v4(1, [ed[0], ed[1], ed[2]]), v4(2, [ed[0], ed[1]]), v4(2, [ed[0], ed[1], ed[2]], { timeLock: 60 }), { ...a, type: 'coral' }])
      expect(() => countPq(input({ facts: new Map([['A', other], ['B', b]]) }))).toThrow(changed);
    // The same counts with one more distinct key: a signer was replaced.
    expect(() => countPq(input({ facts: new Map([['A', v4(2, [ed[3], ed[1], ed[2]])], ['B', b]]) }))).toThrow(changed);
    expect(() => countPq(input({ accounts: new Map() }))).toThrow('was not read');
  });

  it('cannot see that a signer of one multisig was replaced, and then counts the new one', () => {
    const swapped = v4(2, [ed[0], ed[1], VAULT]);
    expect(countPq(input({ facts: new Map([['A', swapped], ['B', b]]) })).keys).toEqual({ total: 5, ed25519_key: 2, pq_account: 2, other_address: 1 });
  });
});

describe('memberPq and multisigPq', () => {
  const vaults = (below) => new Map([[VAULT, { multisig: key(253), index: 0, facts: v4(1, below) }]]);

  it('answers yes only for a reviewed post-quantum account, here or one level down', () => {
    expect([ed[0], PQ_A, VAULT].map((a) => memberPq(a, kindOf))).toEqual(['no', 'yes', 'not_determined']);
    expect(memberPq(VAULT, kindOf, vaults([ed[1], ed[2]]))).toBe('no');
    expect(memberPq(VAULT, kindOf, vaults([ed[1], PQ_B]))).toBe('yes');
    expect(multisigPq(v4(2, [ed[0], ed[1]]), kindOf)).toBe('no');
    expect(multisigPq(v4(2, [ed[0], VAULT]), kindOf)).toBe('not_determined');
    expect(multisigPq(v4(2, [VAULT, PQ_A]), kindOf)).toBe('yes');
  });
});

describe('vaultOf', () => {
  const MS = key(240);
  const v4Account = { owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold: 1, members: [{ key: ed[0], mask: ALL }] }) };
  const v3Account = { owner: SQUADS_V3, bytes: squadsV3Bytes({ threshold: 1, keys: [ed[0]] }) };

  it('finds the vault an address derives from', async () => {
    const found = await vaultOf(await v4VaultPda(MS, 0), new Map([[MS, v4Account]]));
    expect(found).toMatchObject({ multisig: MS, index: 0, facts: { type: 'squads_v4', threshold: 1 } });
    expect((await vaultOf(await v4VaultPda(MS, 3), new Map([[key(241), null], [MS, v4Account]])))?.index).toBe(3);
    expect(await vaultOf(await v3AuthorityPda(MS, 1), new Map([[MS, v3Account]]))).toMatchObject({ multisig: MS, index: 1, facts: { type: 'squads_v3' } });
  });

  it('decides by the derivation alone', async () => {
    const vault = await v4VaultPda(MS, 0);
    const none = {
      'another multisig': new Map([[key(241), v4Account]]), 'another owner': new Map([[MS, { ...v4Account, owner: key(249) }]]), 'no account': new Map([[MS, null]]),
      'a v3 multisig and a v4 vault': new Map([[MS, v3Account]]), 'nothing': new Map(),
    };
    for (const [name, accounts] of Object.entries(none)) expect(await vaultOf(vault, accounts), name).toBeNull();
    expect(await vaultOf(await v4VaultPda(MS, MAX_VAULT_INDEX + 1), new Map([[MS, v4Account]]))).toBeNull();
  });
});

describe('holdsNoData', () => {
  it('is true for no account, or one of the System Program without data', () => {
    expect(holdsNoData(null)).toBe(true);
    expect(holdsNoData({ owner: SYSTEM_PROGRAM, bytes: new Uint8Array(0) })).toBe(true);
    expect(holdsNoData({ owner: SYSTEM_PROGRAM, bytes: new Uint8Array(1) })).toBe(false);
    expect(holdsNoData({ owner: SQUADS_V4, bytes: new Uint8Array(0) })).toBe(false);
    expect(holdsNoData(undefined)).toBe(false);
  });
});

// A made-up RPC that answers from its pages of signatures and its transactions, and keeps the calls.
function fakeRpc(pages, txs) {
  const calls = [];
  return {
    calls,
    async call(method, params) {
      calls.push([method, params]);
      if (method === 'getSignaturesForAddress') {
        const { before } = params[1];
        return pages[before ? pages.findIndex((p) => p.at(-1).signature === before) + 1 : 0] ?? [];
      }
      if (method === 'getTransaction') return txs[params[0]]?.[params[1].encoding] ?? txs[params[0]] ?? null;
      throw new Error(`no ${method}`);
    },
  };
}
const tx = (keys, programs, loadedAddresses = undefined) => ({ transaction: { message: { accountKeys: keys, instructions: programs.map((i) => ({ programIdIndex: i })) } }, meta: { loadedAddresses } });

/** A transaction recorded on Edgenet, as getTransaction gives it in both encodings; `keys` and `required`: what the JSON says. */
const native = ({ base64, signers }, { keys = [...signers, SYSTEM_PROGRAM], required = signers.length } = {}) => ({
  json: { version: 2, transaction: { message: { accountKeys: keys, header: { numRequiredSignatures: required }, instructions: [] } }, meta: {} },
  base64: { version: 2, transaction: [base64, 'base64'], meta: {} },
});

describe('historyOf', () => {
  const X = off[5];

  it('takes every account of the oldest and newest transactions that did not fail, wherever Squads ran in them', async () => {
    const page = [{ signature: 'new1' }, { signature: 'new2', err: { InstructionError: [0, 'x'] } }, { signature: 'mid1' }, { signature: 'mid2' }, { signature: 'old2' }, { signature: 'old1' }];
    const rpc = fakeRpc([page], {
      new1: tx([ed[0], SQUADS_V4, key(240), X], [1]),
      new2: tx([ed[4], key(237)], [1]),
      mid1: tx([ed[1], key(239)], [1]),
      mid2: tx([ed[1], key(236)], [1]),
      old2: tx([ed[2], key(235), X, key(238)], [1]),
      old1: tx([ed[3], SQUADS_V3], [1], { writable: [key(241)], readonly: [] }),
    });
    const { typed, candidates: found } = await historyOf(rpc, X, { ends: 2 });
    expect(typed).toBeNull();
    // The two newest that did not fail are new1 and mid1; mid2 is between the ends, and new2 failed.
    expect(found.sort()).toEqual([ed[0], SQUADS_V4, key(240), ed[1], key(239), ed[2], key(235), key(238), ed[3], SQUADS_V3, key(241)].sort());
    const read = rpc.calls.filter(([m]) => m === 'getTransaction').map(([, [s]]) => s);
    expect(read.sort()).toEqual(['mid1', 'new1', 'old1', 'old2'].sort());
  });

  it('reads further pages up to its limit, and nothing for an address without history', async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ signature: `a${i}` }));
    const rpc = fakeRpc([full, [{ signature: 'b0' }]], {});
    await historyOf(rpc, X, { pages: 3 });
    expect(rpc.calls.filter(([m]) => m === 'getSignaturesForAddress').map(([, [, o]]) => o.before ?? null)).toEqual([null, 'a999']);
    const one = fakeRpc([full, [{ signature: 'b0' }]], {});
    await historyOf(one, X, { pages: 1 });
    expect(one.calls.filter(([m]) => m === 'getSignaturesForAddress')).toHaveLength(1);
    expect(await historyOf(fakeRpc([], {}), X)).toEqual({ typed: null, candidates: [] });
  });

  it('finds the native post-quantum key that signed as the address, first or second signer, and stops there', async () => {
    for (const recorded of RECORDED)
      for (const address of recorded.signers) {
        const rpc = fakeRpc([[{ signature: 's' }, { signature: 'older' }]], { s: native(recorded), older: tx([ed[0], address], [1]) });
        expect(await historyOf(rpc, address)).toEqual({ typed: { scheme: 1, name: 'ML-DSA-44' }, candidates: [] });
        const asked = rpc.calls.filter(([m]) => m === 'getTransaction').map(([, [s, o]]) => [s, o.encoding, o.maxSupportedTransactionVersion]);
        expect(asked.slice(-2)).toEqual([['s', 'json', 2], ['s', 'base64', 2]]);
      }
  });

  it('calls no address a native key for being named in such a transaction, whatever the JSON says', async () => {
    const [recorded] = RECORDED;
    // Named, but not among the signers: the bytes are not even asked for.
    const named = fakeRpc([[{ signature: 's' }]], { s: native(recorded, { keys: [...recorded.signers, X] }) });
    expect(await historyOf(named, X)).toEqual({ typed: null, candidates: recorded.signers });
    expect(named.calls.filter(([m]) => m === 'getTransaction')).toHaveLength(1);
    // The JSON says it signed, and the bytes do not.
    const wrong = fakeRpc([[{ signature: 's' }]], { s: native(recorded, { keys: [X, ...recorded.signers], required: 1 }) });
    expect(await historyOf(wrong, X)).toEqual({ typed: null, candidates: recorded.signers });
    // It signed only a transaction that failed.
    const failed = fakeRpc([[{ signature: 's', err: 'x' }]], { s: native(recorded) });
    expect(await historyOf(failed, recorded.signers[0])).toEqual({ typed: null, candidates: [] });
  });
});

describe('resolveMembers', () => {
  const MS = key(240);
  const readersOf = (store) => ({ readMany: async (addresses) => ({ slot: 1, accounts: addresses.map((a) => store.get(a) ?? null) }) });

  it('looks only at members off the curve that hold no data, and keeps the vaults a derivation proves', async () => {
    const vault = await v4VaultPda(MS, 0);
    const store = new Map([[MS, { owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold: 1, members: [{ key: ed[4], mask: ALL }] }) }]]);
    const rpc = fakeRpc([[{ signature: 's' }]], { s: tx([ed[9], SQUADS_V4, MS], [1]) });
    const accounts = new Map([[ed[0], null], [vault, null], [PQ_A, pqAccount()]]);
    const { vaults, pqSigners } = await resolveMembers({ rpc, readers: readersOf(store), addresses: [ed[0], vault, PQ_A], accounts, reviewed: [] });
    expect([...vaults.keys()]).toEqual([vault]);
    expect(vaults.get(vault)).toMatchObject({ multisig: MS, index: 0 });
    expect(pqSigners.size).toBe(0);
    expect(rpc.calls.filter(([m]) => m === 'getSignaturesForAddress').map(([, [a]]) => a)).toEqual([vault]);
  });

  it('keeps the second address of a reviewed post-quantum account, and leaves an address it cannot show alone', async () => {
    const second = await secondAddress(PQ_A);
    const lonely = off[6];
    const rpc = fakeRpc([[{ signature: 's' }]], { s: tx([ed[9], PROGRAM, PQ_A, SQUADS_V4], [1]) });
    const accounts = new Map([[second.address, null], [lonely, null]]);
    const read = { readers: readersOf(new Map([[PQ_A, second.account]])), addresses: [second.address, lonely], accounts };
    const { vaults, pqSigners } = await resolveMembers({ rpc, ...read, reviewed: REVIEWED_SYSTEM });
    expect([...pqSigners]).toEqual([[second.address, { account: PQ_A, program: PROGRAM }]]);
    expect(vaults.size).toBe(0);
    // Unreviewed, the same account proves nothing.
    expect((await resolveMembers({ rpc: fakeRpc([[{ signature: 's' }]], { s: tx([ed[9], PROGRAM, PQ_A], [1]) }), ...read, reviewed: [] })).pqSigners.size).toBe(0);
  });
});

describe('a native post-quantum key as a member', () => {
  const [{ signers: [NATIVE] }] = RECORDED;
  const facts = { type: 'squads_v4', threshold: 1, members: [ed[0], NATIVE].map((address) => ({ address, propose: true, vote: true, execute: true })), configAuthority: null };
  const readers = { readMany: async (addresses) => ({ slot: 1, accounts: addresses.map(() => null) }) };
  const resolve = (txs) => resolveMembers({ rpc: fakeRpc([[{ signature: 's' }]], txs), readers, addresses: [ed[0], NATIVE], accounts: new Map([[ed[0], null], [NATIVE, null]]) });
  const answer = ({ pqSigners, vaults }) => multisigPq(facts, (a) => (pqSigners.has(a) ? 'pq_account' : addressKind(a, null)), vaults);

  it('gives its multisig a post-quantum member once it has signed, with no program reviewed, and is not determined before', async () => {
    const signed = await resolve({ s: native(RECORDED[0]) });
    expect([...signed.pqSigners]).toEqual([[NATIVE, { scheme: 1, name: 'ML-DSA-44' }]]);
    expect(answer(signed)).toBe('yes');
    const funded = await resolve({ s: tx([ed[3], NATIVE, SYSTEM_PROGRAM], [2]) });
    expect(funded.pqSigners.size).toBe(0);
    expect(answer(funded)).toBe('not_determined');
  });
});

describe('systemAddressOf', () => {
  it('finds the second address a reviewed account derives', async () => {
    const { address, account } = await secondAddress(PQ_A);
    expect(await systemAddressOf(address, new Map([[PQ_B, pqAccount()], [PQ_A, account]]), REVIEWED_SYSTEM)).toEqual({ account: PQ_A, program: PROGRAM });
  });

  it('needs a reviewed account, a layout with a second address, and the derivation', async () => {
    const { address, account } = await secondAddress(PQ_A);
    const none = {
      'no second address in the layout': [new Map([[PQ_A, account]]), REVIEWED],
      'nothing reviewed': [new Map([[PQ_A, account]]), []],
      'another owner': [new Map([[PQ_A, { ...account, owner: key(249) }]]), REVIEWED_SYSTEM],
      'a nonce of zeros': [new Map([[PQ_A, { ...account, bytes: Uint8Array.from(account.bytes).fill(0, 0, 32) }]]), REVIEWED_SYSTEM],
      'the same bytes at another address': [new Map([[PQ_B, account]]), REVIEWED_SYSTEM],
      'another bump': [new Map([[PQ_A, { ...account, bytes: Uint8Array.from(account.bytes).fill(account.bytes[99] - 1, 99, 100) }]]), REVIEWED_SYSTEM],
    };
    for (const [name, [accounts, reviewed]] of Object.entries(none)) expect(await systemAddressOf(address, accounts, reviewed), name).toBeNull();
  });
});

describe('fileOf', () => {
  it('gives a read the lowest slot it was read at and the version of its rules, and puts it at the end of the history', () => {
    const before = { schema: SCHEMA, read_at: 'earlier' };
    const read = { schema: SCHEMA, read_at: 'now', slot: 7, atlas_slot: 5, keys: 'counts' };
    expect(fileOf({ readAt: 'now', slots: [9, 7, 8], atlasSlot: 5, counts: { keys: 'counts' }, history: [before] })).toEqual({ ...read, history: [before, read] });
  });
});

describe('readRegistry', () => {
  const never = { readMany: () => { throw new Error('nothing should be read'); } };

  it('reads nothing and gives null, never 0, while the registry has no program address', async () => {
    expect(await readRegistry(never, ed)).toEqual({ program_id: null, keys_registered: null, keys_not_registered: null, keys_not_determined: null });
  });

  it('counts the registrations of the Ed25519 keys under a program address', async () => {
    const registry = key(247);
    const registration = concatBytes(Uint8Array.of(1, 255), addressBytes(ed[0]), new Uint8Array(80).fill(1));
    const at = (await findProgramAddress(['registry', addressBytes(ed[0])], registry))[0];
    const asked = [];
    const readers = {
      readMany: async (addresses) => {
        asked.push(...addresses);
        return { slot: 1, accounts: addresses.map((address) => (address === at ? { owner: registry, bytes: registration } : null)) };
      },
    };
    expect(await readRegistry(readers, [ed[0], ed[1], PQ_A, VAULT], registry)).toEqual({ program_id: registry, keys_registered: 1, keys_not_registered: 1, keys_not_determined: 0 });
    expect(asked).toHaveLength(2);
    await expect(readRegistry(never, ed, SYSTEM_PROGRAM)).rejects.toThrow('has no program address');
  });
});
