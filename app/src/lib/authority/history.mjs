// readiness.mjs's transaction walk without derivations or reads: the accounts an instruction names, the fields that
// make an account a signer, valid signature-list entries, and the controller candidates that one jsonParsed
// transaction offers for an address. A candidate only says where to look: the caller confirms it by deriving the
// address from the candidate's account and reading that account (classify.mjs, index.mjs).
// Every function here is pure and never throws: malformed replies give empty results.

import { CORAL_MULTISIG, GOVERNANCE_PROGRAMS, PLUMBING, SIGNER_FIELDS, SQUADS_V3, SQUADS_V4 } from './constants.mjs';
import { governanceLoggers } from './governance.mjs';
import { isAddress } from './keys.mjs';

const isObject = (v) => v !== null && typeof v === 'object';

/** Nesting that accountsOf follows inside a parsed instruction's info; jsonParsed replies stay far below it. */
const MAX_INFO_DEPTH = 16;
/** The highest stack height taken from a reply; anything else counts as an inner instruction at height 2. */
const MAX_STACK_HEIGHT = 64;

/** readiness.mjs's accountsOf: the `accounts` of an unparsed (or partially decoded) instruction, its strings only;
 *  else every address inside the `parsed.info` of a parsed one. [] for anything malformed. */
export function accountsOf(ix) {
  if (!isObject(ix)) return [];
  if (Array.isArray(ix.accounts)) return ix.accounts.filter((a) => typeof a === 'string');
  const out = [];
  const walk = (v, depth) => {
    if (typeof v === 'string') {
      if (isAddress(v)) out.push(v);
    } else if (depth < MAX_INFO_DEPTH && isObject(v)) {
      for (const x of Array.isArray(v) ? v : Object.values(v)) walk(x, depth + 1);
    }
  };
  if (isObject(ix.parsed)) walk(ix.parsed.info, 0);
  return out;
}

/** readiness.mjs's signsIn: `a` is in a SIGNER_FIELDS field or in info.signers of a parsed instruction whose type
 *  does not start with "initialize" (there those fields name a future authority, not a signer). */
export function signsIn(ix, a) {
  const parsed = isObject(ix) ? ix.parsed : null;
  if (!isObject(parsed) || typeof parsed.type !== 'string' || parsed.type.startsWith('initialize')) return false;
  const info = isObject(parsed.info) ? parsed.info : {};
  return SIGNER_FIELDS.some((f) => info[f] === a) || (Array.isArray(info.signers) && info.signers.includes(a));
}

/** readiness.mjs's commonCandidates: the programs present in every use, in the order of the first use.
 *  `uses` is [{ candidates: string[] }]. */
export function commonCandidates(uses) {
  if (!Array.isArray(uses) || uses.length === 0) return [];
  const lists = uses.map((u) => (Array.isArray(u?.candidates) ? u.candidates : []));
  return lists[0].filter((p) => lists.every((list) => list.includes(p)));
}

/** The valid entries of a getSignaturesForAddress reply, newest first as the RPC lists them: { signature (a
 *  non-empty string), slot (an integer >= 0), err (null for a transaction that succeeded), blockTime (seconds, or
 *  null) }. Any other entry is dropped; a reply that is not an array gives []. */
export function signatureEntries(reply) {
  if (!Array.isArray(reply)) return [];
  const out = [];
  for (const e of reply) {
    if (!isObject(e) || typeof e.signature !== 'string' || e.signature === '' || !Number.isInteger(e.slot) || e.slot < 0) continue;
    out.push({ signature: e.signature, slot: e.slot, err: e.err ?? null, blockTime: Number.isFinite(e.blockTime) ? e.blockTime : null });
  }
  return out;
}

const empty = () => ({ present: false, candidates: [], uses: [], seenWith: [] });

/** An instruction the walk can use: an object with a string program id. */
const usable = (ix) => isObject(ix) && typeof ix.programId === 'string';

function heightOf(ix) {
  const h = ix.stackHeight ?? 2;
  return Number.isInteger(h) && h >= 1 && h <= MAX_STACK_HEIGHT ? h : 2;
}

/**
 * Controller candidates for `target` in one jsonParsed getTransaction result, without derivations or reads, in
 * readiness.mjs's order (inspectTransaction, then sameTransactionMatch):
 * 1. For each outer instruction whose group (it and its inner instructions, height = stackHeight ?? 2) holds
 *    target, each instruction of the group that holds target, in order:
 *      Squads v4 → { type: 'squads_v4', multisig: accounts[0], source: 'instruction' }
 *      Squads v3 → { type: 'squads_v3', multisig: accounts[0], source: 'instruction' }
 *      Coral     → { type: 'coral', multisig: accounts[0], source: 'instruction' }
 *      a program in governancePrograms, or one that printed "GOVERNANCE-INSTRUCTION:" (governanceLoggers)
 *                → { type: 'governance', program, accounts, source: 'instruction' }
 *      any other program outside PLUMBING with at most stakePoolMaxAccounts accounts
 *                → { type: 'stake_pool', program, accounts, source: 'instruction' }
 * 2. When target is present: every account of every Squads v4 instruction of the transaction (target, PLUMBING and
 *    Sysvar accounts dropped) as { type: 'squads_v4', multisig, source: 'same_transaction' }, then the same for
 *    Squads v3, then one { type: 'governance', program, accounts, source: 'same_transaction' } per governance
 *    program.
 * Candidates are de-duplicated by type and multisig (Squads, Coral) or program (governance, stake pool): the first
 * one is kept, and a later governance or stake-pool candidate of the same program adds its new accounts to it, so
 * no account readiness.mjs would try is lost.
 * uses: readiness.mjs's signing uses, one per instruction at height > 1 where target signsIn: the programs above it
 * (PLUMBING aside) that hold target, innermost first, else all programs above it. seenWith: the programs (PLUMBING
 * aside) of the instructions that hold target. Neither is used by Scan; they are the census's inputs.
 * Never throws: a missing message, instructions or inner groups that are not arrays, instructions that are not
 * objects or have no string program id, and accounts or log lines that are not strings are skipped, which can
 * leave { present: false, candidates: [], uses: [], seenWith: [] }.
 */
export function transactionCandidates(tx, target, options = {}) {
  try {
    return walkTransaction(tx, target, options ?? {});
  } catch {
    return empty();
  }
}

function walkTransaction(tx, target, { governancePrograms = GOVERNANCE_PROGRAMS, stakePoolMaxAccounts = 64 }) {
  const message = isObject(tx) && isObject(tx.transaction) ? tx.transaction.message : null;
  if (typeof target !== 'string' || target === '' || !isObject(message) || !Array.isArray(message.instructions)) return empty();
  const meta = isObject(tx.meta) ? tx.meta : {};
  const inner = new Map();
  for (const g of Array.isArray(meta.innerInstructions) ? meta.innerInstructions : []) {
    if (isObject(g) && Number.isInteger(g.index) && Array.isArray(g.instructions)) inner.set(g.index, g.instructions);
  }
  const listed = governancePrograms instanceof Set || Array.isArray(governancePrograms) ? governancePrograms : [];
  const governance = governanceLoggers(meta.logMessages, listed);

  const candidates = [];
  const byKey = new Map();
  const add = (c) => {
    const key = `${c.type}:${c.multisig ?? c.program}`;
    const first = byKey.get(key);
    if (!first) {
      byKey.set(key, c);
      candidates.push(c);
    } else if (first.accounts) {
      for (const a of c.accounts) if (!first.accounts.includes(a)) first.accounts.push(a);
    }
  };

  const seenWith = new Set();
  const uses = [];
  const everything = [];
  let present = false;
  message.instructions.forEach((outer, index) => {
    const entries = [];
    if (usable(outer)) entries.push({ ix: outer, height: 1 });
    for (const ix of inner.get(index) ?? []) if (usable(ix)) entries.push({ ix, height: heightOf(ix) });
    everything.push(...entries);
    if (!entries.some((e) => accountsOf(e.ix).includes(target))) return;
    present = true;
    const stack = [];
    for (const { ix, height } of entries) {
      stack.length = height - 1;
      stack[height - 1] = ix;
      const accounts = accountsOf(ix);
      if (!accounts.includes(target)) continue;
      const program = ix.programId;
      if (!PLUMBING.has(program)) seenWith.add(program);
      if (program === SQUADS_V4 && accounts[0]) add({ type: 'squads_v4', multisig: accounts[0], source: 'instruction' });
      else if (program === SQUADS_V3 && accounts[0]) add({ type: 'squads_v3', multisig: accounts[0], source: 'instruction' });
      else if (program === CORAL_MULTISIG && accounts[0]) add({ type: 'coral', multisig: accounts[0], source: 'instruction' });
      else if (governance.has(program)) add({ type: 'governance', program, accounts: [...new Set(accounts)], source: 'instruction' });
      else if (!PLUMBING.has(program) && accounts.length <= stakePoolMaxAccounts) add({ type: 'stake_pool', program, accounts: [...new Set(accounts)], source: 'instruction' });
      // `target` held a signing role here. Only a program above this instruction can have signed for it, and a
      // signature made higher up is handed down with the account, so every program above that received it is a
      // candidate; failing that, every program above.
      if (height > 1 && signsIn(ix, target)) {
        const above = stack.slice(0, height - 1).reverse().filter((p) => p && !PLUMBING.has(p.programId));
        const holding = above.filter((p) => accountsOf(p).includes(target));
        const list = [...new Set((holding.length ? holding : above).map((p) => p.programId))];
        if (list.length) uses.push(list);
      }
    }
  });

  if (present) {
    const v4 = new Set();
    const v3 = new Set();
    const gov = new Map();
    for (const { ix } of everything) {
      const program = ix.programId;
      const accounts = accountsOf(ix).filter((x) => x !== target && !PLUMBING.has(x) && !x.startsWith('Sysvar'));
      if (program === SQUADS_V4) accounts.forEach((x) => v4.add(x));
      else if (program === SQUADS_V3) accounts.forEach((x) => v3.add(x));
      else if (governance.has(program)) {
        if (!gov.has(program)) gov.set(program, new Set());
        accounts.forEach((x) => gov.get(program).add(x));
      }
    }
    for (const multisig of v4) add({ type: 'squads_v4', multisig, source: 'same_transaction' });
    for (const multisig of v3) add({ type: 'squads_v3', multisig, source: 'same_transaction' });
    for (const [program, accounts] of gov) add({ type: 'governance', program, accounts: [...accounts], source: 'same_transaction' });
  }
  return { present, candidates, uses, seenWith: [...seenWith] };
}
