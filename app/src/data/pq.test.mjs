// The committed pq.json, offline: the counts add up, agree with atlas.json, and name nobody. This file is .mjs so that tsc
// needs no declarations for the engine's modules.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PQ_ACCOUNT_PROGRAMS, SCHEMA } from '../../scripts/pq-migration.mjs';
import { REGISTRY_PROGRAM_ID } from '../../scripts/pq-registry.mjs';
import { riskWordingHits } from '../riskWording.ts';
import { ATLAS, GROUPS } from './atlas.ts';
import { PQ as last, PQ_HISTORY as history, pqChange } from './pq.ts';

const text = readFileSync(new URL('./pq.json', import.meta.url), 'utf8');
const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
const rest = ({ total, ...counts }) => [total, sum(counts)];
const multisigs = ATLAS.groups.filter((g) => g.type !== 'governance');

describe('pq.json', () => {
  it('is the current version, with the last read at the end of its history', () => {
    expect(last.schema).toBe(SCHEMA);
    expect(history.at(-1)).toEqual(last);
    const order = history.map((r) => [r.read_at, r.slot]);
    for (const [i, [at, slot]] of order.entries()) {
      expect(new Date(at).toISOString()).toBe(at);
      if (i > 0) expect([at > order[i - 1][0], slot > order[i - 1][1]]).toEqual([true, true]);
    }
    // Fields can change with the version, so only the reads made with the current one have to have the same.
    for (const r of history) {
      expect(Number.isInteger(r.schema) && r.schema <= SCHEMA).toBe(true);
      if (r.schema === SCHEMA) expect(Object.keys(r)).toEqual(Object.keys(last));
    }
  });

  it('adds up in every read', () => {
    for (const { keys, multisigs: m, programs, steps } of history) {
      for (const counts of [keys, programs]) expect(rest(counts)[1]).toBe(rest(counts)[0]);
      expect(sum(m.ed25519_members_can_act_alone)).toBe(m.total);
      expect(sum(m.config_authority)).toBe(m.total);
      expect(m.with_a_post_quantum_member).toBeLessThanOrEqual(m.total);
      for (const step of Object.values(steps)) expect(sum(step)).toBe(programs.total);
    }
    // From schema 2 on: a multisig has a post-quantum member, has none, or is not determined; only the first are named.
    for (const { schema, keys, multisigs: m, vaults } of history.filter((r) => r.schema >= 2)) {
      expect(m.with_a_post_quantum_member + m.post_quantum_member_not_determined, `schema ${schema}`).toBeLessThanOrEqual(m.total);
      expect(m.with_a_post_quantum_member_addresses).toHaveLength(m.with_a_post_quantum_member);
      for (const address of m.with_a_post_quantum_member_addresses) expect(multisigs.some((g) => g.address === address)).toBe(true);
      expect(rest(vaults.members)[1]).toBe(rest(vaults.members)[0]);
      expect(vaults.total).toBeLessThanOrEqual(keys.other_address);
      // With no address of unknown kind among the members, and none one level down, nothing is left undetermined.
      if (keys.other_address === vaults.total && vaults.members.other_address === 0) expect(m.post_quantum_member_not_determined).toBe(0);
    }
  });

  it('describes the programs, multisigs and keys of the Atlas, read after it', () => {
    expect(last.atlas_slot, 'pq.json was made from another atlas.json: run node scripts/pq-migration.mjs').toBe(ATLAS.slot);
    expect(last.slot).toBeGreaterThanOrEqual(ATLAS.slot);
    expect(last.programs.total).toBe(ATLAS.totals.programs);
    expect(last.keys.total).toBe(ATLAS.totals.signer_keys);
    expect(last.multisigs.total).toBe(multisigs.length);
    expect(last.multisigs.config_authority.none).toBe(multisigs.filter((g) => g.config_authority_kind === null || g.config_authority_kind === 'burned').length);
  });

  it('gives the programs the answers the Atlas rows give', () => {
    const kinds = ATLAS.programs.map((p) => p.control.kind);
    const open = kinds.filter((k) => k === 'governance' || k === 'program').length;
    expect(last.programs.no_key).toBe(kinds.filter((k) => k === 'none').length);
    expect(last.programs.not_determined).toBeGreaterThanOrEqual(open);
    expect(last.keys.ed25519_key).toBe(ATLAS.totals.signer_keys_ed25519);
    // While every member is an Ed25519 key, only a governance or another program leaves a program undetermined.
    if (last.keys.ed25519_key === last.keys.total) {
      expect(multisigs.every((g) => g.voters >= g.threshold)).toBe(true);
      expect(last.multisigs.ed25519_members_can_act_alone).toEqual({ yes: multisigs.length, no: 0, not_determined: 0 });
      expect(last.programs).toEqual({ total: kinds.length, ed25519_keys: kinds.length - open - last.programs.no_key, post_quantum_signer_needed: 0, not_determined: open, no_key: last.programs.no_key });
    }
  });

  it('never answers that the Ed25519 keys are removed, which these reads cannot show', () => {
    for (const { steps } of history) expect(steps.ed25519_keys_removed.yes).toBe(0);
  });

  it('counts a post-quantum account only under a reviewed program, and a registration only under the registry', () => {
    if (PQ_ACCOUNT_PROGRAMS.length === 0) expect([last.keys.pq_account, last.multisigs.with_a_post_quantum_member, last.programs.post_quantum_signer_needed]).toEqual([0, 0, 0]);
    expect(last.registry.program_id).toBe(REGISTRY_PROGRAM_ID);
    const { program_id: id, ...counts } = last.registry;
    for (const n of Object.values(counts)) expect(n === null).toBe(id === null);
  });

  it('names no address but those of multisigs with a post-quantum member, and has no risk wording', () => {
    const named = new Set(history.flatMap((r) => r.multisigs.with_a_post_quantum_member_addresses ?? []));
    for (const [word] of text.matchAll(/\b[1-9A-HJ-NP-Za-km-z]{32,}\b/g)) expect(word === last.registry.program_id || named.has(word), word).toBe(true);
    for (const address of GROUPS.keys()) if (!named.has(address)) expect(text).not.toContain(address);
    expect(riskWordingHits(text)).toEqual([]);
  });
});

describe('pqChange', () => {
  const read = (multisigs, schema = 2) => ({ ...last, schema, multisigs: { ...last.multisigs, ...multisigs }, registry: { ...last.registry, keys_registered: null } });
  const v2 = (addresses, notDetermined = 0) => read({ with_a_post_quantum_member: addresses.length, post_quantum_member_not_determined: notDetermined, with_a_post_quantum_member_addresses: addresses });
  const v1 = (n) => {
    const { post_quantum_member_not_determined: _a, with_a_post_quantum_member_addresses: _b, ...m } = last.multisigs;
    return { ...last, schema: 1, multisigs: { ...m, with_a_post_quantum_member: n } };
  };

  it('names the multisigs that got a post-quantum member and those that lost one', () => {
    expect(pqChange(v2(['A', 'B']), v2(['B', 'C'], 1))).toMatchObject({ added: ['C'], removed: ['A'], with_a_post_quantum_member: 2, not_determined: 1, keys_registered: null });
    expect(pqChange(v2([]), v2([]))).toMatchObject({ added: [], removed: [] });
  });

  it('takes a read before schema 2 that counted none as the empty list, and cannot say more for one that counted some', () => {
    expect(pqChange(v1(0), v2(['C']))).toMatchObject({ added: ['C'], removed: [] });
    expect(pqChange(v1(1), v2(['C']))).toMatchObject({ added: null, removed: null });
    expect(pqChange(v1(0), v1(0))).toMatchObject({ added: [], removed: [], not_determined: null });
  });
});
