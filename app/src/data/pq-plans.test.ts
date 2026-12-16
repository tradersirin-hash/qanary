import { describe, expect, it } from 'vitest';
import { ATLAS } from './atlas';
import { PLAN_HISTORY, PLANS } from './pq-plans';

// The protocols that the last search looked for, as the Atlas listed them that day. No answers: those are counts only.
const LOOKED_FOR = [
  'binance-staked-sol', 'bybit-staked-sol', 'chainlink', 'dfdv-staked-sol', 'drift', 'forward-industries-sol', 'helius-staked-sol', 'huma', 'jito',
  'jpool', 'jupiter', 'kamino', 'loopscale', 'marinade', 'meteora', 'onre', 'orca', 'phantom-sol', 'phase-cc', 'pump', 'raydium', 'sanctum', 'sentora',
  'solstice', 'the-vault',
];

describe('pq-plans.json', () => {
  it('has the fields of its type in every search, all of them counts but the day, so it can name no protocol', () => {
    for (const { searched_at, ...counts } of PLAN_HISTORY) {
      expect(Object.keys(counts), searched_at).toEqual(['schema', 'protocols', 'plan_published', 'no_page_found', 'not_searched']);
      for (const [name, n] of Object.entries(counts)) expect(Number.isInteger(n) && n >= 0, `${searched_at} ${name}`).toBe(true);
      expect(new Date(searched_at).toISOString().slice(0, 10)).toBe(searched_at);
      expect(counts.plan_published + counts.no_page_found + counts.not_searched, searched_at).toBe(counts.protocols);
      expect(counts.schema, searched_at).toBeLessThanOrEqual(PLANS.schema);
    }
  });

  it('keeps every search, oldest first, with the last one at the end and at the top', () => {
    // An entry keeps the schema it was made with, so the one at the top can be newer.
    expect(PLAN_HISTORY.at(-1)).toEqual({ ...PLANS, schema: expect.any(Number) });
    const days = PLAN_HISTORY.map((s) => s.searched_at);
    expect(days).toEqual([...new Set(days)].sort());
  });

  it('keeps the search from before there was a history as it was published', () => {
    expect(PLAN_HISTORY[0]).toEqual({ schema: 1, searched_at: '2026-12-16', protocols: 25, plan_published: 0, no_page_found: 25, not_searched: 0 });
  });

  it('gives every protocol of the Atlas one answer', () => {
    const stale = 'the Atlas lists other protocols now: search again by the rules in docs/pq-migration.md';
    expect(ATLAS.protocols.map((p) => p.slug).sort(), stale).toEqual(LOOKED_FOR);
    expect(PLANS.protocols).toBe(LOOKED_FOR.length);
  });

  it('needs no "does not apply": every protocol has a program that can be upgraded', () => {
    const open = new Set(ATLAS.programs.filter((p) => p.control.kind !== 'none').map((p) => p.id));
    expect(ATLAS.protocols.filter((p) => !p.programs.some(({ id }) => open.has(id)))).toEqual([]);
  });
});
