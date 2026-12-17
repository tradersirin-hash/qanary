import { describe, expect, it } from 'vitest';
import { coralBytes, governanceBytes, key, KEYS, squadsV3Bytes, squadsV4Bytes } from '../src/lib/authority/fixtures/vectors.mjs';
import { CORAL_MULTISIG, SPL_GOVERNANCE, SQUADS_V3, SQUADS_V4 } from '../src/lib/authority/constants.mjs';
import { coralSignerFromNonce } from '../src/lib/authority/coral.mjs';
import { nativeTreasuryPda } from '../src/lib/authority/governance.mjs';
import { RpcError } from '../src/lib/authority/rpc.mjs';
import { v3AuthorityPda, v4VaultPda } from '../src/lib/authority/squads.mjs';
import { signerFingerprint } from '../src/lib/signerFingerprint.ts';
import {
  buildAtlas, confirmControllers, controllersOf, controlOf, countsOf, derivedAuthorities, labelsOf, protocolsOf, readDates, refuseSignerKeys, signerOverlap, stillDerived,
} from './atlas.mjs';

// Synthetic rows in the shape readiness.mjs writes, and accounts built from the documented layouts. No network.
const member = (n, extra) => ({ address: key(n), kind: 'single_key', initiate: true, vote: true, execute: true, ...extra });
const v4 = (multisig, extra = {}) => ({
  class: 'squads_v4',
  address: key(200),
  controller: {
    name: 'Squads v4', program: SQUADS_V4, multisig, vault_index: 0, threshold: 2, time_lock_seconds: 0, members: 3, voters: 3,
    member_kinds: { single_key: 3, pda: 0, burned: 0 }, config_authority: null, verified: true, evidence: 'derived', tx: 'sig', ...extra,
  },
});
const v3 = (multisig, extra = {}) => ({
  class: 'squads_v3',
  address: key(201),
  controller: { name: 'Squads v3', program: SQUADS_V3, multisig, authority_index: 1, threshold: 2, members: 3, time_lock_seconds: null, verified: true, evidence: 'derived', ...extra },
});
const inferred = { class: 'pda_other', address: key(202), controller: { program: key(90), evidence: 'cpi_signer', verified: false, tx: 'sig' } };
const governance = {
  class: 'spl_governance',
  address: key(203),
  controller: { name: 'SPL Governance', program: SPL_GOVERNANCE, governance: key(91), verified: true, evidence: 'derived' },
};

describe('protocolsOf', () => {
  it('sorts by name whatever the case, and makes slugs that can be fragments', () => {
    const inputs = {
      programs: [
        { protocol: 'beta', defillama_slug: 'beta', category: 'Dexs', program_ids: [{ id: 'B', role: 'b' }], uses_programs: [{ id: 'S', role: 's' }] },
        { protocol: 'Phase.cc', defillama_slug: 'phase.cc', category: 'Liquid Staking', program_ids: [] },
        { protocol: 'Alpha', defillama_slug: 'Alpha', category: 'Lending', program_ids: [{ id: 'A', role: 'a' }] },
      ],
    };
    const note = { text: 'Now called Alpha Two.', program: 'A2' };
    expect(protocolsOf(inputs, { alpha: note })).toEqual([
      { name: 'Alpha', slug: 'alpha', category: 'Lending', programs: [{ id: 'A', relation: 'own' }], note },
      { name: 'beta', slug: 'beta', category: 'Dexs', programs: [{ id: 'B', relation: 'own' }, { id: 'S', relation: 'uses' }], note: null },
      { name: 'Phase.cc', slug: 'phase-cc', category: 'Liquid Staking', programs: [], note: null },
    ]);
    // A note says what the list does not have. Once the list has it, someone has to look at the note again.
    expect(() => protocolsOf(inputs, { alpha: { ...note, program: 'S' } })).toThrow('the note on Alpha is out of date');
  });

  it('refuses a program listed twice and two equal slugs', () => {
    const p = (slug, ids) => ({ protocol: slug, defillama_slug: slug, category: 'x', program_ids: ids.map((id) => ({ id, role: id })) });
    expect(() => protocolsOf({ programs: [p('a', ['P', 'P'])] })).toThrow('lists a program twice');
    expect(() => protocolsOf({ programs: [p('a.b', ['P']), p('a-b', ['Q'])] })).toThrow('same slug');
  });
});

describe('labelsOf', () => {
  it('takes the text before the first colon, from the team that runs the program, unless a label is written by hand', () => {
    const inputs = {
      programs: [
        { program_ids: [], uses_programs: [{ id: 'S', role: 'S program (not operated by this protocol); holds x' }, { id: 'H', role: 'long' }] },
        { program_ids: [{ id: 'S', role: 'S program : custody: more' }] },
      ],
    };
    expect(Object.fromEntries(labelsOf(inputs, { H: 'By hand' }))).toEqual({ S: 'S program', H: 'By hand' });
  });
});

describe('controlOf', () => {
  const none = {
    group: null, controller_program: null, threshold: null, voters: null, members: null, time_lock_seconds: null, config_authority_kind: null, config_authority_control: null, evidence: null,
  };

  it('reads each kind of control from a census row', () => {
    expect(controlOf({ class: 'none', address: null })).toEqual({ kind: 'none', ...none });
    expect(controlOf({ class: 'single_key', address: key(1) })).toEqual({ kind: 'key', ...none });
    expect(controlOf(v4(key(2), { voters: 2, time_lock_seconds: 3600, config_authority: { address: key(3), kind: 'pda', class: 'pda_unknown' } }))).toEqual({
      kind: 'squads_v4', ...none, group: key(2), threshold: 2, voters: 2, members: 3, time_lock_seconds: 3600, config_authority_kind: 'pda', evidence: 'derived',
    });
    expect(controlOf(v3(key(4)))).toEqual({ kind: 'squads_v3', ...none, group: key(4), threshold: 2, voters: 3, members: 3, evidence: 'derived' });
    expect(controlOf({ ...v3(key(5)), class: 'pda_other' })).toMatchObject({ kind: 'coral', group: key(5), voters: 3 });
    expect(controlOf(governance)).toEqual({ kind: 'governance', ...none, group: key(91), evidence: 'derived' });
    expect(controlOf(inferred)).toEqual({ kind: 'program', ...none, controller_program: key(90), evidence: 'inferred' });
  });

  it('names who signs for a config authority only when the census verified it', () => {
    const controlled = (config) => controlOf(v4(key(2), { config_authority: { address: key(3), kind: 'pda', ...config } })).config_authority_control;
    expect(controlled({ class: 'spl_governance', controller: governance.controller })).toBe('governance');
    expect(controlled({ class: 'squads_v3', controller: v3(key(4)).controller })).toBe('multisig');
    expect(controlled({ class: 'pda_other', controller: inferred.controller })).toBeNull();
    expect(controlled({ class: 'pda_unknown', controller: { owner: null, seen_with: [], examined_transactions: 0, signatures_found: 0 } })).toBeNull();
    expect(controlled({ class: 'single_key', kind: 'single_key' })).toBeNull();
    expect(controlled({ class: 'spl_governance', controller: { ...governance.controller, verified: false } })).toBeNull();
    // Its own vault signs only after a vote of its own members, which is not "another multisig".
    expect(() => controlled({ class: 'squads_v4', controller: v4(key(2)).controller })).toThrow('its own vault');
  });

  it('keeps "no time lock" (0) apart from "none to set" and "not determined" (null)', () => {
    expect(controlOf(v4(key(2))).time_lock_seconds).toBe(0);
    expect(controlOf(v3(key(2))).time_lock_seconds).toBeNull();
    expect(controlOf(inferred).time_lock_seconds).toBeNull();
  });

  it('refuses a class it has no kind for and a multisig that was not verified', () => {
    for (const cls of ['pda_unknown', 'error', 'missing', 'closed', 'builtin']) expect(() => controlOf({ class: cls, address: key(1) }), cls).toThrow(cls);
    expect(() => controlOf(v4(key(2), { verified: false }))).toThrow('not verified');
  });
});

describe('derivedAuthorities', () => {
  it('collects every derived authority once, nested ones included, and no inferred one', () => {
    const derivedFrom = (address, controller) => ({ address, class: 'x', controller: { program: key(92), verified: true, evidence: 'derived', ...controller } });
    const results = {
      programs: [
        { program_id: 'P', upgrade_authority: v4(key(10), { config_authority: { ...governance, kind: 'pda' } }) },
        { program_id: 'Q', upgrade_authority: v4(key(10)) },
        { program_id: 'R', upgrade_authority: inferred },
        { program_id: 'I', upgrade_authority: { address: null, class: 'none' } },
      ],
      mints: [
        {
          mint_authority: derivedFrom(key(204), { pool: key(93) }),
          freeze_authority: {
            address: key(205), class: 'pda_other',
            controller: { ...inferred.controller, program_upgrade: { class: 'squads_v3', upgrade_authority: key(201), controller: v3(key(11)).controller } },
          },
          extensions: [{ authorities: [derivedFrom(key(206), { multisig: key(12) })] }],
        },
      ],
    };
    const derived = derivedAuthorities(results);
    expect(controllersOf(derived)).toEqual({ [key(200)]: key(10), [key(203)]: key(91), [key(204)]: key(93), [key(201)]: key(11), [key(206)]: key(12) });
    expect([...derived.keys()]).toEqual([...derived.keys()].sort());
    expect(derived.get(key(204)).program).toBe(key(92));
  });

  it('refuses one authority with two controllers, and leaves out an address that is the controller account itself', () => {
    expect(() => derivedAuthorities({ programs: [{ upgrade_authority: v4(key(10)) }, { upgrade_authority: v4(key(11)) }], mints: [] })).toThrow('two accounts');
    const self = { ...v4(key(10), { evidence: 'account_owner' }), address: key(10) };
    expect(derivedAuthorities({ programs: [{ upgrade_authority: self }], mints: [] }).size).toBe(0);
  });
});

describe('confirmControllers', () => {
  const ms = key(20);
  const members = [1, 2, 3].map((n) => ({ key: key(n), mask: n === 3 ? 1 : 7 }));
  const accounts = new Map([
    [ms, { owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold: 2, timeLock: 60, configAuthority: KEYS.pda, members }) }],
    [key(21), { owner: SQUADS_V3, bytes: squadsV3Bytes({ threshold: 2, keys: [key(1), key(2)] }) }],
    [key(22), { owner: SPL_GOVERNANCE, bytes: governanceBytes() }],
  ]);
  const asked = (authority, account, program) => new Map([[authority, { account, program }]]);

  it('decodes each account and accepts the authorities that derive from it', async () => {
    const facts = await confirmControllers(
      new Map([
        ...asked(await v4VaultPda(ms, 1), ms, SQUADS_V4),
        ...asked(await v3AuthorityPda(key(21), 2), key(21), SQUADS_V3),
        ...asked(await nativeTreasuryPda(SPL_GOVERNANCE, key(22)), key(22), SPL_GOVERNANCE),
      ]),
      accounts,
    );
    expect(countsOf(facts.get(ms))).toEqual({ threshold: 2, voters: 2, members: 3, time_lock_seconds: 60, config_authority_kind: 'pda' });
    expect(countsOf(facts.get(key(21)))).toEqual({ threshold: 2, voters: 2, members: 2, time_lock_seconds: null, config_authority_kind: null });
    expect(countsOf(facts.get(key(22)))).toEqual({ threshold: null, voters: null, members: null, time_lock_seconds: null, config_authority_kind: null });
  });

  it('refuses an authority that does not derive from the account, and an account that is gone or holds something else', async () => {
    await expect(confirmControllers(asked(await v4VaultPda(key(23), 0), ms, SQUADS_V4), accounts)).rejects.toThrow('does not derive');
    const vault = asked(await v4VaultPda(ms, 0), ms, SQUADS_V4);
    for (const account of [null, { owner: SQUADS_V4, bytes: new Uint8Array(200) }, { owner: key(9), bytes: accounts.get(ms).bytes }]) {
      await expect(confirmControllers(vault, new Map([[ms, account]]))).rejects.toThrow('does not derive');
    }
  });

  it('refuses a Coral multisig whose stored nonce signs as another address', async () => {
    const coral = key(24);
    const nonces = [];
    for (let n = 255; nonces.length < 2; n--) if (await coralSignerFromNonce(coral, n)) nonces.push(n);
    const read = new Map([[coral, { owner: CORAL_MULTISIG, bytes: coralBytes({ owners: [key(1)], nonce: nonces[0] }) }]]);
    const signer = async (nonce) => asked(await coralSignerFromNonce(coral, nonce), coral, CORAL_MULTISIG);
    expect((await confirmControllers(await signer(nonces[0]), read)).get(coral).type).toBe('coral');
    await expect(confirmControllers(await signer(nonces[1]), read)).rejects.toThrow('does not derive');
  });
});

describe('stillDerived', () => {
  it('keeps the earlier entries whose account still derives them, forks included, and drops the others', async () => {
    const fork = key(30);
    const accounts = new Map([
      [key(20), { owner: SQUADS_V4, bytes: squadsV4Bytes({ threshold: 1, members: [{ key: key(1), mask: 7 }] }) }],
      [key(21), { owner: SQUADS_V3, bytes: squadsV3Bytes({ threshold: 1, keys: [key(1)] }) }],
      [key(22), { owner: fork, bytes: governanceBytes() }],
      [key(23), null],
      [key(24), { owner: key(9), bytes: new Uint8Array(200) }],
    ]);
    const vault = await v4VaultPda(key(20), 0);
    const authority = await v3AuthorityPda(key(21), 1);
    const treasury = await nativeTreasuryPda(fork, key(22));
    const listed = new Map([
      [authority, key(21)], [vault, key(20)], [treasury, key(22)],
      [await v4VaultPda(key(23), 0), key(23)], [await v4VaultPda(key(24), 0), key(24)], [await v4VaultPda(key(25), 0), key(20)], [key(20), key(20)],
    ]);
    const kept = await stillDerived(listed, accounts);
    expect(Object.fromEntries(kept)).toEqual({
      [authority]: { account: key(21), program: SQUADS_V3 }, [vault]: { account: key(20), program: SQUADS_V4 }, [treasury]: { account: key(22), program: fork },
    });
    // controllers.json lists them in the order of the authorities, whatever the order they were found in.
    expect(Object.keys(controllersOf(kept))).toEqual([authority, vault, treasury].sort());
  });
});

describe('signerOverlap', () => {
  it('counts keys in common per pair, the spread and the Ed25519 keys, and returns no key', () => {
    const o = signerOverlap(
      new Map([
        ['A', [member(1), member(2), member(3), member(3)]],
        ['B', [member(2), member(3), member(4, { kind: 'pda' })]],
        ['C', [member(3), member(5)]],
        ['G', []],
      ]),
    );
    expect(Object.fromEntries(o.shared)).toEqual({
      A: [{ group: 'B', keys: 2 }, { group: 'C', keys: 1 }],
      B: [{ group: 'A', keys: 2 }, { group: 'C', keys: 1 }],
      C: [{ group: 'A', keys: 1 }, { group: 'B', keys: 1 }],
      G: [],
    });
    // Without teams each group counts for itself, so a key on two of them is on two teams' multisigs.
    expect(o.spread).toEqual([{ groups: 1, keys: 3, within_one_protocol: 3 }, { groups: 2, keys: 1, within_one_protocol: 0 }, { groups: 3, keys: 1, within_one_protocol: 0 }]);
    expect([o.keys, o.ed25519Keys]).toEqual([5, 4]);
    expect(Object.fromEntries(o.ed25519)).toEqual({ A: 3, B: 2, C: 2, G: 0 });
    const out = JSON.stringify([[...o.shared], [...o.ed25519], o.spread]);
    for (const n of [1, 2, 3, 4, 5]) expect(out).not.toContain(key(n));
  });

  it('tells keys on several multisigs of one protocol from keys on those of different ones', () => {
    const groups = new Map([['A', [member(1), member(2), member(3)]], ['B', [member(1), member(2), member(4)]], ['C', [member(2), member(3)]], ['D', [member(4)]]]);
    const spread = (teams) => signerOverlap(groups, new Map(teams)).spread;
    // Key 1 is on A and B, 2 on A, B and C, 3 on A and C, 4 on B and D.
    expect(spread([['A', ['one']], ['B', ['one']], ['C', ['two']], ['D', ['one', 'two']]])).toEqual([{ groups: 2, keys: 3, within_one_protocol: 2 }, { groups: 3, keys: 1, within_one_protocol: 0 }]);
    // D acts for no listed protocol, so it is nobody else's team.
    expect(spread([['A', ['one']], ['B', ['one']], ['C', ['one']]])).toEqual([{ groups: 2, keys: 3, within_one_protocol: 2 }, { groups: 3, keys: 1, within_one_protocol: 1 }]);
  });
});

describe('buildAtlas', () => {
  const own = (id) => ({ id, role: `${id} program: holds things` });
  const inputs = () => ({
    programs: [
      { protocol: 'Two', defillama_slug: 'two', category: 'Dexs', program_ids: [own('P2')], uses_programs: [own('P1')] },
      { protocol: 'One', defillama_slug: 'one', category: 'Lending', program_ids: [own('P1'), own('P3')] },
      { protocol: 'Three', defillama_slug: 'three', category: 'Lending', program_ids: [own('P4')] },
    ],
  });
  const row = (id, slot, authority) => ({ program_id: id, last_deploy_slot: slot, upgrade_authority: authority });
  const [M1, M2, OLD] = [key(30), key(31), key(32)];
  const four = { members: 4, voters: 4 };
  const run = () => ({
    inputs: inputs(),
    results: {
      read_at: '2026-12-16T00:00:00.000Z',
      slot: 2000,
      programs: [row('P1', 1500, v4(M1, { voters: 2 })), row('P2', 900, v3(M2)), row('P3', 800, v4(M1, { voters: 2 })), row('P4', null, { class: 'none', address: null })],
      mints: [],
    },
    before: {
      read_at: '2026-11-07T00:00:00.000Z',
      slot: 1000,
      programs: [row('P1', 700, v4(M1, four)), row('P2', 900, { ...v3(OLD), address: key(210) }), row('P3', 800, v4(M1, four))],
      mints: [],
    },
    facts: new Map([
      [M1, { type: 'squads_v4', multisig: M1, threshold: 2, timeLockSeconds: 0, configAuthority: null, members: [member(1), member(2), member(3, { vote: false })] }],
      [M2, { type: 'squads_v3', multisig: M2, threshold: 2, members: [member(3), member(4), member(5, { kind: 'pda' })] }],
    ]),
    membersSlot: 2001,
    deployDates: new Map([[1500, '2026-12-01'], [900, '2026-10-01'], [800, null]]),
    signers: new Map([[M1, { changed: true, added: 1, removed: 2 }]]),
  });

  it('joins the list, both reads and the keys read now', async () => {
    const a = await buildAtlas(run());
    expect(a).toMatchObject({ read_at: '2026-12-16T00:00:00.000Z', slot: 2000, before_read_at: '2026-11-07T00:00:00.000Z', before_slot: 1000, members_slot: 2001 });
    expect(a.protocols.map((p) => p.name)).toEqual(['One', 'Three', 'Two']);
    expect(a.programs.map((p) => [p.id, p.label, p.last_deploy_slot, p.last_deploy_date])).toEqual([
      ['P1', 'P1 program', 1500, '2026-12-01'],
      ['P2', 'P2 program', 900, '2026-10-01'],
      ['P3', 'P3 program', 800, null],
      ['P4', 'P4 program', null, null],
    ]);
    expect(a.programs.map((p) => p.changes)).toEqual([
      { redeployed: true, authority: null },
      { redeployed: false, authority: { before: key(210), control: controlOf(v3(OLD)) } },
      { redeployed: false, authority: null },
      null,
    ]);
    const counts = { threshold: 2, voters: 3, members: 3, time_lock_seconds: 0, config_authority_kind: null };
    // Key 3 cannot vote on M1, and it is one of its signers all the same.
    expect(a.groups).toEqual([
      {
        address: M1, type: 'squads_v4', ...counts, voters: 2, ed25519_keys: 3, signer_fingerprint: await signerFingerprint([1, 2, 3].map(key)), programs: ['P1', 'P3'],
        shared_keys: [{ group: M2, keys: 1 }],
        before: { ...counts, ...four }, signers_changed: true, signers_added: 1, signers_removed: 2,
      },
      {
        address: M2, type: 'squads_v3', ...counts, time_lock_seconds: null, ed25519_keys: 2, signer_fingerprint: await signerFingerprint([3, 4, 5].map(key)), programs: ['P2'],
        shared_keys: [{ group: M1, keys: 1 }],
        before: null, signers_changed: null, signers_added: null, signers_removed: null,
      },
    ]);
    expect(a.totals).toEqual({
      protocols: 3,
      programs: 4,
      protocols_using_another_teams_program: 1,
      programs_used_by_several_protocols: 1,
      protocols_on_those_programs: 2,
      groups: 2,
      signer_keys: 5,
      signer_keys_ed25519: 4,
      signer_keys_on_several_groups: 1,
      signer_keys_across_protocols: 1,
      programs_redeployed: 1,
      programs_with_a_new_authority: 1,
      groups_with_changed_signers: 1,
    });
  });

  it('counts a multisig for the protocols that run its programs, not for those that use them', async () => {
    const r = run();
    expect((await buildAtlas(r)).signer_key_spread).toEqual([{ groups: 1, keys: 4, within_one_protocol: 4 }, { groups: 2, keys: 1, within_one_protocol: 0 }]);
    // Both multisigs now act for One, and Two only uses a program of each.
    Object.assign(r.inputs.programs[0], { program_ids: [], uses_programs: [own('P1'), own('P2')] });
    r.inputs.programs[1].program_ids.push(own('P2'));
    const a = await buildAtlas(r);
    expect(a.signer_key_spread[1]).toEqual({ groups: 2, keys: 1, within_one_protocol: 1 });
    expect(a.totals).toMatchObject({ signer_keys_on_several_groups: 1, signer_keys_across_protocols: 0 });
  });

  it('calls the signers changed when their number differs, even where their transactions did not settle it', async () => {
    const r = run();
    r.signers.set(M1, { changed: null, added: null, removed: null });
    expect((await buildAtlas(r)).groups[0]).toMatchObject({ signers_changed: true, signers_added: null, signers_removed: null });
    for (const p of r.before.programs) if (p.upgrade_authority.class === 'squads_v4') Object.assign(p.upgrade_authority.controller, { members: 3, voters: 3 });
    expect((await buildAtlas(r)).groups[0].signers_changed).toBeNull();
  });

  it('keeps a governance as a group without counts or a fingerprint', async () => {
    const r = run();
    r.results.programs[3] = row('P4', 800, governance);
    r.facts.set(key(91), { type: 'governance', governance: key(91) });
    expect((await buildAtlas(r)).groups.find((g) => g.type === 'governance')).toEqual({
      address: key(91), type: 'governance', threshold: null, voters: null, members: null, time_lock_seconds: null, config_authority_kind: null,
      ed25519_keys: null, signer_fingerprint: null, programs: ['P4'], shared_keys: [], before: null, signers_changed: null, signers_added: null, signers_removed: null,
    });
  });

  it('refuses inputs, results and accounts that disagree', async () => {
    const cases = [
      ['changed since the results were read', (r) => r.facts.get(M1).members.pop()],
      ['changed since the results were read', (r) => Object.assign(r.facts.get(M1), { timeLockSeconds: 60 })],
      ['changed since the results were read', (r) => Object.assign(r.facts.get(M1), { configAuthority: { address: key(9), kind: 'single_key' } })],
      ['changed since the results were read', (r) => {
        // Another config authority of the same kind: what the results say about the first one does not hold for it.
        const config = (n) => ({ address: key(n), kind: 'pda' });
        for (const p of r.results.programs) if (p.upgrade_authority.class === 'squads_v4') p.upgrade_authority.controller.config_authority = config(8);
        Object.assign(r.facts.get(M1), { configAuthority: config(9) });
      }],
      ['is coral as read now', (r) => Object.assign(r.facts.get(M2), { type: 'coral' })],
      ['was not read', (r) => r.facts.delete(M2)],
      ['no row for program P4', (r) => r.results.programs.pop()],
      ['P5 of the results is not in the inputs', (r) => r.results.programs.push(row('P5', 1, v4(M1)))],
      ['not older', (r) => Object.assign(r.before, { slot: 2000 })],
      ['do not add up', (r) => r.signers.set(M1, { changed: false, added: 0, removed: 0 })],
    ];
    for (const [message, change] of cases) {
      const r = run();
      change(r);
      await expect(buildAtlas(r), message).rejects.toThrow(message);
    }
  });
});

describe('refuseSignerKeys', () => {
  it('stops a file that holds a member address, unless that address is an upgrade authority', () => {
    const facts = new Map([[key(30), { members: [member(1), member(2)] }], [key(31), { type: 'governance' }]]);
    expect(() => refuseSignerKeys(`"${key(2)}"`, facts, new Set())).toThrow('multisig member');
    expect(() => refuseSignerKeys(`"${key(2)}"`, facts, new Set([key(2)]))).not.toThrow();
    expect(() => refuseSignerKeys(`"${key(30)}"`, facts, new Set())).not.toThrow();
  });
});

describe('readDates', () => {
  const rpc = (reply) => ({
    async call(method, [slot]) {
      expect(method).toBe('getBlockTime');
      return reply(slot);
    },
  });

  it('gives UTC dates, and null where the RPC has no block or no time', async () => {
    const dates = await readDates(
      rpc((slot) => {
        if (slot === 1) return 1794732883;
        if (slot === 2) return null;
        throw new RpcError('cleaned up', { code: -32001 });
      }),
      [1, 2, 3],
    );
    expect([...dates]).toEqual([[1, '2026-11-15'], [2, null], [3, null]]);
  });

  it('does not turn a failed read into a missing date', async () => {
    const busy = () => {
      throw new RpcError('HTTP 429', { status: 429 });
    };
    await expect(readDates(rpc(busy), [1])).rejects.toThrow('429');
  });
});
