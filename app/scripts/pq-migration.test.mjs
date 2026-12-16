import { describe, expect, it } from 'vitest';
import { concatBytes } from '../src/lib/authority/bytes.mjs';
import { controllerOfAccount } from '../src/lib/authority/classify.mjs';
import { SQUADS_V3, SQUADS_V4, SYSTEM_PROGRAM } from '../src/lib/authority/constants.mjs';
import { key, KEYS, squadsV3Bytes, squadsV4Bytes } from '../src/lib/authority/fixtures/vectors.mjs';
import { addressBytes, findProgramAddress, keyKind } from '../src/lib/authority/keys.mjs';
import { addressKind, countPq, ed25519Alone, fileOf, PQ_ACCOUNT_PROGRAMS, readRegistry, SCHEMA, stepAnswers, upgradeSigners } from './pq-migration.mjs';

// Multisigs built from the documented layouts, and an invented post-quantum account program. No network.
const numbers = Array.from({ length: 255 }, (_, i) => key(i + 1));
const ed = numbers.filter((a) => keyKind(a) === 'single_key');
const off = numbers.filter((a) => keyKind(a) === 'pda');
const [PQ_A, PQ_B, VAULT] = off;
const PROGRAM = key(250);
const CHECKER = key(251);
const REVIEWED = [{ program: PROGRAM, layouts: [{ length: 100, nonce: 0, checker: 32 }], checkers: new Set([CHECKER]) }];
const pqAccount = ({ owner = PROGRAM, nonce = 7, checker = CHECKER, length = 100 } = {}) =>
  ({ owner, bytes: concatBytes(new Uint8Array(32).fill(nonce), addressBytes(checker), new Uint8Array(length - 64)) });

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
      keys: { total: 5, ed25519_key: 3, pq_account: 2, other_address: 0 },
      multisigs: {
        total: 2,
        with_a_post_quantum_member: 1,
        ed25519_members_can_act_alone: { yes: 1, no: 1, not_determined: 0 },
        config_authority: { none: 1, ed25519_key: 0, pq_account: 0, other_address: 1 },
      },
      programs: { total: 6, ed25519_keys: 3, post_quantum_signer_needed: 0, not_determined: 2, no_key: 1 },
      steps: {
        keys_known: { yes: 4, no: 0, not_determined: 1, does_not_apply: 1 },
        post_quantum_signer_added: { yes: 1, no: 3, not_determined: 1, does_not_apply: 1 },
        ed25519_keys_removed: { yes: 0, no: 3, not_determined: 2, does_not_apply: 1 },
      },
      registry: null,
    });
  });

  it('counts no post-quantum account while the list of reviewed programs is empty', () => {
    const counts = countPq(input({ reviewed: undefined }));
    expect(counts.keys).toEqual({ total: 5, ed25519_key: 3, pq_account: 0, other_address: 2 });
    expect(counts.programs.post_quantum_signer_needed).toBe(0);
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
