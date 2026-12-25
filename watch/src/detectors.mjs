// What changed between two reads of a subject. A subject's fingerprint (subjects.fp) holds the bytes Watch compares,
// with every byte that changes on ordinary use zeroed, so an idle read compares two strings and decodes nothing; the
// "before" side of an alert is decoded from the stored fingerprint.
//
// Fingerprints:
// - '-' when there is no account;
// - wallet: `${owner}:${space}:${executable ? 1 : 0}` (lamports are left out);
// - otherwise `${owner}:${space}:${base64 of the bytes up to the end of KEEP[kind], masked to KEEP[kind]}`;
// - '!' + the last fingerprint that decoded, after a read that did not decode: /list then says "not read", no alert
//   is sent, and the next read that decodes is compared with the state before the gap.
//
// diff() is pure. describeEvents() then adds what the alerts say about new authorities (key kinds, SPL Token
// multisigs, verified multisig controllers: Squads v4 vaults, Squads v3 authorities, Coral signers) and new multisig
// members (the same controllers, and accounts of a reviewed post-quantum account program), which costs curve
// checks (at most 40 a tick; past them a key is shown as "not checked", so no alert waits for the budget), an RPC
// call per 100 addresses to read and one D1 call per tick.

import { DISC, frozenSet, LOADER_UPGRADEABLE, LOADER_V4, MAX_MULTIPLE_ACCOUNTS, SQUADS_V3, SQUADS_V4, STAKE_POOL_PROGRAMS, TOKEN_2022_PROGRAM, TOKEN_PROGRAM } from '../../app/src/lib/authority/constants.mjs';
import { base64ToBytes, hexToBytes, maskBytes } from '../../app/src/lib/authority/bytes.mjs';
import { CORAL_KEEP, decodeCoral } from '../../app/src/lib/authority/coral.mjs';
import { KIND_NOT_CHECKED } from '../../app/src/lib/authority/evidence.mjs';
import { keyKind, SMALL_ORDER } from '../../app/src/lib/authority/keys.mjs';
import { isPqAccount, PQ_ACCOUNT_PROGRAMS } from '../../app/src/lib/authority/pq.mjs';
import { decodeLoaderV4, decodeProgramData, LOADER_V4_KEEP, PROGRAMDATA_KEEP } from '../../app/src/lib/authority/program.mjs';
import { RpcError } from '../../app/src/lib/authority/rpc.mjs';
import { decodeSquadsV3Kept, decodeSquadsV4Kept, SQUADS_PERMISSIONS, SQUADS_V3_KEEP, SQUADS_V4_KEEP } from '../../app/src/lib/authority/squads.mjs';
import { decodeStakePool, STAKE_POOL_KEEP } from '../../app/src/lib/authority/stakePool.mjs';
import { decodeMintBase, decodeSplMultisig, MINT_KEEP, tokenAccountType } from '../../app/src/lib/authority/token.mjs';
import { BudgetError, takeCurves } from './budget.mjs';
import { vaultControllers } from './store.mjs';

export const KINDS = Object.freeze(['program', 'program_v4', 'mint', 'squads_v4', 'squads_v3', 'coral_multisig', 'stake_pool', 'wallet']);
/** Byte ranges each kind compares ([start, end), end may be Infinity). The Squads ranges zero the transaction
 *  indices, which move with every proposal; a Coral multisig keeps every byte, since proposals are separate
 *  accounts; a stake pool ends before its fees and totals, which move with deposits and every epoch (see the
 *  engine's SQUADS_V4_KEEP, SQUADS_V3_KEEP, CORAL_KEEP and STAKE_POOL_KEEP). */
export const KEEP = Object.freeze({ program: PROGRAMDATA_KEEP, program_v4: LOADER_V4_KEEP, mint: MINT_KEEP, squads_v4: SQUADS_V4_KEEP, squads_v3: SQUADS_V3_KEEP, coral_multisig: CORAL_KEEP, stake_pool: STAKE_POOL_KEEP });
/** The stake pool programs whose pools Watch follows: the SPL stake pool program, and the two programs Sanctum runs
 *  with the same account layout (SanctumSpl and SanctumSplMulti), each checked against a recorded pool
 *  (test/fixtures/rpc/stake-pools.json). Scan recognises a scanned pool by the engine's STAKE_POOL_PROGRAMS, the SPL
 *  program alone, which stays as it is. */
export const POOL_PROGRAMS = frozenSet([...STAKE_POOL_PROGRAMS, 'SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY', 'SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn']);
/** The authorities of a stake pool that Watch follows: the follows role of each, and its field in the decoded pool and
 *  in a stake_pool_changed event. The SOL deposit and SOL withdraw authorities are not among them. */
export const POOL_ROLES = Object.freeze([Object.freeze(['manager', 'manager']), Object.freeze(['staker', 'staker']), Object.freeze(['stake_deposit', 'stakeDepositAuthority'])]);
export const NO_ACCOUNT = '-';
export const NOT_READ = '!';
/** Consecutive reads without an account before Watch reports the account closed. */
export const MISSES_TO_CLOSE = 2;
/** The bucket of a subject Watch no longer reads (a finalized loader-v4 program): no tick reads bucket -1. */
export const NOT_POLLED = -1;
/** The slice an SPL Token multisig needs: m, n, the flag and 11 signer slots. */
export const MULTISIG_SLICE = Object.freeze({ offset: 0, length: 355 });
/** The slice of an address that no Ed25519 key signs for: more than any account of a post-quantum key is expected to hold.
 *  A rule asks for an exact length, so a longer account never matches one. */
export const SIGNER_SLICE = Object.freeze({ offset: 0, length: 4096 });

/** Where each kind's kept bytes end (Infinity: the whole read). */
const KEEP_END = Object.freeze(Object.fromEntries(Object.entries(KEEP).map(([kind, keep]) => [kind, Math.max(...keep.map(([, end]) => end))])));
const spaceOf = (account) => (Number.isSafeInteger(account.space) ? account.space : '?');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CODES = Uint8Array.from(ALPHABET, (c) => c.charCodeAt(0));
const PAD = 61; // '='

/**
 * Standard base64 (with padding) of bytes[0..end), with every byte outside `keep` zeroed: the same text as
 * bytesToBase64(maskBytes(bytes.subarray(0, end), keep)) (detectors.test checks it), in a fraction of the time, since
 * an idle tick computes one for every subject it reads. A single range from 0 needs no masked copy.
 */
export function maskedBase64(bytes, keep, end = bytes.length) {
  const n = Math.min(bytes.length, end);
  const b = keep.length === 1 && keep[0][0] <= 0 && keep[0][1] >= n ? bytes : maskBytes(bytes.subarray(0, n), keep);
  const out = new Array(Math.ceil(n / 3) * 4);
  let o = 0;
  let i = 0;
  for (; i + 2 < n; i += 3) {
    const v = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
    out[o++] = CODES[v >> 18];
    out[o++] = CODES[(v >> 12) & 63];
    out[o++] = CODES[(v >> 6) & 63];
    out[o++] = CODES[v & 63];
  }
  if (n - i > 0) {
    const v = (b[i] << 16) | (n - i === 2 ? b[i + 1] << 8 : 0);
    out[o++] = CODES[v >> 18];
    out[o++] = CODES[(v >> 12) & 63];
    out[o++] = n - i === 2 ? CODES[(v >> 6) & 63] : PAD;
    out[o++] = PAD;
  }
  return String.fromCharCode.apply(null, out);
}

/** The fingerprint of an account read for a subject of `kind` (null account: '-'). */
export function fingerprint(kind, account) {
  if (!account) return NO_ACCOUNT;
  if (kind === 'wallet') return `${account.owner}:${spaceOf(account)}:${account.executable ? 1 : 0}`;
  const keep = KEEP[kind];
  if (!keep) throw new TypeError(`no fingerprint for kind ${kind}`);
  const bytes = account.bytes ?? new Uint8Array(0);
  return `${account.owner}:${spaceOf(account)}:${maskedBase64(bytes, keep, KEEP_END[kind])}`;
}

/**
 * The facts a fingerprint holds, or null when it does not decode (a '!' mark, a wrong owner, malformed bytes):
 * - program: { owner, space, deploySlot, authority }; program_v4: { owner, space, deploySlot, authority, status,
 *   nextVersion? }
 * - mint: { owner, space, mintAuthority, freezeAuthority, decimals, initialized }
 * - squads_v4: { owner, space, configAuthority, threshold, timeLockSeconds, rentCollector, bump, members }
 * - squads_v3: { owner, space, threshold, authorityIndex, msChangeIndex, bump, createKey, allowExternalExecute, keys }
 * - coral_multisig: { owner, space, owners, threshold, nonce, ownerSetSeqno }
 * - stake_pool: { owner, space, manager, staker, stakeDepositAuthority, stakeWithdrawBumpSeed, validatorList,
 *   reserveStake, poolMint, accountType, program } (program is the owner)
 * - wallet: { exists: false } for '-', else { exists: true, owner, space, executable }
 * space is null when the RPC did not report it.
 */
export function decodeFingerprint(kind, fp) {
  if (typeof fp !== 'string' || fp === '' || fp.startsWith(NOT_READ)) return null;
  if (fp === NO_ACCOUNT) return kind === 'wallet' ? { exists: false } : null;
  const parts = fp.split(':');
  if (parts.length !== 3) return null;
  const [owner, spaceText, data] = parts;
  const space = /^\d+$/.test(spaceText) ? Number(spaceText) : null;
  if (kind === 'wallet') return { exists: true, owner, space, executable: data === '1' };
  let bytes;
  try {
    bytes = base64ToBytes(data);
  } catch {
    return null;
  }
  switch (kind) {
    case 'program': {
      const d = owner === LOADER_UPGRADEABLE ? decodeProgramData(bytes) : null;
      return d && { owner, space, deploySlot: d.deploySlot, authority: d.authority };
    }
    case 'program_v4': {
      const d = owner === LOADER_V4 ? decodeLoaderV4(bytes) : null;
      return d && d.status !== 'unknown' ? { owner, space, ...d } : null;
    }
    case 'mint': {
      const d = owner === TOKEN_PROGRAM || owner === TOKEN_2022_PROGRAM ? decodeMintBase(bytes) : null;
      if (!d || !d.initialized) return null;
      return { owner, space, mintAuthority: d.mintAuthority, freezeAuthority: d.freezeAuthority, decimals: d.decimals, initialized: d.initialized };
    }
    case 'squads_v4': {
      const d = owner === SQUADS_V4 ? decodeSquadsV4Kept(bytes) : null;
      return d && { owner, space, ...d };
    }
    case 'squads_v3': {
      const d = owner === SQUADS_V3 ? decodeSquadsV3Kept(bytes) : null;
      return d && { owner, space, ...d };
    }
    case 'coral_multisig': {
      // CORAL_KEEP keeps the discriminator, and decodeCoral checks it and the owner.
      const d = decodeCoral({ owner, bytes });
      return d && { owner, space, ...d };
    }
    case 'stake_pool': {
      // STAKE_POOL_KEEP keeps the account type, and decodeStakePool checks it and the owner.
      const d = decodeStakePool({ owner, bytes }, POOL_PROGRAMS);
      return d && { owner, space, ...d };
    }
    default:
      return null;
  }
}

/** The owner and discriminator a kind's account must carry where its fingerprint zeroes the discriminator. */
const DISCRIMINATED = Object.freeze({ squads_v4: [SQUADS_V4, hexToBytes(DISC.squadsV4Multisig)], squads_v3: [SQUADS_V3, hexToBytes(DISC.squadsV3Ms)] });
const discriminatorHolds = (kind, account) => {
  const want = DISCRIMINATED[kind];
  return !want || (account.owner === want[0] && account.bytes?.length >= 8 && want[1].every((b, i) => account.bytes[i] === b));
};

/** UpgradeableLoaderState tags: 0 uninitialized, 1 buffer, 2 program, 3 ProgramData. */
const PROGRAM_DATA_TAG = 3;

/**
 * Whether an account read at a ProgramData address holds no ProgramData at all: another owner, no data, or a loader
 * tag below 3. Closing a program, or moving it to loader v4, empties its ProgramData, and anyone can then send the
 * address lamports, which leaves a System account (or an uninitialized loader account, which can even be made a
 * buffer) that nobody can sign for, since the address is a PDA. Such a read counts as no account, so the close or the
 * move is still found. A tag-3 account too short to decode, or a tag above 3, stays "did not decode".
 */
export function holdsNoProgramData(account) {
  if (!account || account.owner !== LOADER_UPGRADEABLE) return true;
  const b = account.bytes ?? new Uint8Array(0);
  if (account.space === 0 || b.length === 0) return true;
  if (b.length < 4) return false;
  return ((b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0) < PROGRAM_DATA_TAG;
}

const CLOSED_EVENT = Object.freeze({ program_v4: 'program_closed', mint: 'mint_closed', squads_v4: 'squads_closed', squads_v3: 'squads_v3_closed', coral_multisig: 'coral_closed', stake_pool: 'stake_pool_closed', wallet: 'wallet_closed' });
/** Follows edges that go when a subject has no authority any more (closed, or a finalized loader-v4 program): no
 *  multisig controls it then, so its watchers stop hearing about one through it. */
const noEdges = (...roles) => roles.map((role) => ({ role, to: null }));
const EDGES_OF = Object.freeze({ program: ['upgrade'], program_v4: ['upgrade'], mint: ['mint', 'freeze'], stake_pool: POOL_ROLES.map(([role]) => role) });
const spaceChanged = (b, a) => b.space !== null && a.space !== null && b.space !== a.space;
const isProgram = (kind) => kind === 'program' || kind === 'program_v4';

const authorityOf = (address) => (address ? { address } : null);
const tokenProgramOf = (owner) => (owner === TOKEN_2022_PROGRAM ? 'token_2022' : 'token');

/**
 * The event for a mint or a loader-v4 program whose account exists again after Watch reported it closed: it was
 * created again at the same address, and the alert names what it holds now. Null for the other kinds, whose new
 * baseline is set without an alert (wallets have wallet_created).
 */
function recreatedEvent(kind, address, slot, after, closedSlot) {
  const base = { subject: address, slot, closedSlot };
  if (kind === 'mint') return { ...base, type: 'mint_recreated', tokenProgram: tokenProgramOf(after.owner), mintAuthority: authorityOf(after.mintAuthority), freezeAuthority: authorityOf(after.freezeAuthority) };
  if (kind === 'program_v4') return { ...base, type: 'program_recreated', loader: 'loader_v4', deploySlot: after.deploySlot, status: after.status, authority: authorityOf(after.authority) };
  return null;
}

/**
 * Why two reads of a mint can only be a close and a new initialization in between, or null: the token program
 * changed (a token program never hands its account to another owner), the decimals changed (no instruction does
 * that), or a Token-2022 mint (which can be closed) has an authority where it had none.
 */
function reinitialized(before, after) {
  if (before.owner !== after.owner) return 'token_program';
  if (before.decimals !== after.decimals) return 'decimals';
  const appeared = (b, a) => b === null && a !== null;
  if (after.owner === TOKEN_2022_PROGRAM && (appeared(before.mintAuthority, after.mintAuthority) || appeared(before.freezeAuthority, after.freezeAuthority))) return 'authority_appeared';
  return null;
}

/** Authority events of one role, or null for none → key, which no instruction can do. */
function authorityEvents(role, beforeAuth, afterAuth, base, beforeSlot) {
  if (beforeAuth === afterAuth) return [];
  if (beforeAuth === null) return null;
  const before = { address: beforeAuth, slot: beforeSlot };
  return [afterAuth === null ? { ...base, type: `${role}_authority_removed`, before } : { ...base, type: `${role}_authority_changed`, before, after: { address: afterAuth } }];
}

/** Onto event `e`: threshold and member count when either changed ([before, after] each), and the keys added and
 *  removed, for a multisig whose members are a plain key list (Squads v3, Coral). */
function membersChanged(e, [thresholdBefore, thresholdAfter], [keysBefore, keysAfter]) {
  if (thresholdBefore !== thresholdAfter || keysBefore.length !== keysAfter.length) {
    e.threshold = [thresholdBefore, thresholdAfter];
    e.members = [keysBefore.length, keysAfter.length];
  }
  const was = new Set(keysBefore);
  const now = new Set(keysAfter);
  const added = keysAfter.filter((k) => !was.has(k)).map((key) => ({ key }));
  const removed = keysBefore.filter((k) => !now.has(k)).map((key) => ({ key }));
  if (added.length) e.added = added;
  if (removed.length) e.removed = removed;
}

/** Events between two decoded states of one subject, or null when the change is one no instruction can make. */
function compare(kind, subject, before, after, slot) {
  const base = { subject: subject.address, slot };
  const beforeSlot = subject.slot ?? null;
  switch (kind) {
    case 'program':
    case 'program_v4': {
      const events = [];
      const loader = kind === 'program' ? 'upgradeable' : 'loader_v4';
      const sameAuthority = before.authority === after.authority && after.authority !== null;
      if (before.deploySlot !== after.deploySlot) {
        events.push({
          ...base,
          type: 'program_redeployed',
          loader,
          deploySlot: [before.deploySlot, after.deploySlot],
          ...(spaceChanged(before, after) ? { size: [before.space, after.space] } : {}),
          ...(sameAuthority ? { authority: { address: after.authority } } : {}),
        });
      } else if (spaceChanged(before, after)) {
        events.push({ ...base, type: 'program_resized', loader, size: [before.space, after.space], deploySlot: after.deploySlot });
      }
      if (kind === 'program_v4' && before.status !== after.status) events.push({ ...base, type: 'program_status_changed', status: [before.status, after.status] });
      // Finalizing clears the authority; the status event says so.
      if (kind === 'program_v4' && after.status === 'finalized') return events;
      const auth = authorityEvents('upgrade', before.authority, after.authority, base, beforeSlot);
      return auth === null ? null : [...events, ...auth];
    }
    case 'mint': {
      const why = reinitialized(before, after);
      if (why) {
        return [
          {
            ...base,
            type: 'mint_recreated',
            why,
            tokenProgram: tokenProgramOf(after.owner),
            ...(why === 'token_program' ? { tokenPrograms: [tokenProgramOf(before.owner), tokenProgramOf(after.owner)] } : {}),
            ...(why === 'decimals' ? { decimals: [before.decimals, after.decimals] } : {}),
            before: { mintAuthority: before.mintAuthority, freezeAuthority: before.freezeAuthority, slot: beforeSlot },
            mintAuthority: authorityOf(after.mintAuthority),
            freezeAuthority: authorityOf(after.freezeAuthority),
          },
        ];
      }
      const mint = authorityEvents('mint', before.mintAuthority, after.mintAuthority, base, beforeSlot);
      const freeze = authorityEvents('freeze', before.freezeAuthority, after.freezeAuthority, base, beforeSlot);
      return mint === null || freeze === null ? null : [...mint, ...freeze];
    }
    case 'squads_v4': {
      const e = { ...base, type: 'squads_changed' };
      if (before.threshold !== after.threshold || before.members.length !== after.members.length) {
        e.threshold = [before.threshold, after.threshold];
        e.members = [before.members.length, after.members.length];
      }
      if (before.timeLockSeconds !== after.timeLockSeconds) e.timeLock = [before.timeLockSeconds, after.timeLockSeconds];
      const was = new Map(before.members.map((m) => [m.key, m.mask]));
      const now = new Map(after.members.map((m) => [m.key, m.mask]));
      const added = after.members.filter((m) => !was.has(m.key)).map((m) => ({ key: m.key, mask: m.mask }));
      const removed = before.members.filter((m) => !now.has(m.key)).map((m) => ({ key: m.key }));
      const permissions = after.members.filter((m) => was.has(m.key) && was.get(m.key) !== m.mask).map((m) => ({ key: m.key, before: was.get(m.key), after: m.mask }));
      if (added.length) e.added = added;
      if (removed.length) e.removed = removed;
      if (permissions.length) e.permissions = permissions;
      if (before.configAuthority !== after.configAuthority) e.configAuthority = [before.configAuthority, after.configAuthority];
      if (before.rentCollector !== after.rentCollector) e.rentCollector = [before.rentCollector, after.rentCollector];
      return Object.keys(e).length > 3 ? [e] : [];
    }
    case 'squads_v3': {
      // bump and create_key are seeds of the multisig's own address and do not change.
      const e = { ...base, type: 'squads_v3_changed' };
      membersChanged(e, [before.threshold, after.threshold], [before.keys, after.keys]);
      if (before.authorityIndex !== after.authorityIndex) e.authorityIndex = [before.authorityIndex, after.authorityIndex];
      if (before.allowExternalExecute !== after.allowExternalExecute) e.externalExecute = [before.allowExternalExecute, after.allowExternalExecute];
      if (before.msChangeIndex !== after.msChangeIndex) e.changeIndex = [before.msChangeIndex, after.msChangeIndex];
      return Object.keys(e).length > 3 ? [e] : [];
    }
    case 'coral_multisig': {
      // The nonce is the signer's bump and does not change.
      const e = { ...base, type: 'coral_changed' };
      membersChanged(e, [before.threshold, after.threshold], [before.owners, after.owners]);
      if (before.ownerSetSeqno !== after.ownerSetSeqno) e.ownerSetSeqno = [before.ownerSetSeqno, after.ownerSetSeqno];
      return Object.keys(e).length > 3 ? [e] : [];
    }
    case 'stake_pool': {
      // The other fields of the range (bump, validator list, reserve stake, pool mint) are set when the pool is created,
      // like the bump and create_key of a Squads v3 multisig, so no event names them.
      const e = { ...base, type: 'stake_pool_changed' };
      for (const [, field] of POOL_ROLES) if (before[field] !== after[field]) e[field] = { before: { address: before[field], slot: beforeSlot }, after: { address: after[field] } };
      return Object.keys(e).length > 3 ? [e] : [];
    }
    case 'wallet': {
      const events = [];
      if (before.owner !== after.owner) events.push({ ...base, type: 'wallet_owner_changed', owner: [before.owner, after.owner] });
      const changed = {};
      if (spaceChanged(before, after)) changed.space = [before.space, after.space];
      if (before.executable !== after.executable) changed.executable = [before.executable, after.executable];
      if (Object.keys(changed).length) events.push({ ...base, type: 'wallet_changed', ...changed });
      return events;
    }
    default:
      return [];
  }
}

/**
 * Compares a subjects row with this tick's reading ({ slot, account } or { error }) and returns
 * { address, update, events, skipped?, gone?, notRead? }:
 * - update: the subjects columns to write (store.commitTick), or null when nothing changed;
 * - events: alerts, before describeEvents adds key kinds and controllers;
 * - skipped: 'error' (no reading) or 'stale' (a reply below the slot of the stored fingerprint);
 * - gone: a ProgramData account missing on 2 consecutive reads (an account that holds no ProgramData counts as
 *   missing, see holdsNoProgramData); the program account decides between "closed" and "moved to loader v4" (see
 *   describeEvents);
 * - notRead: { reason } when the read did not decode ('undecodable') or showed an authority where there was none
 *   ('authority_appeared'): no alert, '!' marks the fingerprint, and the admin gets one notice.
 * A reply is accepted only at or above the slot of the stored fingerprint; an account must be missing on 2
 * consecutive reads before it counts as closed; the first read that decodes sets the baseline without alerts.
 */
export function diff(subject, reading) {
  const address = subject.address;
  const out = { address, update: null, events: [] };
  if (!reading || reading.error || !('account' in reading)) return { ...out, skipped: 'error' };
  const slot = reading.slot ?? null;
  if (subject.slot !== null && subject.slot !== undefined && slot !== null && slot < subject.slot) return { ...out, skipped: 'stale' };
  const { kind } = subject;
  const stored = typeof subject.fp === 'string' ? subject.fp : null;
  const marked = stored !== null && stored.startsWith(NOT_READ);
  const good = marked ? stored.slice(1) || null : stored;
  const misses = subject.misses ?? 0;
  const clear = marked || misses > 0;
  const account = kind === 'program' && reading.account && holdsNoProgramData(reading.account) ? null : reading.account;

  if (!account) {
    if (good === null) return { ...out, update: { address, fp: NO_ACCOUNT, slot, misses: 0 } };
    if (good === NO_ACCOUNT) return clear ? { ...out, update: { address, fp: NO_ACCOUNT, misses: 0 } } : out;
    if (misses + 1 < MISSES_TO_CLOSE) return { ...out, update: { address, misses: misses + 1 } };
    if (kind === 'program') return { ...out, gone: true };
    const update = { address, fp: NO_ACCOUNT, slot, misses: 0, ...(kind === 'program_v4' ? { authority: null } : {}), ...(EDGES_OF[kind] ? { follows: noEdges(...EDGES_OF[kind]) } : {}) };
    return { ...out, update, events: [{ type: CLOSED_EVENT[kind], subject: address, slot }] };
  }

  const notRead = (reason) => (marked ? (misses ? { ...out, update: { address, misses: 0 } } : out) : { ...out, update: { address, fp: NOT_READ + (good ?? ''), misses: 0 }, notRead: { reason } });
  // A Squads fingerprint zeroes the discriminator, so it is checked on the bytes read.
  if (!discriminatorHolds(kind, account)) return notRead('undecodable');
  const fp = fingerprint(kind, account);
  if (fp === good) return clear ? { ...out, update: { address, fp, misses: 0 } } : out;
  const after = decodeFingerprint(kind, fp);
  if (!after) return notRead('undecodable');
  const update = { address, fp, slot, misses: 0, ...(isProgram(kind) ? { authority: after.authority ?? null } : {}) };
  if (kind === 'program_v4' && after.status === 'finalized') {
    update.bucket = NOT_POLLED;
    update.follows = noEdges('upgrade');
  }
  const baseline = { ...out, update };
  if (good === null) return baseline;
  if (good === NO_ACCOUNT) {
    if (kind === 'wallet') return { ...baseline, events: [{ type: 'wallet_created', subject: address, slot, owner: after.owner, space: after.space, executable: after.executable }] };
    const recreated = recreatedEvent(kind, address, slot, after, subject.slot ?? null);
    return recreated ? { ...baseline, events: [recreated] } : baseline;
  }
  const before = decodeFingerprint(kind, good);
  if (!before) return baseline;
  const events = compare(kind, subject, before, after, slot);
  if (events === null) return notRead('authority_appeared');
  return { ...baseline, events };
}

// ---------------------------------------------------------------------------------------------------------------
// Describing authorities

const ROLE_OF = Object.freeze({ upgrade: 'upgrade', mint: 'mint', freeze: 'freeze' });
/** The owner a fingerprint records (the mint's token program, for a mint). */
const ownerOf = (fp) => (typeof fp === 'string' && fp.includes(':') ? fp.slice(0, fp.indexOf(':')) : null);

/** The authorities an event sets, by follows role: [{ role, auth }], where auth is the event's Authority object (it
 *  gets a key kind and, for a program-derived address, a controller) or null for none. */
function newAuthorities(e) {
  const role = ROLE_OF[e.type.split('_')[0]];
  if (role && e.type.endsWith('_authority_changed')) return [{ role, auth: e.after }];
  if (role && e.type.endsWith('_authority_removed')) return [{ role, auth: null }];
  if (e.type === 'program_moved_to_loader_v4' || e.type === 'program_recreated') return [{ role: 'upgrade', auth: e.authority ?? null }];
  if (e.type === 'mint_recreated') return [{ role: 'mint', auth: e.mintAuthority }, { role: 'freeze', auth: e.freezeAuthority }];
  if (e.type === 'stake_pool_changed') return POOL_ROLES.filter(([, field]) => e[field]).map(([role, field]) => ({ role, auth: e[field].after }));
  return [];
}

/** The authorities an event names as they were before it, which alerts show with their key kinds (a re-created mint's
 *  former authorities are shown as addresses alone). */
function formerAuthorities(e) {
  if (e.type === 'stake_pool_changed') return POOL_ROLES.flatMap(([, field]) => (e[field] ? [e[field].before] : []));
  return e.before?.address ? [e.before] : [];
}

/** The roles whose authority can be an SPL Token multisig, which token programs alone honor. */
const TOKEN_ROLES = new Set(['mint', 'freeze']);

/**
 * Key kinds for one invocation, from its budget of curve checks (budget.curve), each address checked once.
 * - of(address): keyKind, or KIND_NOT_CHECKED once the budget is spent (a small-order address costs nothing);
 * - reserve(addresses): checks all of them now, or none (false) when the budget cannot pay for all, for a summary
 *   that needs every key.
 */
export function kindMemo(budget) {
  const memo = new Map();
  return {
    of(address) {
      if (!memo.has(address)) {
        if (!SMALL_ORDER.has(address) && !takeCurves(budget, 1)) return KIND_NOT_CHECKED;
        memo.set(address, keyKind(address));
      }
      return memo.get(address);
    },
    reserve(addresses) {
      const fresh = [...new Set(addresses.filter((a) => a && !memo.has(a)))];
      if (!takeCurves(budget, fresh.filter((a) => !SMALL_ORDER.has(a)).length)) return false;
      for (const a of fresh) memo.set(a, keyKind(a));
      return true;
    },
  };
}

/** summarizeSquadsV4 with key kinds from `kindOf` (a kindMemo's of(), so no key is checked twice); the config
 *  authority, which acts without a vote, is checked before the members. Keys past the curve budget count as
 *  member_kinds.not_checked. */
export function squadsSummary(d, kindOf = keyKind) {
  const config = d.configAuthority === null ? null : { address: d.configAuthority, kind: kindOf(d.configAuthority) };
  const member_kinds = { single_key: 0, pda: 0, burned: 0 };
  for (const m of d.members) {
    const k = kindOf(m.key);
    member_kinds[k] = (member_kinds[k] ?? 0) + 1;
  }
  return {
    threshold: d.threshold,
    time_lock_seconds: d.timeLockSeconds,
    members: d.members.length,
    voters: d.members.filter((m) => m.mask & SQUADS_PERMISSIONS.vote).length,
    member_kinds,
    config_authority: config,
  };
}

/** { single_key, pda, burned } counts of `keys` from `kindOf`, plus not_checked when a key was past the budget. */
function memberKinds(keys, kindOf) {
  const counts = { single_key: 0, pda: 0, burned: 0 };
  for (const key of keys) {
    const k = kindOf(key);
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
}

/** summarizeSquadsV3 with key kinds from `kindOf` (a kindMemo's of()). */
export function squadsV3Summary(d, kindOf = keyKind) {
  return { threshold: d.threshold, authority_index_max: d.authorityIndex, members: d.keys.length, member_kinds: memberKinds(d.keys, kindOf) };
}

/** summarizeCoral with key kinds from `kindOf` (a kindMemo's of()). */
export function coralSummary(d, kindOf = keyKind) {
  return { threshold: d.threshold, members: d.owners.length, member_kinds: memberKinds(d.owners, kindOf) };
}

/** splMultisigSummary with key kinds from `kindOf`. keys_alone_reach_threshold is null when signers that were not
 *  checked could decide it. */
export function splSummary({ m, signers }, kindOf = keyKind) {
  const list = signers.map((s) => ({ address: s, kind: kindOf(s) }));
  const keys = list.filter((s) => s.kind === 'single_key').length;
  const unchecked = list.filter((s) => s.kind === KIND_NOT_CHECKED).length;
  return { type: 'spl_token', m, n: signers.length, signers: list, exposed_signers: keys, keys_alone_reach_threshold: keys >= m ? true : keys + unchecked >= m ? null : false };
}

/** `list` split into pieces of at most `n`. */
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));
/** `list` starting at index `by` (mod its length), so the same entries are not always first. */
const rotated = (list, by) => {
  if (list.length < 2) return list;
  const k = ((by % list.length) + list.length) % list.length;
  return [...list.slice(k), ...list.slice(0, k)];
};

/** Per multisig kind: the controller type that messages.mjs shows, the field its index goes in (none for a Coral
 *  signer), the keys its summary checks and the summary. */
const MULTISIG = Object.freeze({
  squads_v4: { type: 'squads_v4_vault', index: 'vault_index', keys: (f) => [...f.members.map((m) => m.key), f.configAuthority].filter(Boolean), summary: squadsSummary },
  squads_v3: { type: 'squads_v3_authority', index: 'authority_index', keys: (f) => f.keys, summary: squadsV3Summary },
  coral_multisig: { type: 'coral_signer', index: null, keys: (f) => f.owners, summary: coralSummary },
});
/** The controller types of a verified multisig controller. */
export const MULTISIG_CONTROLLERS = Object.freeze(Object.values(MULTISIG).map((m) => m.type));

/**
 * A verified multisig controller (a value of store.vaultControllers) as alerts and /watch replies show it:
 * { type: 'squads_v4_vault', vault_index } | { type: 'squads_v3_authority', authority_index } | { type:
 * 'coral_signer' }, with multisig, followed: false when Watch does not read the multisig (no chat watches it, so no
 * follows edge goes to it), and the multisig's summary from its stored fingerprint when the curve budget of `kinds`
 * (a kindMemo) covers all of its keys.
 */
export function multisigController(vault, kinds) {
  const kind = MULTISIG[vault.multisigKind] ? vault.multisigKind : 'squads_v4';
  const m = MULTISIG[kind];
  const controller = { type: m.type, ...(m.index ? { [m.index]: vault.vaultIndex } : {}), multisig: vault.multisig, ...(vault.followed === false ? { followed: false } : {}) };
  const facts = decodeFingerprint(kind, vault.multisigFp);
  if (!facts || !kinds.reserve(m.keys(facts))) return controller;
  return { ...controller, ...m.summary(facts, kinds.of) };
}

/**
 * Completes this tick's diff results in place, in order of priority. A read that the subrequest budget cannot pay
 * for defers its results (their update and events are dropped, so the next tick sees the same change again); the
 * curve budget never defers anything.
 * - A ProgramData missing twice: head reads of the program accounts, 100 to a call (owned by loader v4 → moved, the
 *   subject is re-targeted to the program account; otherwise → closed).
 * - Key kinds (curve checks, at most 40 a tick), most telling first: the authorities the alerts name now, then the
 *   ones they had before, then added multisig members. Results take turns by `rotate` (the minute) within each step,
 *   so no subject is always served first. A key past the budget is shown as "key kind not checked".
 * - Mint and freeze authorities: one read of the new authorities ({0, 355}), since an SPL Token multisig sits at an
 *   address on the curve; its m of n and signer kinds are shown when the multisig belongs to the mint's own token
 *   program (the only one that honors it; another program's multisig is a plain address to it).
 * - Program-derived authorities: one D1 read of the verified multisig controllers (store.vaultControllers: Squads v4
 *   vaults, Squads v3 authorities, Coral signers). A controller of a multisig that Watch reads adds a follows edge to
 *   it; any other new authority, or none, removes the edge of that role (a program that moved to loader v4
 *   included), and a controller of a multisig nobody watches gets the hint to watch it. A closed program loses its
 *   edge too.
 * - Added multisig members off the curve: the same D1 read names the ones a known multisig signs as. No edge follows.
 * - What no known multisig signs as, among the added members off the curve and, once a post-quantum account program was
 *   reviewed, the new authorities: one read of these addresses ({0, 4096}). An account of a reviewed post-quantum account program gets the controller { type: 'pq_account',
 *   program }; for a member, anything else gets { type: 'not_identified', owner } (the program that owns the account,
 *   null without one).
 * deps: { subjects (by address or a list), chain, db, budget, keep, rotate, reviewed } (keep: subrequests to leave for
 * later steps; reviewed: the post-quantum account programs, pq.mjs). Returns { deferred: number }.
 */
export async function describeEvents(results, { subjects, chain, db, budget, keep = 0, rotate = 0, reviewed = PQ_ACCOUNT_PROGRAMS }) {
  const byAddress = subjects instanceof Map ? subjects : new Map((subjects ?? []).map((s) => [s.address, s]));
  const kinds = kindMemo(budget);
  let deferred = 0;
  const defer = (r) => {
    if (r.deferred) return;
    r.deferred = true;
    r.update = null;
    r.events = [];
    deferred++;
  };

  // 1. ProgramData gone twice: read the program accounts.
  for (const gone of chunks(results.filter((r) => r.gone && !r.deferred), MAX_MULTIPLE_ACCOUNTS)) {
    let read = null;
    try {
      read = await chain.mainnet.getMultiple(gone.map((r) => r.address), { dataSlice: { offset: 0, length: 82 }, keep });
    } catch (e) {
      if (!(e instanceof BudgetError) && !(e instanceof RpcError)) throw e;
    }
    gone.forEach((r, i) => {
      if (!read) return defer(r);
      const subject = byAddress.get(r.address);
      const account = read.accounts[i];
      const v4 = account && account.owner === LOADER_V4 ? decodeLoaderV4(account.bytes) : null;
      if (v4 && v4.status !== 'unknown') {
        r.update = { address: r.address, kind: 'program_v4', poll_address: r.address, slice: 'head', fp: fingerprint('program_v4', account), slot: read.slot, misses: 0, authority: v4.authority };
        if (v4.status === 'finalized') r.update.bucket = NOT_POLLED;
        r.events = [{ type: 'program_moved_to_loader_v4', subject: r.address, slot: read.slot, programData: subject?.poll_address ?? null, status: v4.status, authority: v4.authority ? { address: v4.authority } : null }];
      } else {
        r.update = { address: r.address, fp: NO_ACCOUNT, slot: read.slot, misses: 0, authority: null, follows: noEdges('upgrade') };
        r.events = [{ type: 'program_closed', subject: r.address, slot: read.slot, programData: subject?.poll_address ?? null }];
      }
    });
  }

  // 2. Key kinds, from the curve budget, most telling first.
  const live = rotated(results.filter((r) => r.events.length && !r.deferred), rotate);
  const named = (e) => [...newAuthorities(e).map((s) => s.auth), e.type === 'program_redeployed' ? e.authority : null].filter((a) => a?.address);
  for (const r of live) for (const e of r.events) for (const a of named(e)) a.kind = kinds.of(a.address);
  for (const r of live) for (const e of r.events) for (const a of formerAuthorities(e)) a.kind = kinds.of(a.address);
  for (const r of live) for (const e of r.events) for (const m of e.added ?? []) m.kind = kinds.of(m.key);

  // 3. New authorities that need a read (token roles) or a vault lookup (program-derived addresses).
  const follow = (r, role, to) => {
    r.update.follows = [...(r.update.follows ?? []), { role, to }];
  };
  const changes = [];
  for (const r of live) {
    for (const e of r.events) {
      for (const { role, auth } of newAuthorities(e)) {
        if (auth?.address) changes.push({ r, e, role, auth });
        else follow(r, role, null);
      }
    }
  }
  const tokenReads = [...new Set(changes.filter((c) => TOKEN_ROLES.has(c.role) && c.auth.kind !== 'burned').map((c) => c.auth.address))];
  const tokenAccounts = new Map();
  for (const part of chunks(tokenReads, MAX_MULTIPLE_ACCOUNTS)) {
    try {
      const read = await chain.mainnet.getMultiple(part, { dataSlice: MULTISIG_SLICE, keep });
      part.forEach((a, i) => tokenAccounts.set(a, read.accounts[i]));
    } catch (e) {
      if (!(e instanceof BudgetError) && !(e instanceof RpcError)) throw e;
      const failed = new Set(part);
      for (const c of changes) if (failed.has(c.auth.address)) defer(c.r);
    }
  }
  // A key whose kind was not checked may still be a known vault: it is looked up too, so its edge is not dropped.
  const mayBeVault = (auth) => auth.kind === 'pda' || auth.kind === KIND_NOT_CHECKED;
  const members = live.flatMap((r) => r.events.flatMap((e) => (e.added ?? []).filter(mayBeVault).map((m) => ({ r, m }))));
  const pdas = [...new Set([...changes.filter((c) => !c.r.deferred && mayBeVault(c.auth)).map((c) => c.auth.address), ...members.filter((x) => !x.r.deferred).map((x) => x.m.key)])];
  let vaults = new Map();
  if (pdas.length) {
    if (budget && !budget.take('d1', 1, { keep })) {
      for (const c of changes) if (pdas.includes(c.auth.address)) defer(c.r);
      for (const x of members) defer(x.r);
    } else {
      vaults = await vaultControllers(db, pdas);
    }
  }
  for (const { r, role, auth } of changes) {
    if (r.deferred) continue;
    const account = tokenAccounts.get(auth.address);
    const multisig = account && account.owner === ownerOf(r.update.fp) && tokenAccountType(account) === 'multisig' ? decodeSplMultisig(account.bytes) : null;
    if (multisig?.initialized) auth.kind = splSummary(multisig, kinds.of);
    const vault = mayBeVault(auth) ? vaults.get(auth.address) : null;
    // A verified vault is derived from its multisig: off the curve, whether or not this tick checked it.
    if (vault) auth.kind = 'pda';
    if (auth.kind === 'pda') auth.controller = vault ? multisigController(vault, kinds) : { type: 'not_identified' };
    follow(r, role, vault?.followed ? vault.multisig : null);
  }
  for (const { r, m } of members) {
    const vault = r.deferred ? null : vaults.get(m.key);
    if (vault) Object.assign(m, { kind: 'pda', controller: multisigController(vault, kinds) });
  }

  // 4. What signs for the other addresses off the curve. A key that was not checked can be on it, so it is left alone.
  const unnamed = [
    ...changes.filter((c) => reviewed.length && !c.r.deferred && c.auth.controller?.type === 'not_identified').map((c) => ({ r: c.r, address: c.auth.address, name: (controller) => controller.type === 'pq_account' && (c.auth.controller = controller) })),
    ...members.filter(({ r, m }) => !r.deferred && m.kind === 'pda' && !m.controller).map(({ r, m }) => ({ r, address: m.key, name: (controller) => (m.controller = controller) })),
  ];
  for (const part of chunks([...new Set(unnamed.map((u) => u.address))], MAX_MULTIPLE_ACCOUNTS)) {
    const asked = unnamed.filter((u) => part.includes(u.address));
    try {
      const read = await chain.mainnet.getMultiple(part, { dataSlice: SIGNER_SLICE, keep });
      for (const u of asked) {
        const account = read.accounts[part.indexOf(u.address)];
        u.name(isPqAccount(account, reviewed) ? { type: 'pq_account', program: account.owner } : { type: 'not_identified', owner: account?.owner ?? null });
      }
    } catch (e) {
      if (!(e instanceof BudgetError) && !(e instanceof RpcError)) throw e;
      for (const u of asked) defer(u.r);
    }
  }
  return { deferred };
}
