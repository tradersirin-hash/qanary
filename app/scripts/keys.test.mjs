import { describe, expect, it } from 'vitest';
import { controllerOfAccount } from '../src/lib/authority/classify.mjs';
import { LOADER_UPGRADEABLE, BPF_LOADER_2, SQUADS_V4 } from '../src/lib/authority/constants.mjs';
import { key, programAccountBytes, programDataBytes, squadsV4Bytes } from '../src/lib/authority/fixtures/vectors.mjs';
import { keyKind } from '../src/lib/authority/keys.mjs';
import { signerFingerprint } from '../src/lib/signerFingerprint.ts';
import { buildKeys, fileOf, programsOf, readAuthorities, SCHEMA, stateOf } from './keys.mjs';

// Programs and multisigs built from the documented layouts. No network.
const numbers = Array.from({ length: 255 }, (_, i) => key(i + 1));
const ed = numbers.filter((a) => keyKind(a) === 'single_key');
const off = numbers.filter((a) => keyKind(a) === 'pda');
const [M1, M2, DAO] = off;
const v4 = (address, members, threshold = 2) =>
  controllerOfAccount(address, { owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold, members: members.map((m) => ({ key: m, mask: 7 })) }) });
const control = (o) => ({ kind: 'squads_v4', group: M1, controller_program: null, threshold: 2, voters: 3, members: 3, time_lock_seconds: 0, ...o });
const program = (id, c) => ({ id, label: 'Some program', team: 'Team', protocol: null, atlas: false, authority: off[20], control: control(c) });

describe('what stands behind a program', () => {
  const pq = new Map([[M1, 'yes'], [M2, 'no'], [DAO, 'not_determined']]);
  it.each([
    [{ kind: 'none', group: null }, 'no_key'],
    [{ kind: 'key', group: null }, 'ed25519'],
    [{ kind: 'squads_v4', group: M1 }, 'post_quantum'],
    [{ kind: 'squads_v3', group: M2 }, 'ed25519'],
    [{ kind: 'squads_v4', group: DAO }, 'not_determined'],
    [{ kind: 'governance', group: off[9] }, 'not_determined'],
    [{ kind: 'program', group: null }, 'not_determined'],
  ])('%o is %s', (c, state) => expect(stateOf(c, pq)).toBe(state));
});

describe('the list of programs', () => {
  const atlas = {
    protocols: [{ slug: 'one', name: 'One', programs: [{ id: 'A', relation: 'own' }, { id: 'B', relation: 'uses' }] }],
    programs: [{ id: 'A', label: 'A program', authority: 'x', control: control() }, { id: 'B', label: 'B program', authority: 'x', control: control() }],
  };
  const row = { address: ed[0], class: 'single_key' };
  const list = { atlas_teams: { B: 'Two' }, programs: [{ id: 'C', label: 'C program', team: 'Three' }] };
  const results = { programs: [{ program_id: 'C', upgrade_authority: row }] };

  it('joins both lists, with the team of each program and the protocol that runs it', () => {
    const got = programsOf(atlas, list, results);
    expect(got.map(({ id, team, protocol, atlas: a }) => [id, team, protocol, a])).toEqual([['A', 'One', 'one', true], ['B', 'Two', null, true], ['C', 'Three', null, false]]);
    expect(got[2]).toMatchObject({ authority: ed[0], control: { kind: 'key', group: null } });
  });

  it('refuses a program that both have, one without a team and one without a result', () => {
    expect(() => programsOf(atlas, { ...list, programs: [{ id: 'A', label: 'A', team: 'T' }] }, { programs: [{ program_id: 'A', upgrade_authority: row }] })).toThrow(/twice/);
    expect(() => programsOf(atlas, { ...list, atlas_teams: {} }, results)).toThrow(/does not name its team/);
    expect(() => programsOf(atlas, list, { programs: [] })).toThrow(/no row for program C/);
  });
});

describe('keys.json from what was read', () => {
  const build = (programs, facts, extra) => buildKeys({ readAt: '2026-12-25T00:00:00.000Z', slot: 5, programs, facts: new Map(facts), accounts: new Map(), ...extra });

  it('counts a multisig once, whatever number of programs it controls, and each key once', async () => {
    const file = await build([program('A'), program('B'), program('C', { group: M2 }), program('D', { kind: 'none', group: null }), program('E', { kind: 'key', group: null })], [
      [M1, v4(M1, [ed[0], ed[1], ed[2]])],
      [M2, v4(M2, [ed[0], ed[3], off[30]])],
    ]);
    expect(file.totals).toEqual({
      programs: { total: 5, post_quantum: 0, ed25519: 3, not_determined: 1, no_key: 1 },
      multisigs: { total: 2, with_a_post_quantum_member: 0, not_determined: 1 },
      keys: { total: 5, ed25519_key: 4, pq_account: 0, other_address: 1 },
    });
    expect(file.multisigs.find((m) => m.address === M1)).toMatchObject({ threshold: 2, voters: 3, members: 3, programs: 2, post_quantum_member: 'no', signer_fingerprint: await signerFingerprint([ed[0], ed[1], ed[2]]) });
    expect(JSON.stringify(file)).not.toContain(ed[3]);
  });

  it('finds a post-quantum member, and says so for every program of its multisig', async () => {
    const file = await build([program('A'), program('B')], [[M1, v4(M1, [ed[0], ed[1], off[30]])]], { pqSigners: new Map([[off[30], {}]]) });
    expect(file.programs.map((p) => p.state)).toEqual(['post_quantum', 'post_quantum']);
    expect(file.totals.multisigs.with_a_post_quantum_member).toBe(1);
  });

  it('takes the threshold and the members as read now, and stops at a controller of another kind or that was not read', async () => {
    const file = await build([program('A', { threshold: 1, members: 1, voters: 1 })], [[M1, v4(M1, [ed[0], ed[1], ed[2]], 3)]]);
    expect(file.multisigs[0]).toMatchObject({ threshold: 3, voters: 3, members: 3 });
    await expect(build([program('A', { kind: 'squads_v3' })], [[M1, v4(M1, ed.slice(0, 3))]])).rejects.toThrow(/squads_v4 as read now and squads_v3/);
    await expect(build([program('A')], [])).rejects.toThrow(/was not read/);
  });

  it('keeps one entry per read in the history, this one last', () => {
    const read = { schema: SCHEMA, read_at: 'now', slot: 9, totals: {}, programs: [] };
    expect(fileOf(read, [{ slot: 1 }]).history).toEqual([{ slot: 1 }, { schema: SCHEMA, read_at: 'now', slot: 9, totals: {} }]);
  });
});

describe('the read of the upgrade authorities', () => {
  const [A, B, C, DATA_A, DATA_B] = off.slice(40);
  const readersOf = (accounts) => ({ readMany: async (addresses) => ({ slot: 7, accounts: addresses.map((a) => accounts[a] ?? null) }) });
  const accounts = {
    [A]: { owner: LOADER_UPGRADEABLE, bytes: programAccountBytes(DATA_A) },
    [B]: { owner: LOADER_UPGRADEABLE, bytes: programAccountBytes(DATA_B) },
    [C]: { owner: BPF_LOADER_2, bytes: new Uint8Array(4) },
    [DATA_A]: { owner: LOADER_UPGRADEABLE, bytes: programDataBytes({ slot: 1, authority: ed[0] }) },
    [DATA_B]: { owner: LOADER_UPGRADEABLE, bytes: programDataBytes({ slot: 1 }) },
  };

  it('reads the authority, null where nobody can upgrade', async () => {
    const { authorities, slot } = await readAuthorities(readersOf(accounts), [A, B, C]);
    expect([...authorities.entries()].sort()).toEqual([[A, ed[0]], [B, null], [C, null]].sort());
    expect(slot).toBe(7);
  });

  it('stops at a program without an account, and at one whose ProgramData is missing', async () => {
    await expect(readAuthorities(readersOf({}), [A])).rejects.toThrow(/has no account/);
    await expect(readAuthorities(readersOf({ [A]: accounts[A] }), [A])).rejects.toThrow(/was not read/);
  });
});
