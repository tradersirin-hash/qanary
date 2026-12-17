import { describe, expect, it } from 'vitest';
import { ATLAS } from './atlas';
import { PLAN_HISTORY, PLANS, searchDays } from './pq-plans';

// The protocols that the last search has an answer for, as the Atlas listed them that day. No answers: those are counts only.
const LOOKED_FOR = [
  'allez-labs', 'aster', 'binance-staked-sol', 'bitget-sol', 'blazestake', 'bybit-staked-sol', 'chainlink', 'definity-staked-sol', 'dfdv-staked-sol',
  'drift', 'exponent', 'forward-industries-sol', 'gate', 'gmtrade', 'helius-staked-sol', 'huma', 'hylo', 'jagpool-staked-sol', 'japan-staked-sol',
  'jito', 'jpool', 'jupiter', 'kamino', 'layerzero', 'loopscale', 'lulo', 'marinade', 'meteora', 'neutral-trade', 'onre', 'orca', 'pacifica',
  'perena', 'phantom-sol', 'phase-cc', 'phoenix', 'portal', 'project-0', 'pump', 'raydium', 're7-labs', 'rockawayx', 'sanctum', 'save', 'sentora',
  'serum', 'sol-strategies', 'solstice', 'steakhouse-financial', 'the-vault',
];

describe('pq-plans.json', () => {
  it('has the fields of its type in every search, all of them counts but the day, so it can name no protocol', () => {
    for (const { searched_at, answers_since = searched_at, open_proposals, ...counts } of PLAN_HISTORY) {
      expect(new Date(answers_since).toISOString().slice(0, 10)).toBe(answers_since);
      expect(answers_since <= searched_at, searched_at).toBe(true);
      // Counted from version 3 of the rules on, among the protocols without a plan.
      expect(open_proposals === undefined, searched_at).toBe(counts.schema < 3);
      expect(open_proposals ?? 0, searched_at).toBeLessThanOrEqual(counts.no_page_found);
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

  it('says both days when a search kept answers of the one before it', () => {
    expect(searchDays(PLAN_HISTORY[0])).toBe('16 December 2026');
    expect(searchDays({ ...PLAN_HISTORY[0], searched_at: '2026-12-17', answers_since: '2026-12-16' })).toBe('16 December 2026 to 17 December 2026');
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
