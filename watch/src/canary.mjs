// The devnet canary, read every tick: the canary account, the honeypot key and the bounty program's ProgramData in
// one getMultipleAccounts call (so all three come from one slot) on Helius devnet, or on the public devnet RPC without
// a Helius key, plus the canary key's history every 10th tick. The status logic is the GitHub watchdog's own
// (app/scripts/watchdog-logic.mjs, imported unchanged).
//
// Where each event goes (docs/canary-runbook.md sections 1 and 4, and the founder's decision for Watch):
// - The public channel gets one silent status line a day, and only while the canary is alive on both providers.
//   Watch never posts tripped, signed, drained, history_gap or missing there.
// - tripped, signed: subscribers (/watch canary) get the alert; the admin gets the runbook's ready-to-post draft
//   after the two providers agree, and posts it by hand.
// - drained: subscribers and the admin, the admin copy with "send check_honeypot from /bounty".
// - history_gap, missing, read failures, two providers that disagree, a held channel line: the admin only. A
//   history gap is not a status subscribers are told about, so it does not tell them "alive" either.
// - back to alive, bounty program redeployed or its authority changed: subscribers only.
// - surplus: nowhere; /canary shows it.
// A status change counts only once the second provider (the public devnet RPC) reads the same. Without a Helius key
// there is no second provider (runbook: two independent sources before anything goes out): a change of status then goes
// to the admin chat alone, saying so, and the daily channel line is held.

import { decodeCanary, honeypotCheck, signedBy, watchStatus } from '../../app/scripts/watchdog-logic.mjs';
import { LOADER_UPGRADEABLE } from '../../app/src/lib/authority/constants.mjs';
import { isBytes, u64le } from '../../app/src/lib/authority/bytes.mjs';
import { addrAt } from '../../app/src/lib/authority/keys.mjs';
import { decodeProgramAccount, decodeProgramData } from '../../app/src/lib/authority/program.mjs';
import { RpcError } from '../../app/src/lib/authority/rpc.mjs';
import { BudgetError } from './budget.mjs';
import { adminNotice, CANARY, canaryAlert, canaryDailyLine, canaryDraft } from './messages.mjs';

export const CANARY_SLICE = Object.freeze({ offset: 0, length: 66 });
const HOUR_MS = 3600000;
/** A signature by the canary key, or a gap in its history, keeps its status this long (the watchdog's window). */
export const WINDOW_MS = 48 * HOUR_MS;
/** getSignaturesForAddress limit: a 21st entry means more transactions than Watch reads. */
export const HISTORY_LIMIT = 21;
export const PENDING_MAX = 20;
export const PENDING_PER_TICK = 2;
/** A transaction the RPC still cannot serve after this many reads counts as a gap. */
export const PENDING_TRIES = 10;
export const MISSING_STRIKES = 2;
/** Ticks the two providers may disagree before the admin hears of it. */
export const UNCONFIRMED_TICKS = 3;
/** Failed reads in a row before the admin hears of it. */
export const READ_FAILURES_NOTICE = 5;
/** Subrequests the confirmation and history reads leave for the rest of the tick. */
export const CANARY_KEEP = 15;
/** The daily line's "Last signature by the canary key: none read in the last 24 h" is verified on-chain only when
 *  Watch read the key's history without a break for this long, most recently within 2 history intervals. */
export const COVERAGE_MS = 24 * HOUR_MS;

const CLUSTER = 'devnet';
const SUBSCRIBER_EVENT = Object.freeze({ tripped: 'canary_tripped', signed: 'canary_signed', drained: 'canary_drained', alive: 'canary_alive' });

/** The canary account in full: disc 8 | tripped 1 | tripped_slot u64 | claimer 32 | honeypot_baseline u64 |
 *  total_funded u64 | bump 1 (66 bytes). claimer is null for all-zero bytes (not tripped by a claim). Null when
 *  shorter. watchdog-logic's decodeCanary reads the same tripped and baseline (canary.test checks they agree). */
export function decodeCanaryDetails(bytes) {
  if (!isBytes(bytes) || bytes.length < 66) return null;
  const claimer = bytes.subarray(17, 49).every((b) => b === 0) ? null : addrAt(bytes, 17);
  return { tripped: bytes[8] === 1, trippedSlot: u64le(bytes, 9), claimer, baseline: u64le(bytes, 49), totalFunded: u64le(bytes, 57) };
}

/** A fresh state for meta.canary. */
export function initialCanaryState() {
  return { status: null, posted_status: null, admin_status: null, pending: [], missing_strikes: 0, read_failures: 0, unconfirmed: 0, unconfirmed_notified: false };
}

/**
 * One read of the trio on `side` (chain.devnet or chain.devnetConfirm). The third account is the ProgramData once
 * its address is known, else the bounty program account, whose bytes 4..36 name it. Returns
 * { slot, programData, pd: { slot, authority } | null, canary: decodeCanaryDetails(...) | null, balance (bigint) }.
 * canary is null unless the account exists, is owned by the bounty program and decodes.
 */
export async function readTrio(side, programData, { keep = 0 } = {}) {
  const { slot, accounts } = await side.getMultiple([CANARY.account, CANARY.honeypot, programData ?? CANARY.program], { dataSlice: CANARY_SLICE, keep });
  const [account, honeypot, third] = accounts;
  const upgradeable = third && third.owner === LOADER_UPGRADEABLE;
  let pdAddress = programData ?? null;
  let pd = null;
  if (!programData) pdAddress = upgradeable ? (decodeProgramAccount(third.bytes)?.programData ?? null) : null;
  else if (upgradeable) {
    const d = decodeProgramData(third.bytes);
    pd = d ? { slot: d.deploySlot, authority: d.authority } : null;
  }
  const balance = honeypot ? BigInt(honeypot.lamports) : 0n;
  if (!account || account.owner !== CANARY.program) return { slot, programData: pdAddress, pd, canary: null, balance };
  const base = decodeCanary(account.bytes);
  const details = decodeCanaryDetails(account.bytes);
  if (!base || !details) return { slot, programData: pdAddress, pd, canary: null, balance };
  return { slot, programData: pdAddress, pd, canary: { ...details, tripped: base.tripped, baseline: base.baseline }, balance };
}

/** The watchdog's status for a reading, given the history flags. */
export function statusOf(reading, { signed, gap }) {
  const check = honeypotCheck({ balance: reading.balance, baseline: reading.canary.baseline });
  return watchStatus({ tripped: reading.canary.tripped, check, signed, gap });
}

const isReadError = (e) => e instanceof RpcError || e instanceof BudgetError;
/** Marks a gap in what Watch read of the key's history: the status reads history_gap for WINDOW_MS, and the history
 *  covered without a break starts again now. */
const gapAt = (s, now) => {
  s.gap_at = now;
  s.gap_until = now + WINDOW_MS;
  s.history_since = now;
};
const dateOf = (now) => new Date(now).toISOString().slice(0, 10);
const hourOf = (now) => new Date(now).getUTCHours();
const persistent = (s) => JSON.stringify({ ...s, slot: undefined });

/**
 * Reads the canary key's new signatures (every Nth tick) and up to 2 pending transactions (every tick). It keeps
 * what the daily line needs to say how much of the history was read: history_since (the start of the stretch read
 * without a break: the first read, which only sets the cursor, or the latest gap) and history_read_at (the latest
 * signatures read that succeeded).
 */
async function readHistory(s, chain, { now, historyDue, keep }) {
  if (historyDue) {
    try {
      const entries = await chain.devnet.signatures(CANARY.honeypot, { until: s.sig_cursor ?? null, limit: HISTORY_LIMIT, keep });
      s.history_read_at = now;
      if (!s.history_started) {
        // The first run only sets the cursor; the GitHub watchdog covers the backlog.
        s.history_started = true;
        s.history_since = now;
        s.sig_cursor = entries[0]?.signature ?? null;
      } else if (entries.length >= HISTORY_LIMIT) {
        gapAt(s, now);
        s.sig_cursor = entries[0].signature;
      } else if (entries.length) {
        const known = new Set(s.pending.map((p) => p.sig));
        const fresh = entries.filter((e) => !known.has(e.signature)).reverse().map((e) => ({ sig: e.signature, slot: e.slot ?? null, tries: 0 }));
        s.pending = [...s.pending, ...fresh];
        if (s.pending.length > PENDING_MAX) {
          s.pending = s.pending.slice(-PENDING_MAX);
          gapAt(s, now);
        }
        s.sig_cursor = entries[0].signature;
      }
    } catch (e) {
      if (!isReadError(e)) throw e;
      s.history_errors = (s.history_errors ?? 0) + 1;
    }
  }
  const keepPending = [];
  let read = 0;
  for (const p of s.pending) {
    if (read >= PENDING_PER_TICK) {
      keepPending.push(p);
      continue;
    }
    let tx;
    try {
      tx = await chain.devnet.transaction(p.sig, { keep });
      read++;
    } catch (e) {
      if (!isReadError(e)) throw e;
      keepPending.push(p);
      read = PENDING_PER_TICK;
      continue;
    }
    if (!tx) {
      if (p.tries + 1 >= PENDING_TRIES) gapAt(s, now);
      else keepPending.push({ ...p, tries: p.tries + 1 });
      continue;
    }
    if (signedBy(tx, CANARY.honeypot)) {
      s.signed_sig = p.sig;
      s.signed_slot = tx.slot ?? p.slot;
      s.signed_at = now;
      s.signed_until = now + WINDOW_MS;
    }
  }
  s.pending = keepPending;
}

/**
 * The second provider's status for `primary`: a status, null when the read failed, or 'wait' when this tick's budget
 * could not pay for it (the next tick tries again, and that does not count as a disagreement). For 'signed' it
 * re-reads the signed transaction and checks the signer list; for the others it re-reads the trio.
 */
async function confirmStatus(chain, s, primary, flags, keep) {
  try {
    const c = await readTrio(chain.devnetConfirm, s.program_data ?? null, { keep });
    if (!c.canary) return 'missing';
    let signed = flags.signed;
    if (primary === 'signed') {
      const tx = await chain.devnetConfirm.transaction(s.signed_sig, { keep });
      signed = Boolean(tx && signedBy(tx, CANARY.honeypot));
    }
    return statusOf(c, { ...flags, signed });
  } catch (e) {
    if (e instanceof BudgetError) return 'wait';
    if (!isReadError(e)) throw e;
    return null;
  }
}

/**
 * One canary tick. state: meta.canary parsed (or null); deps: { chain, config, now, minute, budget, keep }.
 * Returns { state, dirty, events, direct, stats }:
 * - events: subscriber events (subject 'canary') for store.watchersOf / outbox.fanOut;
 * - direct: outbox rows [{ chatId, text, silent }] for the admin chat and the channel;
 * - dirty: whether anything besides the read slot changed (write meta.canary then, or at the 10-minute refresh).
 */
export async function canaryTick(state, { chain, config, now, minute = Math.floor(now / 60000), budget, keep = CANARY_KEEP }) {
  const before = { ...initialCanaryState(), ...(state ?? {}) };
  const s = { ...before, pending: [...(before.pending ?? [])] };
  const events = [];
  const direct = [];
  const links = { scanBase: config.scanBase, bountyPage: config.bountyPage };
  const admin = (text) => {
    if (config.adminChatId !== null && config.adminChatId !== undefined) direct.push({ chatId: config.adminChatId, text, silent: false });
  };
  const event = (type, extra = {}) => ({ type, subject: 'canary', cluster: CLUSTER, slot: s.slot, ...extra });
  const done = () => ({ state: s, dirty: persistent(s) !== persistent(before), events, direct, stats: { status: s.status } });
  if (!config.canaryClusters?.includes(CLUSTER)) return done();

  // 1. The trio on the first provider.
  let reading;
  try {
    reading = await readTrio(chain.devnet, s.program_data ?? null, { keep: 3 });
  } catch (e) {
    if (!isReadError(e)) throw e;
    s.read_failures = (s.read_failures ?? 0) + 1;
    if (s.read_failures === READ_FAILURES_NOTICE) admin(adminNotice({ code: 'canary_read_failed', cluster: CLUSTER, failures: s.read_failures, status: e.status ?? null }, links));
    return done();
  }
  s.read_failures = 0;
  if (reading.slot !== null && s.slot !== undefined && s.slot !== null && reading.slot < s.slot) return done();
  s.slot = reading.slot;
  if (!s.program_data && reading.programData) s.program_data = reading.programData;

  // 2. The bounty program (subscribers only).
  if (reading.pd) {
    const slot = String(reading.pd.slot);
    if (s.pd_slot !== undefined && s.pd_slot !== null && s.pd_slot !== slot) events.push(event('canary_program_redeployed', { deploySlot: [s.pd_slot, slot] }));
    if (s.pd_slot !== undefined && s.pd_slot !== null && (s.pd_authority ?? null) !== reading.pd.authority) events.push(event('canary_program_authority_changed', { authority: [s.pd_authority ?? null, reading.pd.authority] }));
    s.pd_slot = slot;
    s.pd_authority = reading.pd.authority;
  }

  // 3. Missing: not there, not owned by the bounty program, or not decodable (admin only).
  if (!reading.canary) {
    s.missing_strikes = (s.missing_strikes ?? 0) + 1;
    if (s.missing_strikes >= MISSING_STRIKES && s.status !== 'missing') {
      s.status = 'missing';
      if (s.admin_status !== 'missing') admin(canaryAlert(event('canary_missing', { strikes: s.missing_strikes }), { admin: true }, links));
      s.admin_status = 'missing';
    }
    return done();
  }
  s.missing_strikes = 0;
  Object.assign(s, {
    tripped: reading.canary.tripped,
    trippedSlot: String(reading.canary.trippedSlot),
    claimer: reading.canary.claimer,
    balance: String(reading.balance),
    baseline: String(reading.canary.baseline),
  });

  // 4. History: new signatures every Nth tick, pending transactions every tick.
  await readHistory(s, chain, { now, historyDue: minute % config.limits.canaryHistoryEveryMin === 0, keep });
  const flags = { signed: now < (s.signed_until ?? 0), gap: now < (s.gap_until ?? 0) };
  const primary = statusOf(reading, flags);

  // 5. First read: the baseline, without messages.
  const confirmed = s.posted_status !== null && s.posted_status !== undefined ? s.status : null;
  if (confirmed === null) {
    s.status = primary;
    s.posted_status = primary === 'history_gap' ? 'alive' : primary;
    s.admin_status = primary;
    return finish(primary);
  }

  // 6. A change of status counts once the second provider agrees. Without one (no Helius key) it counts at once,
  //    but only the admin hears of it.
  const single = !chain.devnetConfirm;
  let agreed = primary === s.status;
  let both = false;
  if (!agreed) {
    const second = single ? primary : await confirmStatus(chain, s, primary, flags, keep);
    both = !single && second === primary;
    if (second === 'wait') {
      // Not read this tick: neither an agreement nor a disagreement.
    } else if (second === primary) {
      agreed = true;
      s.unconfirmed = 0;
      s.unconfirmed_notified = false;
      apply(primary, both);
    } else {
      s.unconfirmed = (s.unconfirmed ?? 0) + 1;
      if (s.unconfirmed >= UNCONFIRMED_TICKS && !s.unconfirmed_notified) {
        s.unconfirmed_notified = true;
        admin(canaryAlert(event('canary_unconfirmed', { primary, confirm: second ?? 'not read' }), { admin: true }, links));
      }
    }
  } else {
    s.unconfirmed = 0;
    s.unconfirmed_notified = false;
  }
  return finish(agreed ? primary : null);

  /**
   * Sends what a confirmed status change calls for. posted_status is what subscribers were told last: a history gap
   * is not told to them (and does not tell them "alive"), and with a single provider they are told nothing.
   */
  function apply(status, agree) {
    s.status = status;
    if (!single && status !== 'history_gap' && status !== s.posted_status) {
      events.push(event(SUBSCRIBER_EVENT[status], subscriberFields(status, agree)));
      s.posted_status = status;
    }
    if (status !== s.admin_status) {
      if (status === 'tripped') admin(canaryDraft(event('canary_tripped', subscriberFields('tripped', agree)), links));
      else if (status === 'signed') admin(canaryDraft(event('canary_signed', subscriberFields('signed', agree)), links));
      else if (status === 'drained') admin(canaryAlert(event('canary_drained', subscriberFields('drained', agree)), { admin: true }, links));
      else if (status === 'history_gap') admin(canaryAlert(event('canary_history_gap', { confirmed: agree }), { admin: true }, links));
      else if (status === 'alive' && single) admin(canaryAlert(event('canary_alive', subscriberFields('alive', agree)), { admin: true }, links));
      s.admin_status = status;
    }
  }

  function subscriberFields(status, agree) {
    const one = single ? { single: true } : {};
    switch (status) {
      case 'tripped':
        return { confirmed: agree, ...one, trippedSlot: s.trippedSlot, claimer: s.claimer, balance: s.balance, baseline: s.baseline };
      case 'signed':
        return { confirmed: agree, ...one, signature: s.signed_sig, signatureSlot: s.signed_slot };
      case 'drained':
        return { confirmed: agree, ...one, balance: s.balance, baseline: s.baseline };
      default:
        return { confirmed: agree, ...one };
    }
  }

  /** Whether Watch read every transaction that mentions the canary key in the last 24 h: history read without a
   *  break since at least 24 h ago, most recently within two history intervals, and nothing left unread. */
  function historyCovered() {
    const fresh = 2 * config.limits.canaryHistoryEveryMin * 60000;
    return Number.isFinite(s.history_since) && s.history_since <= now - COVERAGE_MS && (s.history_read_at ?? 0) >= now - fresh && (s.pending ?? []).length === 0;
  }

  /** The daily channel line, once the hour has come: posted only while alive on both providers, else held (also
   *  without a second provider). Its signature line is verified on-chain only when historyCovered(). */
  async function finish(agreedStatus) {
    const hour = config.limits.channelDailyUtcHour;
    const today = dateOf(now);
    // The line names the bounty program's deploy slot, read from the tick after the ProgramData address is known.
    if (!config.channel || hourOf(now) < hour || s.daily_day === today || s.pd_slot === undefined || s.pd_slot === null) return done();
    const hold = (status) => {
      s.daily_day = today;
      admin(adminNotice({ code: 'canary_daily_held', cluster: CLUSTER, status, date: today }, links));
      return done();
    };
    // Unsettled (the providers disagree, or this tick could not ask the second one): retried each tick for an hour,
    // then held for the day.
    const unsettled = () => (hourOf(now) > hour ? hold('unconfirmed') : done());
    if (agreedStatus === null) return unsettled();
    if (agreedStatus !== 'alive') return hold(agreedStatus);
    if (single) return hold('no_second_provider');
    const second = both ? 'alive' : await confirmStatus(chain, s, 'alive', flags, keep);
    if (second !== 'alive') return unsettled();
    s.daily_day = today;
    const text = canaryDailyLine(
      { date: today, cluster: CLUSTER, tripped: false, confirmed: true, balance: s.balance, baseline: s.baseline, lastSignature: null, signatureLevel: historyCovered() ? 'verified' : 'not_identified', deploySlot: s.pd_slot },
      links,
    );
    direct.push({ chatId: config.channel, text, silent: true });
    return done();
  }
}
