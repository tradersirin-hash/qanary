import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BUCKETS, bucketsFor, callsFor, createBudget, dailyPollCredits, DATA_SLICES, nextStride, PER_CALL, strideFor } from '../src/budget.mjs';
import { planBatches } from '../src/poll.mjs';
import { rpcMode } from '../src/rpc.mjs';
import { blockNetwork } from './helpers/fake-fetch.mjs';
import { addr, testConfig } from './helpers/world.mjs';

blockNetwork();

const MAX_POLL_CALLS = 8;

describe('the polling plan of spec section 6', () => {
  it('reproduces the table: subjects, stride, calls per tick, full pass and polling credits a day', () => {
    const rows = [
      // [N, S, calls per tick, full pass every (min), credits a day]
      [50, 1, 1, 1, 1440],
      [200, 1, 2, 1, 2880],
      [600, 1, 6, 1, 8640],
      [1000, 2, 5, 2, 7200],
      [2000, 4, 5, 4, 7200],
    ];
    for (const [n, S, calls, pass, credits] of rows) {
      const counts = { head: n, full: 0 };
      assert.equal(strideFor(counts, MAX_POLL_CALLS), S, `S for ${n}`);
      assert.equal(callsFor(counts, S), calls, `calls for ${n}`);
      assert.equal(S, pass, `full pass for ${n}`);
      assert.equal(dailyPollCredits(counts, S), credits, `credits for ${n}`);
    }
  });

  it('counts a Squads multisig as 1 call per 50 and plans for 75% of MAX_POLL_CALLS', () => {
    assert.equal(callsFor({ head: 0, full: 51 }, 1), 2);
    assert.equal(callsFor({ head: 100, full: 50 }, 1), 2);
    // 6 planned calls fit at S = 1; a 7th call doubles the stride.
    assert.equal(strideFor({ head: 600, full: 0 }, 8), 1);
    assert.equal(strideFor({ head: 600, full: 1 }, 8), 2);
    assert.equal(strideFor({ head: 1300, full: 0 }, 13), 2);
    assert.equal(strideFor({ head: 10 ** 6, full: 0 }, 8), 64, 'never beyond 64');
    assert.equal(strideFor({ head: 0, full: 0 }, 8), 1);
  });

  it('keeps the daily polling credits under the 15,000 cap up to MAX_SUBJECTS', () => {
    for (let n = 0; n <= 2000; n += 50) {
      const S = strideFor({ head: n, full: 0 }, MAX_POLL_CALLS);
      assert.ok(dailyPollCredits({ head: n, full: 0 }, S) <= 8640, `${n} subjects`);
      assert.ok(callsFor({ head: n, full: 0 }, S) <= 6);
    }
  });

  it('doubles the stride while mainnet reads go to the public RPCs, and the credit cap switches them there', () => {
    const counts = { head: 200, full: 0 };
    assert.equal(nextStride({ counts, maxPollCalls: 8, mode: 'helius' }), 1);
    assert.equal(nextStride({ counts, maxPollCalls: 8, mode: 'public' }), 2);
    assert.equal(nextStride({ counts: { head: 10 ** 6 }, maxPollCalls: 8, mode: 'public' }), 64);

    const now = Date.UTC(2026, 10, 20, 12);
    const config = testConfig({ prepare() {} }, { HELIUS_API_KEY: 'k' });
    const day = String(Math.floor(now / 86400000));
    assert.deepEqual(rpcMode({ rpc_day: day, rpc_credits: '14999' }, config, now), { mode: 'helius', reason: null, usedToday: 14999 });
    assert.deepEqual(rpcMode({ rpc_day: day, rpc_credits: '15000' }, config, now), { mode: 'public', reason: 'cap', usedToday: 15000 });
    assert.equal(rpcMode({ rpc_day: String(Number(day) - 1), rpc_credits: '15000' }, config, now).mode, 'helius', 'the count restarts at 00:00 UTC');
    assert.equal(rpcMode({ backoff_until: String(now + 1) }, config, now).reason, 'backoff');
    assert.equal(rpcMode({}, testConfig({ prepare() {} }), now).reason, 'no_key');
  });
});

describe('bucketsFor', () => {
  it('reads every bucket once per S consecutive minutes', () => {
    for (const S of [1, 2, 4, 8, 16, 32, 64]) {
      const seen = [];
      for (let minute = 29_000_000; minute < 29_000_000 + S; minute++) seen.push(...bucketsFor(minute, S));
      assert.deepEqual(seen.sort((a, b) => a - b), Array.from({ length: BUCKETS }, (_, i) => i), `S = ${S}`);
      assert.equal(bucketsFor(123, S).length, BUCKETS / S);
    }
    assert.deepEqual(bucketsFor(7, 4).slice(0, 3), [3, 7, 11]);
    assert.deepEqual(bucketsFor(5, 3), bucketsFor(5, 1), 'a stride that is not a power of 2 reads everything');
  });
});

describe('batches', () => {
  it('puts 100 head reads or 50 full reads in a call, each address once', () => {
    const subjects = [
      ...Array.from({ length: 250 }, (_, i) => ({ poll_address: addr(`head-${i}`), slice: 'head' })),
      ...Array.from({ length: 120 }, (_, i) => ({ poll_address: addr(`full-${i}`), slice: 'full' })),
      { poll_address: addr('head-0'), slice: 'head' },
    ];
    const batches = planBatches(subjects);
    assert.deepEqual(batches.map((b) => [b.slice, b.addresses.length]), [['head', 100], ['head', 100], ['head', 50], ['full', 50], ['full', 50], ['full', 20]]);
    assert.deepEqual(batches[0].dataSlice, { offset: 0, length: 82 });
    assert.deepEqual(batches[3].dataSlice, { offset: 0, length: 4096 });
    assert.deepEqual(PER_CALL, { head: 100, full: 50 });
    assert.deepEqual(DATA_SLICES.head, { offset: 0, length: 82 });
  });
});

describe('createBudget', () => {
  it('spends subrequests by kind, keeps room for later steps, and caps curve checks at 40', () => {
    const b = createBudget();
    assert.equal(b.left(), 45);
    assert.equal(b.take('d1'), true);
    assert.equal(b.take('rpc', 30, { keep: 15 }), false, 'would leave 14');
    assert.equal(b.take('rpc', 29, { keep: 15 }), true);
    assert.equal(b.take('telegram', 15), true);
    assert.equal(b.take('telegram'), false);
    assert.deepEqual(b.spent(), { d1: 1, rpc: 29, telegram: 15 });
    assert.equal(b.curvesLeft(), 40);
    assert.equal(b.curve(39), true);
    assert.equal(b.curve(2), false);
    assert.equal(b.curve(1), true);
    assert.equal(b.curve(1), false);
  });
});
