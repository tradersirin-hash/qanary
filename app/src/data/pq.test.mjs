// The committed pq.json, offline: the counts add up, agree with atlas.json, and name nobody. This file is .mjs so that tsc
// needs no declarations for the engine's modules.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PQ_ACCOUNT_PROGRAMS, SCHEMA } from '../../scripts/pq-migration.mjs';
import { REGISTRY_PROGRAM_ID } from '../../scripts/pq-registry.mjs';
import { riskWordingHits } from '../riskWording.ts';
import { ATLAS, GROUPS } from './atlas.ts';
import { PQ as last, PQ_HISTORY as history } from './pq.ts';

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

  it('names no address and has no risk wording', () => {
    for (const [word] of text.matchAll(/\b[1-9A-HJ-NP-Za-km-z]{32,}\b/g)) expect(word).toBe(last.registry.program_id);
    for (const address of GROUPS.keys()) expect(text).not.toContain(address);
    expect(riskWordingHits(text)).toEqual([]);
  });
});
