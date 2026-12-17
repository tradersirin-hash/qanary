import { describe, expect, it } from 'vitest';
import { issuePq, multisigsOf } from './weekly-pq.mjs';

// Two Atlas reads, the period between them, and PQ reads made with each. Invented addresses: nothing is read.
const atlas = (slot, groups) => ({ slot, groups: groups.map(([address, type = 'squads_v4']) => ({ address, type })) });
const atlasBefore = atlas(100, [['A'], ['B'], ['X'], ['G', 'governance']]);
const atlasNow = atlas(200, [['A'], ['B'], ['Y'], ['G', 'governance']]);
const periods = [{ from: '2026-12-17T00:00:00.000Z', to: '2026-12-28T00:00:00.000Z', from_slot: 100, to_slot: 200 }];
const issue = { number: 2, period_to: '2026-12-28T00:00:00.000Z' };
const pqRead = (atlas_slot, yes, { schema = 2, notDetermined = 0, read_at = `t${atlas_slot}` } = {}) => ({
  schema, read_at, atlas_slot, reviewed_programs: schema < 2 ? undefined : [],
  multisigs: { total: 3, with_a_post_quantum_member: yes.length, post_quantum_member_not_determined: schema < 2 ? undefined : notDetermined, with_a_post_quantum_member_addresses: schema < 2 ? undefined : yes },
  registry: { keys_registered: null },
});
const run = (reads) => issuePq({ issue, periods, reads, atlasBefore, atlasNow });

describe('issuePq', () => {
  it('compares the PQ reads made with the Atlas reads the issue starts and ends at', () => {
    const pq = run([pqRead(100, ['A', 'X']), pqRead(150, ['B']), pqRead(200, ['B', 'Y'])]);
    expect(pq).toMatchObject({ read_at: 't200', before_read_at: 't100', comparable: true, added: ['B'], removed: ['A'], entered: ['Y'], left: ['X'], not_shown: [] });
  });

  it('takes the last PQ read of an Atlas read when there are several', () => {
    const pq = run([pqRead(100, ['A']), pqRead(100, [], { read_at: 'later' }), pqRead(200, [])]);
    expect(pq).toMatchObject({ before_read_at: 'later', removed: [] });
  });

  it('compares nothing without a PQ read at the start, and nothing across a change of method', () => {
    expect(run([pqRead(200, ['A'])])).toMatchObject({ before_read_at: null, comparable: false, added: [], not_shown: ['A'] });
    expect(run([pqRead(100, [], { schema: 1 }), pqRead(200, ['A'])])).toMatchObject({ comparable: false, added: [], not_shown: ['A'] });
  });

  it('stops when the reads are not those of the issue', () => {
    expect(() => run([pqRead(100, [])])).toThrow('run pq-migration.mjs');
    expect(() => issuePq({ issue, periods, reads: [], atlasBefore: atlasNow, atlasNow })).toThrow('--before');
    expect(() => issuePq({ issue, periods, reads: [], atlasBefore, atlasNow: atlasBefore })).toThrow('atlas.json');
    expect(() => issuePq({ issue: { ...issue, period_to: 'x' }, periods, reads: [], atlasBefore, atlasNow })).toThrow('no period');
  });

  it('leaves governance accounts out of the lists of multisigs', () => {
    expect(multisigsOf(atlasNow)).toEqual(['A', 'B', 'Y']);
  });
});
