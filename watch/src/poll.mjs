// Reading this tick's subjects: getMultipleAccounts in batches of 100 (head slice, 82 bytes) or 50 (full slice,
// 4096 bytes), at most MAX_POLL_CALLS calls, at most 4 at a time, at finalized commitment. The poll path decodes and
// compares only: it derives no PDA, and the curve checks of describeEvents come out of the tick's budget of 40
// (past them a key is shown as "not checked"; no alert waits for the budget).

import { BudgetError, DATA_SLICES, PER_CALL } from './budget.mjs';
import { describeEvents, diff, KINDS } from './detectors.mjs';

/** Subrequests the poll leaves for what comes after it in a tick: the D1 commit, watchers and outbox
 *  acknowledgement (3) and the Telegram sends (12). */
export const POLL_KEEP = 15;

/** What signs for an added member when the admin is told about it. */
const NEW_SIGNER = new Set(['pq_account', 'not_identified']);

/** The getMultipleAccounts calls for `subjects` (rows with poll_address and slice): [{ slice, dataSlice, addresses }],
 *  head calls first, each address once. */
export function planBatches(subjects) {
  const lists = { head: [], full: [] };
  const seen = new Set();
  for (const s of subjects) {
    if (seen.has(s.poll_address)) continue;
    seen.add(s.poll_address);
    (s.slice === 'full' ? lists.full : lists.head).push(s.poll_address);
  }
  const batches = [];
  for (const slice of ['head', 'full']) {
    const list = lists[slice];
    for (let i = 0; i < list.length; i += PER_CALL[slice]) batches.push({ slice, dataSlice: DATA_SLICES[slice], addresses: list.slice(i, i + PER_CALL[slice]) });
  }
  return batches;
}

async function pool(items, limit, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

/**
 * Reads the poll addresses of `subjects` on chain.mainnet. Returns { readings, calls, skipped }:
 * - readings: Map(poll_address → { slot, account } | { error: 'rpc' | 'budget' | 'skipped' });
 * - at most `maxCalls` batches are read; when a tick holds more, `rotate` (the minute) picks which ones wait, so the
 *   same batch is not always the one left out;
 * - a batch that fails on both endpoints, or that the budget cannot pay for, reads as an error for each address
 *   (no change is inferred from it).
 */
export async function pollSubjects(subjects, chain, budget, { maxCalls = 8, keep = POLL_KEEP, concurrency = 4, rotate = 0 } = {}) {
  const batches = planBatches(subjects);
  const start = batches.length ? ((rotate % batches.length) + batches.length) % batches.length : 0;
  const ordered = [...batches.slice(start), ...batches.slice(0, start)];
  const chosen = ordered.slice(0, Math.max(0, maxCalls));
  const readings = new Map();
  for (const b of ordered.slice(chosen.length)) for (const a of b.addresses) readings.set(a, { error: 'skipped' });
  let calls = 0;
  await pool(chosen, concurrency, async (b) => {
    try {
      const { slot, accounts } = await chain.mainnet.getMultiple(b.addresses, { dataSlice: b.dataSlice, keep });
      calls++;
      b.addresses.forEach((a, i) => readings.set(a, { slot, account: accounts[i] }));
    } catch (e) {
      const error = e instanceof BudgetError ? 'budget' : 'rpc';
      for (const a of b.addresses) readings.set(a, { error });
    }
  });
  return { readings, calls, skipped: batches.length - chosen.length };
}

/**
 * The polling part of a tick: reads, compares and describes. Returns
 * { subjectUpdates, events, notices, stats }:
 * - subjectUpdates for store.commitTick (fingerprints, slots, misses, authorities, follows edges);
 * - events for watchersOf / fanOut, each about the subject it names (the watched address);
 * - notices for the admin: [{ code: 'not_read', subject, kind, reason }], once per subject and episode, and
 *   [{ code: 'new_signer', subject, key, slot, controller, more }], one for each multisig that got members that are accounts
 *   of a reviewed post-quantum account program, or that no Ed25519 key signs for and Watch cannot name: one of them, a
 *   post-quantum one when there is one, and how many more there are;
 * - stats: { subjects, unknown, calls, skipped, errors, stale, changed, events, deferred, notRead }.
 * A row of a kind this code does not know (a newer version wrote it, before a rollback or while two versions overlap
 * during a deploy) is left alone: not read, not compared and not changed, and counted in stats.unknown, so the other
 * subjects are still read.
 * deps: { subjects (beginTick's rows), chain, budget, db, maxCalls, keep, rotate }.
 */
export async function pollTick({ subjects: due, chain, budget, db, maxCalls = 8, keep = POLL_KEEP, rotate = 0 }) {
  const subjects = due.filter((s) => KINDS.includes(s.kind));
  const { readings, calls, skipped } = await pollSubjects(subjects, chain, budget, { maxCalls, keep, rotate });
  const results = subjects.map((s) => diff(s, readings.get(s.poll_address)));
  const { deferred } = await describeEvents(results, { subjects, chain, db, budget, keep, rotate });
  const subjectUpdates = [];
  const events = [];
  const notices = [];
  const kindOf = new Map(subjects.map((s) => [s.address, s.kind]));
  for (const r of results) {
    if (r.deferred) continue;
    if (r.update) subjectUpdates.push(r.update);
    events.push(...r.events);
    for (const e of r.events) {
      const signers = (e.added ?? []).filter((a) => NEW_SIGNER.has(a.controller?.type));
      const told = signers.find((a) => a.controller.type === 'pq_account') ?? signers[0];
      if (told) notices.push({ code: 'new_signer', subject: e.subject, key: told.key, slot: e.slot, controller: told.controller, more: signers.length - 1 });
    }
    if (r.notRead) notices.push({ code: 'not_read', subject: r.address, kind: kindOf.get(r.address), reason: r.notRead.reason });
  }
  return {
    subjectUpdates,
    events,
    notices,
    stats: {
      subjects: subjects.length,
      unknown: due.length - subjects.length,
      calls,
      skipped,
      errors: results.filter((r) => r.skipped === 'error').length,
      stale: results.filter((r) => r.skipped === 'stale').length,
      changed: subjectUpdates.filter((u) => u.fp !== undefined).length,
      events: events.length,
      deferred,
      notRead: notices.length,
    },
  };
}
