// The authority engine's public API for Scan. One engine per scan: resolve() finds the controllers of program-derived
// addresses from their own accounts, from controller accounts the caller names, and from their latest transactions on
// the same RPC, within a fixed request, time and derivation budget. A controller counts only when the address derives
// from a controller account that was read, or is that account; anything else comes back as not identified with a gap
// code. The engine holds no list of controllers. No prose: the caller words the codes. Every cache (accounts, derived
// index lists, signature lists, transactions) lives in one resolve() run.
// index.d.mts declares the same exports for TypeScript.

import { CORAL_MULTISIG, GOVERNANCE_PROGRAMS, SQUADS_V3, SQUADS_V4, STAKE_POOL_PROGRAMS } from './constants.mjs';
import { isBytes } from './bytes.mjs';
import { derivedIndexFinder, isAddress } from './keys.mjs';
import { anySignal, createReaders, createRpc, RpcBudgetError, RpcError } from './rpc.mjs';
import { signatureEntries, transactionCandidates } from './history.mjs';
import { candidateAccounts, controllerOfAccount, signsAs } from './classify.mjs';
import { TYPED_TX_VERSION, typedSignerIn } from './typedSigner.mjs';

export { controllerOfAccount, controllerTypeOfHead, signerAddresses, memberKeysToAct } from './classify.mjs';
export { decodeMintBase, decodeSplMultisig, decodeTokenAccountBase, tokenAccountType } from './token.mjs';
export { GOVERNANCE_PROGRAMS } from './constants.mjs';

/** Scan's limits for one resolve(). */
export const SCAN_LIMITS = Object.freeze({
  /** History passes: the address's latest transactions, then a related account's (a ProgramData). */
  passes: Object.freeze(['latest', 'related']),
  /** HTTP requests of one resolve(), retries included. */
  maxCalls: 12,
  /** The whole resolve(); requests in flight are aborted at the deadline. */
  deadlineMs: 6000,
  /** One request. */
  timeoutMs: 4000,
  /** One retry on a network error, a timeout, HTTP 429 or 5xx, or a RETRYABLE_RPC_CODES error. */
  retryMs: Object.freeze([400]),
  /** Controller accounts named in `candidates` that are read per resolve(), in request order, and the derivations
   *  after which no further one is tried, so that wrong ones leave the history lookup its share of maxDerivations. */
  maxCandidates: 10,
  candidateDerivations: 512,
  /** Addresses that get a history pass per resolve(), in request order. */
  historyTargets: 2,
  /** getSignaturesForAddress limit. */
  sigLimit: 40,
  /** getTransaction replies examined per address and pass, getTransaction requests per resolve(), and requests in
   *  flight at once. */
  txsPerTarget: 4,
  txsTotal: 6,
  concurrency: 2,
  /** A getTransaction starts only when at least 1 + reserveCalls requests are left (for the controller read). */
  reserveCalls: 1,
  /** Accounts per getMultipleAccounts request (the method takes at most 100; the default public RPC refuses more than
   *  10), and bytes read of each. */
  accountsPerCall: 10,
  accountSlice: 4096,
  /** Squads v4 vault indices searched for an instruction candidate, indices searched for a same-transaction
   *  candidate, Squads v3 authority indices, and accounts of a stake-pool candidate instruction. */
  maxVaultIndex: 255,
  sameTxIndices: 16,
  v3MaxIndex: 63,
  stakePoolMaxAccounts: 64,
  /** Program-derived addresses computed per resolve(). */
  maxDerivations: 1500,
  maxTxVersion: TYPED_TX_VERSION,
  commitment: 'confirmed',
});

const PASSES = Object.freeze(['latest', 'related']);
/** The longest timer a runtime accepts. */
const MAX_TIMER_MS = 2_147_483_647;
/** Programs whose accounts are controllers whatever list a caller passes. */
const MULTISIG_PROGRAMS = Object.freeze([SQUADS_V4, SQUADS_V3, CORAL_MULTISIG]);

function checkLimits(limits) {
  const { passes } = limits;
  if (!Array.isArray(passes) || !passes.includes('latest') || new Set(passes).size !== passes.length || passes.some((p) => !PASSES.includes(p))) {
    throw new RangeError("limits.passes holds 'latest' and optionally 'related', and nothing else");
  }
}

/** A wait that ends early when `signal` aborts (createRpc then refuses the next attempt). */
function pause(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

/** At most `n` holders at once; the others wait in order. */
function semaphore(n) {
  let free = n;
  const waiting = [];
  return {
    acquire: () => (free > 0 ? (free--, Promise.resolve()) : new Promise((resolve) => waiting.push(resolve))),
    release: () => {
      const next = waiting.shift();
      if (next) next();
      else free++;
    },
  };
}

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** What a failed call means for a node: 'calls' (budget spent), 'stop' (the run's signal aborted), 'rpc_refused'
 *  (HTTP 401/403, JSON-RPC -32601/-32602) or 'rpc_error'. */
function failureOf(error, signal) {
  if (error instanceof RpcBudgetError) return 'calls';
  if (signal.aborted || error?.code === 'cancelled') return 'stop';
  if (error instanceof RpcError && (error.status === 401 || error.status === 403 || error.code === -32601 || error.code === -32602)) return 'rpc_refused';
  return 'rpc_error';
}

/**
 * One engine per scan. Each resolve() builds its own read-only client on `endpoints` (history calls go to
 * `historyEndpoints`) with the limits' request budget, per-request timeout and retry, and a signal that aborts on the
 * caller's signal or at the deadline; every cache lives in that run, so two runs share nothing. `fetch` defaults to
 * the global one, looked up at call time. `limits` are merged over SCAN_LIMITS; a RangeError at creation when
 * limits.passes holds anything but 'latest' and 'related' (the oldest pass and inference wait for the census).
 *
 * resolve(requests, { signal }) takes [{ address, known, candidates, history, related }]:
 * - address: a program-derived address; requests whose address is not a base58 address are ignored;
 * - known: { owner, bytes, space } when the caller read the account (bytes null when it arrived parsed), null for
 *   no account, undefined to have it read here;
 * - candidates: controller accounts to try before history, read with the accounts not given. One counts only when the
 *   address derives from it as read now; the address then needs no history request. Any other one is ignored, and so is
 *   the address itself: its own account answers that;
 * - history: the address may get a pass over its latest transactions (the first `historyTargets` such requests do, not
 *   counting those a candidate settled);
 * - related: [{ address, lastSlot }]: the first one's history is read too when the address's own list was full and
 *   named no controller (a ProgramData with its deploy slot; skipped when that slot is older than the RPC's history).
 * It resolves to { nodes: Map(address → node), floor, slots, transactions, stats }:
 * - node { address, status: 'verified', controller: facts & { role, index }, found: { source: 'account' } |
 *   { source: 'known' } (a candidate) | { source: 'transaction', signature } } or { address, status: 'not_identified',
 *   gap }. An address that a native post-quantum key signs for (typedSigner.mjs) has the facts { type: 'pq_key', scheme,
 *   name } and the role 'key': the transaction it signed holds the public key that the address derives from;
 * - gap codes: no_history (see floor), not_matched { examined, oldestTime }, calls { limit }, time { limitMs },
 *   derivations { limit }, rpc_refused, rpc_error, not_tried, skipped { limit }, account_cut { read, space },
 *   v4_multisig_account, v3_multisig_account, no_crypto;
 * - floor { slot, time (ms or null), full (slot 0) } from getFirstAvailableBlock and getBlockTime, or null;
 * - slots { min, max } of the account reads; transactions: getTransaction replies examined;
 * - stats { calls, byMethod, derivations, missing (null transactions), ms }.
 * It rejects only with the caller's signal.reason once that signal aborts, and then starts no further request.
 */
export function createAuthorityEngine({ endpoints, historyEndpoints = endpoints, fetch = (input, init) => globalThis.fetch(input, init), limits = SCAN_LIMITS } = {}) {
  if (!Array.isArray(endpoints) || endpoints.length === 0) throw new TypeError('createAuthorityEngine needs at least one endpoint');
  const L = Object.freeze({ ...SCAN_LIMITS, ...limits });
  checkLimits(L);
  return { resolve: (requests, options) => resolveRun({ endpoints, historyEndpoints, fetch, L }, requests, options ?? {}) };
}

async function resolveRun({ endpoints, historyEndpoints, fetch, L }, requests, { signal } = {}) {
  if (signal?.aborted) throw signal.reason;
  const started = Date.now();

  // Requests, de-duplicated by address: the first `known` that is not undefined wins, candidates are joined, history
  // is OR'ed, related comes from the first request that has any.
  const order = [];
  const byAddress = new Map();
  for (const r of Array.isArray(requests) ? requests : []) {
    if (!r || typeof r !== 'object' || !isAddress(r.address)) continue;
    let q = byAddress.get(r.address);
    if (!q) {
      q = { address: r.address, known: undefined, candidates: [], history: false, related: [], settled: null, read: undefined, readError: null, cut: null, stop: null, seen: new Set() };
      byAddress.set(r.address, q);
      order.push(q);
    }
    if (q.known === undefined && r.known !== undefined) q.known = r.known;
    for (const c of Array.isArray(r.candidates) ? r.candidates : []) if (isAddress(c) && c !== q.address && !q.candidates.includes(c)) q.candidates.push(c);
    if (r.history) q.history = true;
    if (q.related.length === 0 && Array.isArray(r.related)) q.related = r.related.filter((x) => x && isAddress(x.address));
  }

  const nodesOf = (gapFor) => new Map(order.map((q) => [q.address, q.settled ?? { address: q.address, status: 'not_identified', gap: gapFor(q) }]));
  if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
    return { nodes: nodesOf(() => ({ code: 'no_crypto' })), floor: null, slots: null, transactions: 0, stats: { calls: 0, byMethod: {}, derivations: 0, missing: 0, ms: Date.now() - started } };
  }

  const deadline = AbortSignal.timeout(Math.min(Math.max(L.deadlineMs, 0), MAX_TIMER_MS));
  const finish = new AbortController();
  const runSignal = anySignal([signal, deadline, finish.signal]);
  const byMethod = {};
  const countingFetch = (input, init) => {
    let method = 'unknown';
    try {
      method = JSON.parse(init.body).method;
    } catch {
      // Not a JSON-RPC body: counted as unknown.
    }
    byMethod[method] = (byMethod[method] ?? 0) + 1;
    return fetch(input, init);
  };
  const rpc = createRpc({
    endpoints, historyEndpoints, fetch: countingFetch, maxCalls: L.maxCalls, timeoutMs: L.timeoutMs, retryMs: L.retryMs, minGapMs: 0,
    signal: runSignal, sleep: (ms) => pause(ms, runSignal),
  });
  const readers = createReaders(rpc);
  const left = () => L.maxCalls - rpc.stats.rpc_calls;
  const failure = (e) => failureOf(e, runSignal);

  const run = { derivations: 0, missing: 0, transactions: 0, txStarted: 0, stop: null, floor: null, slots: null };
  const accounts = new Map();
  const pendingReads = new Map();
  const noteSlot = (slot) => {
    if (!Number.isInteger(slot)) return;
    run.slots = run.slots ? { min: Math.min(run.slots.min, slot), max: Math.max(run.slots.max, slot) } : { min: slot, max: slot };
  };

  // Derivations: one cached search for the run, counted against maxDerivations. Past the cap, or once the run's
  // signal aborts, a derivation gives null and the run stops starting work.
  const finder = derivedIndexFinder({ maxIndex: L.maxVaultIndex });
  const findIndex = (key, derive, target, max) =>
    finder(key, async (i) => {
      if (run.stop || runSignal.aborted) return null;
      if (run.derivations >= L.maxDerivations) {
        run.stop = 'derivations';
        return null;
      }
      run.derivations++;
      try {
        return await derive(i);
      } catch {
        return null;
      }
    }, target, max);
  const derivationOptions = { findIndex, maxIndex: L.maxVaultIndex, maxVaultIndex: L.maxVaultIndex, sameTxIndices: L.sameTxIndices, v3MaxIndex: L.v3MaxIndex };

  const readOptions = { encoding: 'base64', dataSlice: { offset: 0, length: L.accountSlice }, commitment: L.commitment };
  /** Reads the addresses not read yet in this run, sharing reads already in flight. Rejects when a read fails. */
  async function ensureAccounts(addresses) {
    const waits = [];
    const fresh = [];
    for (const a of new Set(addresses)) {
      if (accounts.has(a)) continue;
      if (pendingReads.has(a)) waits.push(pendingReads.get(a));
      else fresh.push(a);
    }
    for (const group of chunks(fresh, L.accountsPerCall)) {
      const read = (async () => {
        try {
          const { slot, accounts: values } = await readers.readMany(group, readOptions);
          noteSlot(slot);
          group.forEach((a, i) => accounts.set(a, values[i]));
        } finally {
          for (const a of group) pendingReads.delete(a);
        }
      })();
      for (const a of group) pendingReads.set(a, read);
      waits.push(read);
    }
    await Promise.all(waits);
  }

  /** A controller account owned by a controller program that did not decode because the slice cut it short. */
  const noteCut = (q, account, programs) => {
    if (q.cut || !account || !isBytes(account.bytes)) return;
    const owner = account.owner;
    const controllerOwner = MULTISIG_PROGRAMS.includes(owner) || programs.governancePrograms.has(owner) || programs.stakePoolPrograms.has(owner);
    const space = Number(account.space);
    if (controllerOwner && account.bytes.length === L.accountSlice && space > L.accountSlice) q.cut = { read: L.accountSlice, space };
  };
  const defaultPrograms = { governancePrograms: GOVERNANCE_PROGRAMS, stakePoolPrograms: STAKE_POOL_PROGRAMS };

  const verify = (q, facts, how, found) => {
    if (!q.settled) q.settled = { address: q.address, status: 'verified', controller: { ...facts, role: how.role, index: how.index }, found };
  };

  // Phase A: the address's own account. A governance account signs for itself. A Squads v4 multisig account is not
  // one of its vaults, and nothing read here shows what signs as it. A Squads v3 multisig account is authority 0,
  // which the Squads v3 program signs as only to run the multisig's own instructions: squads-mpl's add_instruction
  // and execute_transaction refuse any other program at that index, so no vote of its members makes it sign for a
  // mint or an upgrade. Neither multisig account gets a history pass. (readiness.mjs counts a Squads v3 multisig
  // account as its own controller; the census switch has to settle which rule it takes.)
  async function phaseA(q, account) {
    if (q.settled || !account) return;
    const facts = controllerOfAccount(q.address, account);
    if (!facts) return noteCut(q, account, defaultPrograms);
    if (facts.type === 'squads_v4' || facts.type === 'squads_v3') {
      q.settled = { address: q.address, status: 'not_identified', gap: { code: facts.type === 'squads_v4' ? 'v4_multisig_account' : 'v3_multisig_account' } };
      return;
    }
    if (facts.type === 'governance') {
      const how = await signsAs(facts, q.address, derivationOptions);
      if (how?.role === 'governance') verify(q, facts, how, { source: 'account' });
    }
  }

  /** Controller accounts the caller named for q, once read: the first one that signs as q. A stake pool may belong to
   *  any program, as one found in a transaction. A candidate that is missing, cut short, not a controller or does not
   *  derive q says nothing about q, so it leaves no gap. */
  async function tryCandidates(q) {
    for (const c of q.candidates) {
      if (q.settled || run.stop || runSignal.aborted || run.derivations >= L.candidateDerivations) return;
      const account = accounts.get(c);
      const facts = account ? controllerOfAccount(c, account, { stakePoolPrograms: new Set([account.owner]) }) : null;
      const how = facts && (await signsAs(facts, q.address, derivationOptions));
      if (how) verify(q, facts, how, { source: 'known' });
    }
  }

  // Transactions: one request per signature in the run, shared by every address whose list holds it. A request
  // starts only while an address that wants it is open, the run has transactions and requests left, and its signal
  // has not aborted.
  const pool = semaphore(Math.max(1, L.concurrency));
  const transactions = new Map();
  const open = (q) => !q.settled && !q.stop;
  function fetchTransaction(signature, q) {
    const shared = transactions.get(signature);
    if (shared) {
      shared.wanted.add(q);
      return shared.promise;
    }
    const item = { wanted: new Set([q]), promise: null };
    transactions.set(signature, item);
    item.promise = (async () => {
      await pool.acquire();
      try {
        if (runSignal.aborted || run.stop) return { error: 'stop' };
        if (![...item.wanted].some(open)) {
          transactions.delete(signature);
          return { error: 'skip' };
        }
        if (run.txStarted >= L.txsTotal) return { error: 'total' };
        if (left() < 1 + L.reserveCalls) return { error: 'calls' };
        run.txStarted++;
        const tx = await rpc.call('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: L.maxTxVersion, commitment: L.commitment }], { history: true });
        if (tx === null || tx === undefined) {
          run.missing++;
          return { tx: null };
        }
        run.transactions++;
        return { tx };
      } catch (e) {
        return { error: failure(e) };
      } finally {
        pool.release();
      }
    })();
    return item.promise;
  }

  /** Looks for a controller of q in one transaction: a native post-quantum key that signed it as q; else candidates, the accounts they derive q from, one read of those
   *  not read yet, then the account's owner, layout and derivation. The first confirmation wins. When the derivation
   *  cap stops the candidates, the matches found before it are still read and confirmed: their derivations are done. */
  async function examine(q, signature, tx) {
    const typed = await typedSignerIn(tx, q.address);
    if (typed) return verify(q, { type: 'pq_key', ...typed }, { role: 'key', index: null }, { source: 'transaction', signature });
    const { candidates } = transactionCandidates(tx, q.address, { stakePoolMaxAccounts: L.stakePoolMaxAccounts });
    const matches = [];
    for (const candidate of candidates) {
      const found = await candidateAccounts(candidate, q.address, derivationOptions);
      if (runSignal.aborted) return;
      matches.push(...found);
      if (run.stop) break;
    }
    if (matches.length === 0) return;
    try {
      await ensureAccounts(matches.map((m) => m.account));
    } catch (e) {
      q.stop ??= failure(e);
      return;
    }
    for (const m of matches) {
      const account = accounts.get(m.account);
      const programs = { governancePrograms: new Set([m.program]), stakePoolPrograms: new Set([m.program]) };
      const facts = account ? controllerOfAccount(m.account, account, programs) : null;
      if (!facts || facts.type !== m.type) {
        noteCut(q, account, programs);
        continue;
      }
      const how = await signsAs(facts, q.address, derivationOptions);
      if (how) return verify(q, facts, how, { source: 'transaction', signature });
    }
  }

  /** One pass over a signature list, newest first, at most `concurrency` transactions in flight and txsPerTarget
   *  examined; failed transactions and signatures this address already saw are skipped. */
  async function walk(q, list, pass) {
    const eligible = list.filter((e) => e.err === null);
    let next = 0;
    let started = 0;
    const window = [];
    const fill = () => {
      while (window.length < L.concurrency && next < eligible.length && started < L.txsPerTarget && open(q)) {
        if (run.stop || runSignal.aborted) {
          q.stop ??= run.stop ?? 'stop';
          return;
        }
        const { signature } = eligible[next++];
        if (q.seen.has(signature)) continue;
        q.seen.add(signature);
        started++;
        window.push(fetchTransaction(signature, q).then((result) => ({ signature, result })));
      }
    };
    fill();
    while (window.length && open(q)) {
      const { signature, result } = await window.shift();
      if (!open(q)) break;
      if (result.error === 'calls' || result.error === 'stop') {
        q.stop ??= result.error === 'stop' && run.stop ? run.stop : result.error;
        break;
      }
      if (result.error === 'total' || result.error === 'skip') continue;
      if (result.error) pass.failed = result.error;
      else if (result.tx === null) pass.missing++;
      else {
        pass.examined++;
        const time = result.tx?.blockTime;
        if (Number.isFinite(time)) pass.oldestTime = pass.oldestTime === null ? time * 1000 : Math.min(pass.oldestTime, time * 1000);
        await examine(q, signature, result.tx);
        if (run.stop && !q.settled) q.stop ??= run.stop;
      }
      fill();
    }
  }

  // The start of the RPC's history, as a time, once some address has none.
  let blockTime = null;
  const floorTime = () => {
    if (blockTime || !run.floor || run.floor.slot <= 0 || left() < 1 || runSignal.aborted) return;
    blockTime = (async () => {
      try {
        const t = await rpc.call('getBlockTime', [run.floor.slot], { history: true });
        if (Number.isFinite(t)) run.floor.time = t * 1000;
      } catch {
        // No time: the floor keeps its slot.
      }
    })();
  };
  /** The list was empty, or every transaction fetched from it came back null. */
  const noHistory = (pass) => (pass.list?.length ?? 0) === 0 || (pass.examined === 0 && pass.missing > 0 && !pass.failed);

  const newPass = () => ({ list: null, listError: null, examined: 0, oldestTime: null, missing: 0, failed: null, done: false });
  const wantsHistory = order.filter((q) => q.history);
  let targets = [];

  let floorAsked = false;
  /** Asks for the signature list of each address, and once per run for where the RPC's history starts. */
  const askHistory = (addresses) => {
    const asked = addresses.map(async (q) => {
      try {
        q.pass.list = signatureEntries(await rpc.call('getSignaturesForAddress', [q.address, { limit: L.sigLimit, commitment: L.commitment }], { history: true }));
      } catch (e) {
        q.pass.listError = failure(e);
      }
    });
    if (asked.length === 0 || floorAsked) return asked;
    floorAsked = true;
    const floor = async () => {
      try {
        const slot = await rpc.call('getFirstAvailableBlock', [], { history: true });
        if (Number.isInteger(slot) && slot >= 0) run.floor = { slot, time: null, full: slot === 0 };
      } catch {
        // No floor: gaps say less about where history starts.
      }
    };
    return [...asked, floor()];
  };

  async function history(q) {
    const first = q.pass;
    if (q.settled || first.listError) return;
    if (first.list.length === 0) return floorTime();
    await walk(q, first.list, first);
    if (!open(q)) return;
    if (noHistory(first)) return floorTime();
    const related = q.related[0];
    const lastSlot = related?.lastSlot;
    const inWindow = !Number.isFinite(lastSlot) || !run.floor || lastSlot >= run.floor.slot;
    if (!L.passes.includes('related') || !related || first.list.length !== L.sigLimit || !inWindow || left() < 2 + L.reserveCalls) return;
    let list;
    try {
      list = signatureEntries(await rpc.call('getSignaturesForAddress', [related.address, { limit: L.sigLimit, commitment: L.commitment }], { history: true }));
    } catch (e) {
      const f = failure(e);
      if (f === 'calls' || f === 'stop') q.stop ??= f;
      return;
    }
    await walk(q, list, newPass());
  }

  const work = (async () => {
    // Phase A on the accounts the caller read: no request.
    for (const q of order) {
      if (q.known && isBytes(q.known.bytes)) accounts.set(q.address, q.known);
      if (q.known !== undefined) await phaseA(q, q.known);
    }
    targets = wantsHistory.filter((q) => !q.settled).slice(0, L.historyTargets);
    for (const q of targets) q.pass = newPass();

    // Wave 1, in parallel: the accounts not given and the candidates of the addresses still open, together; the
    // signature lists; and where the RPC's history starts. A target with candidates asks for no history yet.
    const notGiven = order.filter((q) => q.known === undefined).map((q) => q.address);
    const candidates = new Set(order.flatMap((q) => (q.settled ? [] : q.candidates)));
    const toTry = [...candidates].filter((a) => !accounts.has(a)).slice(0, L.maxCandidates);
    const reads = chunks([...new Set([...notGiven, ...toTry])], L.accountsPerCall).map(async (group) => {
      const own = group.map((a) => byAddress.get(a)).filter((q) => q && q.known === undefined);
      try {
        await ensureAccounts(group);
      } catch (e) {
        for (const q of own) q.readError = failure(e);
        return;
      }
      for (const q of own) {
        q.read = accounts.get(q.address);
        await phaseA(q, q.read);
      }
    });
    const asked = targets.filter((q) => q.candidates.length === 0);
    // Once the accounts are read: the candidates, then the history of the targets they did not settle. Neither waits
    // for the lists asked for in wave 1, which can belong to other addresses and take until the deadline. A settled
    // target leaves its place to the next address that wants history. Without candidates every target was asked in
    // wave 1, and nothing is left to ask.
    const tried = Promise.all(reads).then(async () => {
      for (const q of order) await tryCandidates(q);
      const next = wantsHistory.filter((q) => !q.settled && !asked.includes(q)).slice(0, L.historyTargets - asked.length);
      for (const q of next) q.pass ??= newPass();
      targets = wantsHistory.filter((q) => asked.includes(q) || next.includes(q));
      await Promise.all(askHistory(next));
    });
    await Promise.all([tried, ...askHistory(asked)]);

    // Phase B: the history of each target, sharing the transaction pool.
    await Promise.all(targets.map(async (q) => {
      await history(q);
      q.pass.done = true;
    }));
    if (blockTime) await blockTime;
  })();

  let stopListener = null;
  const stopped = new Promise((resolve) => {
    stopListener = resolve;
    if (runSignal.aborted) resolve();
    else runSignal.addEventListener('abort', stopListener);
  });
  try {
    await Promise.race([work, stopped]);
  } finally {
    runSignal.removeEventListener('abort', stopListener);
    work.catch(() => {});
  }
  if (signal?.aborted) {
    finish.abort();
    throw signal.reason;
  }
  const timedOut = deadline.aborted;

  const gap = (code) => {
    if (code === 'calls') return { code, limit: L.maxCalls };
    if (code === 'time' || code === 'stop') return { code: 'time', limitMs: L.deadlineMs };
    if (code === 'derivations') return { code, limit: L.maxDerivations };
    return { code };
  };
  // A node left unverified gets the first gap that applies: its own account read failed; a controller account it
  // needed was cut by the slice; its walk was cut short (requests, deadline, derivations, or a controller read that
  // failed); it was still open at the deadline; transactions were examined; its list was empty or every transaction
  // came back null; its signature or transaction requests failed; skipped or not tried.
  const gapOf = (q) => {
    const unread = q.known === undefined && q.read === undefined && !q.readError;
    if (q.readError) return gap(q.readError);
    if (q.cut) return { code: 'account_cut', read: q.cut.read, space: q.cut.space };
    if (q.stop) return gap(q.stop);
    const target = targets.includes(q);
    if (timedOut && (unread || (target && !q.pass.done))) return gap('time');
    if (target) {
      const pass = q.pass;
      if (pass.listError) return gap(pass.listError);
      if (pass.examined > 0) return { code: 'not_matched', examined: pass.examined, oldestTime: pass.oldestTime };
      if (noHistory(pass)) return { code: 'no_history' };
      if (pass.failed) return gap(pass.failed);
      return { code: 'not_matched', examined: 0, oldestTime: null };
    }
    if (wantsHistory.includes(q)) return { code: 'skipped', limit: L.historyTargets };
    return { code: 'not_tried' };
  };
  const result = {
    nodes: nodesOf(gapOf),
    floor: run.floor ? { ...run.floor } : null,
    slots: run.slots,
    transactions: run.transactions,
    stats: { calls: rpc.stats.rpc_calls, byMethod: { ...byMethod }, derivations: run.derivations, missing: run.missing, ms: Date.now() - started },
  };
  // Nothing of this run may still be in flight once it has answered.
  finish.abort();
  return result;
}
