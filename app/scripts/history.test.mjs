// The history of the Atlas reads and the posts made from it: no chain, no network.
import { describe, expect, it } from 'vitest';
import atlas from '../src/data/atlas.json' with { type: 'json' };
import history from '../src/data/history.json' with { type: 'json' };
import weekly from '../src/data/weekly.json' with { type: 'json' };
import { riskWordingHits } from '../src/riskWording.ts';
import { addPeriod, periodOf } from './history.mjs';
import { posts, X_LIMIT, xLength } from './weekly-post.mjs';

const counts = (o = {}) => ({ threshold: 3, voters: 5, members: 5, time_lock_seconds: 0, config_authority_kind: null, ...o });
const squads = (group, o) => ({ kind: 'squads_v4', group, controller_program: null, config_authority_control: null, evidence: 'derived', ...counts(o) });
const key = { ...squads(null), kind: 'key', evidence: null, threshold: null, voters: null, members: null };
const program = (id, changes, control = squads('G1')) => ({ id, label: id, authority: `auth-${id}`, control, last_deploy_slot: 50, last_deploy_date: '2026-12-02', changes });
const group = (address, o = {}) => ({ address, type: 'squads_v4', ...counts(), programs: ['A'], before: counts(), signers_changed: false, signers_added: 0, signers_removed: 0, ...o });
const read = (o = {}) => ({ before_read_at: 'T1', before_slot: 1, read_at: 'T2', slot: 2, protocols: [{}, {}], programs: [], groups: [], ...o });

describe('periodOf', () => {
  it('keeps the redeployed programs with the date of their last deploy, and counts those without an earlier read apart', () => {
    const p = periodOf(read({ programs: [program('A', { redeployed: true, authority: null }), program('B', { redeployed: false, authority: null }), program('NEW', null)] }));
    expect(p).toMatchObject({ from: 'T1', from_slot: 1, to: 'T2', to_slot: 2, protocols: 2, programs: 3, programs_compared: 2 });
    expect(p.redeployed).toEqual([{ program: 'A', date: '2026-12-02', slot: 50 }]);
  });

  it('states both sides of a new upgrade authority, a lone key by its own address', () => {
    const p = periodOf(read({ programs: [program('A', { redeployed: false, authority: { before: 'old-key', control: key } })] }));
    expect(p.authorities).toEqual([
      { program: 'A', before: { kind: 'key', address: 'old-key', threshold: null, voters: null, inferred: false }, now: { kind: 'squads_v4', address: 'G1', threshold: 3, voters: 5, inferred: false } },
    ]);
  });

  it('keeps a multisig with other signers or other settings, leaves the others out and counts what was not determined', () => {
    const p = periodOf(
      read({
        groups: [
          group('same'),
          group('signers', { signers_changed: true, signers_added: 1, signers_removed: 1 }),
          group('settings', { threshold: 4 }),
          group('unknown', { signers_changed: null, signers_added: null, signers_removed: null }),
          group('new', { before: null, signers_changed: null }),
        ],
      }),
    );
    expect(p.multisigs.map((m) => m.multisig)).toEqual(['signers', 'settings']);
    expect(p.multisigs[1]).toMatchObject({ signers_changed: false, before: { threshold: 3 }, now: { threshold: 4 } });
    expect(p).toMatchObject({ multisigs_compared: 4, signers_not_determined: 1 });
  });
});

describe('addPeriod', () => {
  const first = addPeriod({ periods: [] }, read());
  it('puts a period that starts where the newest one ended on top', () => {
    expect(addPeriod(first, read({ before_read_at: 'T2', read_at: 'T3' })).periods.map((p) => [p.from, p.to])).toEqual([['T2', 'T3'], ['T1', 'T2']]);
  });
  it('replaces the newest period when the read is repeated from the same start', () => {
    const two = addPeriod(first, read({ before_read_at: 'T2', read_at: 'T3' }));
    expect(addPeriod(two, read({ before_read_at: 'T2', read_at: 'T4' })).periods.map((p) => [p.from, p.to])).toEqual([['T2', 'T4'], ['T1', 'T2']]);
  });
  it('refuses a gap', () => expect(() => addPeriod(first, read({ before_read_at: 'T5', read_at: 'T6' }))).toThrow('--before'));
});

describe('history.json', () => {
  it('has the period of atlas.json as its newest, and each period starts where the one before it ended', () => {
    // When this fails after atlas.json changed: node scripts/history.mjs (docs/weekly.md, "How to make an issue").
    expect(history.periods[0]).toEqual(periodOf(atlas));
    history.periods.slice(1).forEach((p, i) => expect(history.periods[i].from).toBe(p.to));
  });

  it('agrees with the totals of the Atlas', () => {
    const [p] = history.periods;
    const n = atlas.totals;
    expect([p.redeployed.length, p.authorities.length, p.multisigs.filter((m) => m.signers_changed).length]).toEqual([n.programs_redeployed, n.programs_with_a_new_authority, n.groups_with_changed_signers]);
  });

  it('names programs of the Atlas only', () => {
    const ids = new Set(atlas.programs.map((p) => p.id));
    for (const p of history.periods) for (const x of [...p.redeployed, ...p.authorities]) expect(ids.has(x.program), x.program).toBe(true);
    for (const p of history.periods) for (const m of p.multisigs) for (const id of m.programs) expect(ids.has(id), id).toBe(true);
  });
});

describe('the issues of weekly.json', () => {
  it('are numbered without a gap, newest first, and published after the read they end with', () => {
    expect(weekly.issues.map((i) => i.number)).toEqual(weekly.issues.map((_, k) => weekly.issues.length - k));
    expect(new Set(weekly.issues.map((i) => i.slug)).size).toBe(weekly.issues.length);
    for (const i of weekly.issues) {
      expect(i.slug).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(i.slug >= i.period_to.slice(0, 10), i.slug).toBe(true);
      expect(history.periods.some((p) => p.to === i.period_to), i.slug).toBe(true);
    }
  });

  it('have news with a date of the period, newest first, a source, and words that rate nothing', () => {
    for (const issue of weekly.issues) {
      const { from } = history.periods.find((p) => p.to === issue.period_to);
      const dates = issue.news.map((n) => n.date);
      expect(dates).toEqual([...dates].sort().reverse());
      for (const n of issue.news) {
        expect(n.date >= from.slice(0, 10) && n.date <= issue.slug, n.text).toBe(true);
        expect(n.url).toMatch(/^https:\/\//);
        expect(riskWordingHits(n.text)).toEqual([]);
        expect(n.text).not.toMatch(/—/);
      }
    }
  });
});

describe('the posts about an issue', () => {
  it('fit X, link to the issue, say that a change is not a problem by itself and rate nothing', () => {
    for (const issue of weekly.issues) {
      const { x, telegram } = posts(issue, history.periods.find((p) => p.to === issue.period_to));
      expect(xLength(x)).toBeLessThanOrEqual(X_LIMIT);
      for (const text of [x, telegram]) {
        expect(text).toContain(`qanary.xyz/weekly/${issue.slug}`);
        expect(text).toMatch(/not a (security )?problem by itself/);
        expect(text).not.toMatch(/undefined|NaN|null|—/);
        expect(riskWordingHits(text)).toEqual([]);
      }
    }
  });

  it('count one of a thing in the singular', () => {
    const period = periodOf(read({ programs: [program('A', { redeployed: true, authority: null })], groups: [group('g', { signers_changed: true, signers_added: 1, signers_removed: 0 })] }));
    const { x } = posts({ number: 2, slug: '2026-12-28', news: [] }, { ...period, from: '2026-12-21T00:00:00Z', to: '2026-12-28T00:00:00Z' });
    expect(x).toContain('· 1 of 1 program redeployed\n· 0 new upgrade authorities\n· 1 multisig with other signers');
  });
});
