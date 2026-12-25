// The committed keys.json, offline: the totals recompute from the rows, the programs are those of the two lists, and no signer is
// in it. This file is .mjs so that tsc needs no declarations for the engine's modules.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SCHEMA, STATES } from '../../scripts/keys.mjs';
import { signsAs } from '../lib/authority/classify.mjs';
import { isAddress } from '../lib/authority/keys.mjs';
import { riskWordingHits } from '../riskWording.ts';
import { ATLAS } from './atlas.ts';
import { MULTISIGS, TRACKER } from './keys.ts';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const text = read('./keys.json');
const list = JSON.parse(read('../../../docs/readiness/infrastructure-2026-12.json'));
const { programs, multisigs, totals, history } = TRACKER;
const count = (rows, of) => rows.filter(of).length;
const isSorted = (rows) => rows.every((x, i) => i === 0 || rows[i - 1] < x);

describe('keys.json', () => {
  it('has every program of the Atlas and of the second list once, sorted by address', () => {
    expect(programs.filter((p) => p.atlas).map((p) => p.id).sort()).toEqual(ATLAS.programs.map((p) => p.id).sort());
    expect(programs.filter((p) => !p.atlas).map((p) => p.id).sort()).toEqual(list.programs.map((p) => p.id).sort());
    expect(isSorted(programs.map((p) => p.id))).toBe(true);
    expect(isSorted(multisigs.map((m) => m.address))).toBe(true);
  });

  it('gives each program a team and a label that reads on its own, and the page of the protocol that runs it', () => {
    const slugs = new Map(ATLAS.protocols.map((p) => [p.slug, p.name]));
    for (const p of programs) {
      expect(p.label, p.id).toMatch(/\bprogram\b/);
      expect(p.team, p.id).toBeTruthy();
      if (p.protocol) expect(slugs.get(p.protocol), p.id).toBe(p.team);
      expect(riskWordingHits(`${p.team} ${p.label}`)).toEqual([]);
    }
  });

  it('recomputes every total from the rows', () => {
    expect(totals.programs).toEqual({ total: programs.length, ...Object.fromEntries(STATES.map((s) => [s, count(programs, (p) => p.state === s)])) });
    expect(totals.multisigs).toEqual({
      total: multisigs.length,
      with_a_post_quantum_member: count(multisigs, (m) => m.post_quantum_member === 'yes'),
      not_determined: count(multisigs, (m) => m.post_quantum_member === 'not_determined'),
    });
    const { total, ...kinds } = totals.keys;
    expect(Object.values(kinds).reduce((a, b) => a + b, 0)).toBe(total);
    for (const m of multisigs) expect(m.programs, m.address).toBe(count(programs, (p) => p.group === m.address));
  });

  it('agrees with itself: each state follows from what controls the program', () => {
    const answer = { yes: 'post_quantum', no: 'ed25519', not_determined: 'not_determined' };
    for (const p of programs) {
      const multisig = MULTISIGS.get(p.group);
      const expected = p.kind === 'none' ? 'no_key' : p.kind === 'key' ? 'ed25519' : multisig ? answer[multisig.post_quantum_member] : 'not_determined';
      expect(p.state, p.id).toBe(expected);
      expect(p.authority === null, p.id).toBe(p.kind === 'none');
      if (multisig) expect(multisig.type, p.id).toBe(p.kind);
    }
  });

  it('holds only addresses it names a role for, and none of a signer', () => {
    const known = new Set([...programs.flatMap((p) => [p.id, p.authority, p.group]), ...multisigs.map((m) => m.address), ...TRACKER.reviewed_programs]);
    const found = [...text.matchAll(/"([1-9A-HJ-NP-Za-km-z]{32,44})"/g)].map((m) => m[1]).filter(isAddress);
    expect(found.length).toBeGreaterThan(programs.length);
    for (const a of found) expect(known.has(a), a).toBe(true);
  });

  it('derives the upgrade authority from the multisig it names', async () => {
    for (const p of programs.filter((x) => x.kind === 'squads_v4').slice(0, 5)) {
      const role = await signsAs({ type: 'squads_v4', multisig: p.group }, p.authority);
      expect(role, p.id).toMatchObject({ role: 'vault' });
    }
  });

  it('ends its history with this read', () => {
    expect(TRACKER.schema).toBe(SCHEMA);
    expect(history.at(-1)).toEqual({ schema: TRACKER.schema, read_at: TRACKER.read_at, slot: TRACKER.slot, totals });
    expect(isSorted(history.map((h) => h.read_at))).toBe(true);
  });
});

describe('the second list', () => {
  it('has a source for every program, and its method says that it is a choice', () => {
    for (const p of list.programs) {
      expect(isAddress(p.id), p.label).toBe(true);
      expect(new URL(p.source_url).protocol, p.label).toBe('https:');
      // Another team's index names the address too; only a page of the team itself is a source.
      expect(p.source_url).not.toMatch(/solpq/i);
    }
    expect(list.programs_method).toMatch(/It is a choice and not a ranking/);
    expect(riskWordingHits(list.programs_method)).toEqual([]);
  });

  it('names a team for the programs of the Atlas that no listed protocol runs, and for no other', () => {
    const run = new Set(ATLAS.protocols.flatMap((p) => p.programs.filter((x) => x.relation === 'own').map((x) => x.id)));
    expect(Object.keys(list.atlas_teams).sort()).toEqual(ATLAS.programs.map((p) => p.id).filter((id) => !run.has(id)).sort());
  });
});
