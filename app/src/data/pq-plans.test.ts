import { describe, expect, it } from 'vitest';
import { ATLAS } from './atlas';
import { PLANS } from './pq-plans';

// The protocols that the last search looked for, as the Atlas listed them that day. No answers: those are counts only.
const LOOKED_FOR = [
  'binance-staked-sol', 'bybit-staked-sol', 'chainlink', 'dfdv-staked-sol', 'drift', 'forward-industries-sol', 'helius-staked-sol', 'huma', 'jito',
  'jpool', 'jupiter', 'kamino', 'loopscale', 'marinade', 'meteora', 'onre', 'orca', 'phantom-sol', 'phase-cc', 'pump', 'raydium', 'sanctum', 'sentora',
  'solstice', 'the-vault',
];

describe('pq-plans.json', () => {
  it('has the fields of its type, all of them counts but the day of the search, so it can name no protocol', () => {
    const { searched_at, ...counts } = PLANS;
    expect(Object.keys(counts)).toEqual(['schema', 'protocols', 'plan_published', 'no_page_found', 'not_searched']);
    for (const [name, n] of Object.entries(counts)) expect(Number.isInteger(n) && n >= 0, name).toBe(true);
    expect(new Date(searched_at).toISOString().slice(0, 10)).toBe(searched_at);
  });

  it('gives every protocol of the Atlas one answer', () => {
    const stale = 'the Atlas lists other protocols now: search again by the rules in docs/pq-migration.md';
    expect(ATLAS.protocols.map((p) => p.slug).sort(), stale).toEqual(LOOKED_FOR);
    expect(PLANS.protocols).toBe(LOOKED_FOR.length);
    expect(PLANS.plan_published + PLANS.no_page_found + PLANS.not_searched).toBe(PLANS.protocols);
  });

  it('needs no "does not apply": every protocol has a program that can be upgraded', () => {
    const open = new Set(ATLAS.programs.filter((p) => p.control.kind !== 'none').map((p) => p.id));
    expect(ATLAS.protocols.filter((p) => !p.programs.some(({ id }) => open.has(id)))).toEqual([]);
  });
});
