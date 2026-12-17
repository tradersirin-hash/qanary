// The committed atlas.json and controllers.json, offline: every reference resolves, every total recomputes from the rows,
// the authorities derive from their groups, no signer key is listed, and the wording rules hold. This file is .mjs so
// that tsc needs no declarations for the engine's modules.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOTES } from '../../scripts/atlas.mjs';
import { signsAs } from '../lib/authority/classify.mjs';
import { coralSignerPda } from '../lib/authority/coral.mjs';
import { isAddress, keyKind } from '../lib/authority/keys.mjs';
import { riskWordingHits } from '../riskWording.ts';
import { ATLAS, GROUPS, PROGRAMS, protocolsOn } from './atlas.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const text = read('./atlas.json');
const CONTROLLERS = JSON.parse(read('./controllers.json'));
const inputs = JSON.parse(read('../../../docs/readiness/inputs-2026-12.json'));
const { totals, protocols, programs, groups, signer_key_spread: spread } = ATLAS;

const COUNTS = ['threshold', 'voters', 'members', 'time_lock_seconds', 'config_authority_kind'];
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const ids = (list) => list.map((x) => x.id);
const sum = (list, of) => list.reduce((n, x) => n + of(x), 0);
const isSorted = (list) => list.every((x, i) => i === 0 || list[i - 1] < x);
const fields = (o) => Object.keys(o).join();

describe('atlas.json: protocols and programs', () => {
  it('has the protocols of the census inputs, in alphabetical order whatever the case', () => {
    expect(protocols.map((p) => p.name).sort()).toEqual(inputs.programs.map((p) => p.protocol).sort());
    expect(isSorted(protocols.map((p) => p.name.toLowerCase()))).toBe(true);
  });

  it('lists the programs each protocol runs and uses as the inputs do', () => {
    for (const source of inputs.programs) {
      const p = protocols.find((x) => x.name === source.protocol);
      expect(p.category, p.name).toBe(source.category);
      const links = [...source.program_ids.map(({ id }) => ({ id, relation: 'own' })), ...(source.uses_programs ?? []).map(({ id }) => ({ id, relation: 'uses' }))];
      expect(p.programs, p.name).toEqual(links);
    }
  });

  it('gives each protocol a slug that works as an element id and a link fragment', () => {
    for (const p of protocols) expect(p.slug).toMatch(/^[a-z][a-z0-9-]*$/);
    expect(new Set(protocols.map((p) => p.slug)).size).toBe(protocols.length);
  });

  it('resolves every program id, and lists no program that no protocol has', () => {
    expect(new Set(protocols.flatMap((p) => ids(p.programs)))).toEqual(new Set(PROGRAMS.keys()));
    expect(PROGRAMS.size).toBe(programs.length);
    expect(isSorted(ids(programs))).toBe(true);
  });

  it('gives each program a short label that reads on its own', () => {
    for (const { id, label } of programs) {
      expect(label, id).toMatch(/\bprogram\b/);
      expect(label, id).not.toMatch(/^\s|\s$|[:;]|this protocol/);
      expect(label.length, label).toBeLessThanOrEqual(80);
    }
  });
});

describe('atlas.json: notes', () => {
  it('says under Drift that its exchange now runs on a program the list does not have', () => {
    const { note } = protocols.find((p) => p.slug === 'drift');
    expect(note.text).toContain('Velocity, a separate program');
    for (const p of protocols) expect(p.note, p.name).toEqual(NOTES[p.slug] ?? null);
    for (const p of protocols) if (p.note?.program) expect([isAddress(p.note.program), PROGRAMS.has(p.note.program)], p.name).toEqual([true, false]);
  });
});

describe('atlas.json: control', () => {
  it('states who controls each program in the terms of its kind', () => {
    for (const { id, authority, control: c } of programs) {
      const multisig = ['squads_v4', 'squads_v3', 'coral'].includes(c.kind);
      expect(authority === null, id).toBe(c.kind === 'none');
      if (authority !== null) expect(keyKind(authority), id).toBe(c.kind === 'key' ? 'single_key' : 'pda');
      expect(c.group !== null, id).toBe(multisig || c.kind === 'governance');
      expect(c.controller_program !== null, id).toBe(c.kind === 'program');
      expect(c.evidence, id).toBe(c.group ? 'derived' : c.kind === 'program' ? 'inferred' : null);
      expect(c.time_lock_seconds !== null, id).toBe(c.kind === 'squads_v4');
      if (c.config_authority_kind !== null) expect(c.kind, id).toBe('squads_v4');
      if (c.config_authority_control !== null) expect([c.config_authority_kind, ['governance', 'multisig']], id).toEqual(['pda', expect.arrayContaining([c.config_authority_control])]);
      for (const n of ['threshold', 'voters', 'members']) expect(Number.isInteger(c[n]), `${id} ${n}`).toBe(multisig);
      if (multisig) expect(1 <= c.threshold && c.threshold <= c.voters && c.voters <= c.members, id).toBe(true);
    }
  });

  it('has one group per controller account, with the counts and the programs of its rows', () => {
    expect(new Set(GROUPS.keys())).toEqual(new Set(programs.flatMap((p) => p.control.group ?? [])));
    expect(GROUPS.size).toBe(groups.length);
    for (const g of groups) {
      const rows = programs.filter((p) => p.control.group === g.address);
      expect(g.programs, g.address).toEqual(ids(rows));
      for (const { control } of rows) expect({ type: control.kind, ...pick(control, COUNTS) }, g.address).toEqual(pick(g, ['type', ...COUNTS]));
      expect(g.ed25519_keys === null, g.address).toBe(g.type === 'governance');
      expect(g.ed25519_keys ?? 0, g.address).toBeLessThanOrEqual(g.members ?? 0);
      if (g.type === 'governance') expect(g.signer_fingerprint, g.address).toBeNull();
      else expect(g.signer_fingerprint, g.address).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('has authorities that derive from the Squads and Coral groups named for them', async () => {
    for (const { id, authority, control: c } of programs) {
      if (c.kind === 'coral') expect(await coralSignerPda(c.group), id).toBe(authority);
      else if (c.kind.startsWith('squads')) expect(await signsAs({ type: c.kind, multisig: c.group }, authority), id).not.toBeNull();
    }
  });
});

describe('atlas.json: changes and dates', () => {
  it('orders the reads, and dates no deploy after the read', () => {
    expect(ATLAS.before_slot).toBeLessThan(ATLAS.slot);
    expect(ATLAS.slot).toBeLessThanOrEqual(ATLAS.members_slot);
    for (const at of [ATLAS.read_at, ATLAS.before_read_at]) expect(new Date(at).toISOString()).toBe(at);
    for (const { id, last_deploy_slot: slot, last_deploy_date: date, changes } of programs) {
      expect(slot ?? 0, id).toBeLessThanOrEqual(ATLAS.slot);
      // A slot that moved since the earlier read is later than that read.
      if (changes?.redeployed) expect(slot, id).toBeGreaterThan(ATLAS.before_slot);
      if (date === null) continue;
      expect(slot, id).not.toBeNull();
      expect(date, id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(date <= ATLAS.read_at.slice(0, 10), id).toBe(true);
      expect(date >= ATLAS.before_read_at.slice(0, 10) || slot <= ATLAS.before_slot, id).toBe(true);
    }
  });

  it('calls an authority or a group changed only when the two reads differ', () => {
    for (const p of programs) if (p.changes?.authority) expect(p.changes.authority.before, p.id).not.toBe(p.authority);
    for (const g of groups) {
      const { before, signers_changed: changed, signers_added: added, signers_removed: removed } = g;
      if (before === null) expect([changed, added, removed], g.address).toEqual([null, null, null]);
      if (added !== null) expect([before.members + added - removed, added + removed > 0], g.address).toEqual([g.members, changed]);
      if (before && before.members !== g.members) expect(changed, g.address).toBe(true);
    }
  });
});

describe('atlas.json: signer keys', () => {
  /** The protocols that run a group's programs; the group itself when none of the listed ones does. */
  const teamsOf = (g) => {
    const run = protocols.filter((p) => p.programs.some((x) => x.relation === 'own' && g.programs.includes(x.id))).map((p) => p.slug);
    return run.length > 0 ? run : [g.address];
  };

  it('counts the keys two groups have in common once, the same from both sides', () => {
    for (const g of groups) {
      expect(new Set(g.shared_keys.map((s) => s.group)).size).toBe(g.shared_keys.length);
      for (const { group, keys } of g.shared_keys) {
        const other = GROUPS.get(group);
        expect(group).not.toBe(g.address);
        expect(other.shared_keys.find((s) => s.group === g.address)?.keys, `${g.address} and ${group}`).toBe(keys);
        expect(keys).toBeGreaterThan(0);
        expect(keys).toBeLessThanOrEqual(Math.min(g.members, other.members));
      }
    }
  });

  it('has the same fingerprint on two groups exactly when they have every key in common', () => {
    for (const [i, a] of groups.entries()) {
      for (const b of groups.slice(i + 1)) {
        if (a.members === null || b.members === null) continue;
        const common = a.shared_keys.find((s) => s.group === b.address)?.keys ?? 0;
        expect(a.signer_fingerprint === b.signer_fingerprint, `${a.address} and ${b.address}`).toBe(common === a.members && common === b.members);
      }
    }
  });

  it('has a spread of keys over groups that adds up to the members and to the pairs', () => {
    expect(sum(spread, (s) => s.groups * s.keys)).toBe(sum(groups, (g) => g.members ?? 0));
    expect(sum(spread, (s) => s.groups * (s.groups - 1) * s.keys)).toBe(sum(groups, (g) => sum(g.shared_keys, (s) => s.keys)));
  });

  it('splits the spread by protocol as the pairs of multisigs allow', () => {
    for (const s of spread) expect(s.within_one_protocol, s.groups).toBeLessThanOrEqual(s.keys);
    expect(spread.find((s) => s.groups === 1)).toMatchObject({ within_one_protocol: spread.find((s) => s.groups === 1).keys });
    // Keys in common, summed over the pairs of multisigs of different protocols. A key that spans protocols on n groups is
    // in at least n - 1 of those pairs and in at most all of its own.
    const across = sum(groups, (g) => sum(g.shared_keys, (s) => (teamsOf(g).some((team) => teamsOf(GROUPS.get(s.group)).includes(team)) ? 0 : s.keys))) / 2;
    const spanning = spread.map((s) => ({ n: s.groups, keys: s.keys - s.within_one_protocol }));
    expect(across).toBeGreaterThanOrEqual(sum(spanning, (s) => (s.n - 1) * s.keys));
    expect(across).toBeLessThanOrEqual(sum(spanning, (s) => ((s.n * (s.n - 1)) / 2) * s.keys));
  });

  it('lists no signer key: only known fields, and every address is a program, an authority or a controller account', () => {
    const counts = COUNTS.join();
    const control = `kind,group,controller_program,${counts},config_authority_control,evidence`;
    expect(fields(ATLAS)).toBe('read_at,slot,before_read_at,before_slot,members_slot,totals,signer_key_spread,protocols,programs,groups');
    for (const p of protocols) {
      expect(fields(p)).toBe('name,slug,category,programs,note');
      if (p.note) expect(fields(p.note)).toBe('text,program');
      for (const x of p.programs) expect(fields(x)).toBe('id,relation');
    }
    for (const p of programs) {
      expect(fields(p)).toBe('id,label,authority,control,last_deploy_slot,last_deploy_date,changes');
      expect(fields(p.control)).toBe(control);
      if (p.changes) expect(fields(p.changes)).toBe('redeployed,authority');
      if (p.changes?.authority) expect([fields(p.changes.authority), fields(p.changes.authority.control)]).toEqual(['before,control', control]);
    }
    for (const g of groups) {
      expect(fields(g)).toBe(`address,type,${counts},ed25519_keys,signer_fingerprint,programs,shared_keys,before,signers_changed,signers_added,signers_removed`);
      if (g.before) expect(fields(g.before)).toBe(counts);
      for (const s of g.shared_keys) expect(fields(s)).toBe('group,keys');
    }
    for (const s of spread) expect(fields(s)).toBe('groups,keys,within_one_protocol');
    for (const [name, n] of Object.entries(totals)) expect(Number.isInteger(n), name).toBe(true);

    const earlier = programs.flatMap((p) => p.changes?.authority ?? []);
    const known = new Set([
      ...programs.flatMap((p) => [p.id, p.authority]),
      ...earlier.map((e) => e.before),
      ...[...programs, ...earlier].flatMap((x) => [x.control.group, x.control.controller_program]),
      ...protocols.map((p) => p.note?.program),
    ]);
    const addresses = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]).filter(isAddress);
    expect(addresses.length).toBeGreaterThan(programs.length);
    expect(addresses.filter((a) => !known.has(a))).toEqual([]);
  });
});

describe('atlas.json: totals and wording', () => {
  it('has totals that recompute from the rows', () => {
    const shared = new Set(ids(programs).filter((id) => protocolsOn(id).length > 1));
    const count = (list, test) => list.filter(test).length;
    const { signer_keys_ed25519: ed25519, ...rest } = totals;
    expect(rest).toEqual({
      protocols: protocols.length,
      programs: programs.length,
      protocols_using_another_teams_program: count(protocols, (p) => p.programs.some((x) => x.relation === 'uses')),
      programs_used_by_several_protocols: shared.size,
      protocols_on_those_programs: count(protocols, (p) => p.programs.some((x) => shared.has(x.id))),
      groups: groups.length,
      signer_keys: sum(spread, (s) => s.keys),
      signer_keys_on_several_groups: sum(spread, (s) => (s.groups > 1 ? s.keys : 0)),
      signer_keys_across_protocols: sum(spread, (s) => s.keys - s.within_one_protocol),
      programs_redeployed: count(programs, (p) => p.changes?.redeployed === true),
      programs_with_a_new_authority: count(programs, (p) => Boolean(p.changes?.authority)),
      groups_with_changed_signers: count(groups, (g) => g.signers_changed === true),
    });
    // The rows give the Ed25519 total exactly when every member of every group is an Ed25519 key.
    expect(ed25519).toBeLessThanOrEqual(totals.signer_keys);
    expect(ed25519 === totals.signer_keys).toBe(groups.every((g) => g.ed25519_keys === g.members));
  });

  it('uses none of the wording the site never publishes', () => {
    expect(riskWordingHits(text)).toEqual([]);
    expect(text).not.toMatch(/\b(weak|weakest|danger|warning|exposed|first|only|unique)\b/i);
  });
});

describe('controllers.json', () => {
  it('maps program-derived addresses to other addresses, in order, and holds nothing else', () => {
    expect(isSorted(Object.keys(CONTROLLERS))).toBe(true);
    for (const [authority, account] of Object.entries(CONTROLLERS)) {
      expect(keyKind(authority)).toBe('pda');
      expect(isAddress(account), authority).toBe(true);
      expect(account).not.toBe(authority);
    }
  });

  it('agrees with atlas.json: every derived controller, and no other authority of a listed program', () => {
    for (const { id, authority, control } of programs) {
      if (control.evidence === 'derived') expect(CONTROLLERS[authority], id).toBe(control.group);
      else if (authority) expect(CONTROLLERS, id).not.toHaveProperty(authority);
    }
  });
});
