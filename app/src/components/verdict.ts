import type { Address } from '@solana/kit';
import { t, type Key } from '../copy';
import { bigintText, durationText, utcMinute } from '../lib/format';
import type { Authority, Controller, ControllerGap, ControlRow, KeyKind, Multisig, ProgramControl, ReadInfo, SolanaReport, ThresholdController } from '../lib/solana';
import type { Tone } from './ui';

// An Ed25519 key is quantum-exposed, not exploitable today. An authority one derived key can use (a lone key, or a
// multisig whose threshold one key meets) is red; a multisig that needs several is amber; a revoked authority holds
// no key at all.

/** Fewest distinct Ed25519 keys that meet the threshold. A key listed twice fills two slots on-chain. */
function keysNeeded({ m, signers }: Multisig): number {
  const slots = new Map<string, number>();
  for (const s of signers) if (s.kind === 'exposed') slots.set(s.address, (slots.get(s.address) ?? 0) + 1);
  let filled = 0;
  let keys = 0;
  for (const n of [...slots.values()].sort((x, y) => y - x)) {
    if (filled >= m) break;
    filled += n;
    keys++;
  }
  return keys;
}

// A controller the lookup identified always comes before the key kind: a Coral multisig account is on the curve, so
// its kind is 'exposed', and it must never count as a lone key.

type Threshold = ThresholdController & { found: Controller['found'] };

/** A Squads v4 or v3 or Coral controller, or null. */
export function thresholdOf(c: Controller | undefined): Threshold | null {
  return c && (c.type === 'squads_v4' || c.type === 'squads_v3' || c.type === 'coral') ? c : null;
}

/** A Squads v4 config authority that can sign: an Ed25519 key or a program-derived address. One that no key can sign
 *  for counts as none here: it can change nothing, and every config change needs it, so the config never changes. */
const configSigner = (c: Threshold) => (c.configAuthority?.kind === 'burned' ? null : c.configAuthority);

/** A Squads v4 multisig whose approved transactions wait: a time lock above 0 that no config authority can change. */
const timeLocked = (c: Threshold) => c.type === 'squads_v4' && (c.timeLockSeconds ?? 0) > 0 && configSigner(c) === null;

/** A Squads v4 multisig without a time lock that one can still be set on: by a member vote, or by its config
 *  authority. A config authority no key can sign for keeps it at 0. */
const timeLockSettable = (c: Threshold) => c.type === 'squads_v4' && (c.timeLockSeconds ?? 0) === 0 && c.configAuthority?.kind !== 'burned';

/** m and n of a threshold controller: its threshold, and the members who can vote (Squads v4) or all its members
 *  (Squads v3, Coral). */
export function controllerCounts(c: Threshold): { m: number; n: number } {
  return { m: c.threshold, n: c.type === 'squads_v4' ? c.members.filter((x) => x.vote).length : c.members.length };
}

/** The m and n a row's badge shows: a threshold controller's or an SPL Token multisig's. */
export function authorityCounts(a: Authority | undefined): { m: number; n: number } | undefined {
  const c = thresholdOf(a?.controller);
  if (c) return controllerCounts(c);
  return a?.multisig ? { m: a.multisig.m, n: a.multisig.signers.length } : undefined;
}

/** A quantum-exposed authority that a single derived key can use. */
function oneKey(authority: Authority | undefined): boolean {
  return keysToAct(authority) === 1;
}

const CONTROLLER_BADGE: Readonly<Record<Controller['type'], Key>> = {
  squads_v4: 'authV4',
  squads_v3: 'authV3',
  coral: 'authCoral',
  governance: 'authDao',
  stake_pool: 'authStakePool',
  pq_key: 'authPqKey',
};

/** A native post-quantum key signs as this authority itself. */
const isPqKey = (a: Authority | undefined): boolean => a?.controller?.type === 'pq_key';

/** The badge of one authority row. An authority that was not read says so, never "None". */
export function authorityBadge(authority: Authority | undefined): [Tone, Key] {
  if (authority === undefined) return ['muted', 'authNotRead'];
  if (authority === null) return ['good', 'authNone'];
  const c = authority.controller;
  if (c) {
    if (c.type === 'pq_key') return ['info', CONTROLLER_BADGE.pq_key];
    const threshold = thresholdOf(c);
    return [oneKey(authority) ? 'bad' : 'warn', threshold && timeLocked(threshold) ? 'authV4Locked' : CONTROLLER_BADGE[c.type]];
  }
  if (authority.multisig) return [oneKey(authority) ? 'bad' : 'warn', authority.kind === 'exposed' ? 'authMultisigExposed' : 'authMultisigPda'];
  return authority.kind === 'exposed' ? ['bad', 'authExposed'] : ['warn', 'authPda'];
}

/** Badge for who can upgrade a program: its authority, or its closed or built-in state. */
export function controlBadge(control: ProgramControl): [Tone, Key] {
  if (control === 'closed') return ['muted', 'vClosed'];
  if (control === 'builtin') return ['good', 'vBuiltin'];
  return authorityBadge(control);
}

/** The "not exploitable today" note for a result that shows quantum-exposed keys, or null if it shows none: todayKey
 *  when one key can act, todayMultisig when several Ed25519 keys together can (an SPL Token multisig of Ed25519
 *  signers, or multisig members). */
export function todayNote(authorities: (Authority | undefined)[]): Key | null {
  if (authorities.some(oneKey)) return 'todayKey';
  const several = (a: Authority | undefined) => {
    if (a?.controller) return (thresholdOf(a.controller)?.memberKeys ?? 0) >= 2;
    return a?.kind === 'exposed';
  };
  return authorities.some(several) ? 'todayMultisig' : null;
}

// The two-axis verdict: who controls an address, and how quantum-exposed those keys are. Every value states what was
// read and how it is known; none of them is a score or a ranking. An authority reads as held by a post-quantum key only
// when the address derives from the public key in a transaction that key signed; nothing else Scan reads can show it.

/** The evidence levels of the authority engine (authority/evidence.mjs). 'inferred' is never produced by Scan yet. */
export type Evidence = 'verified' | 'inferred' | 'not_identified' | 'not_read';
/** The key-kind level, plus the controller level for a program-derived address, as describeControl() states them. */
export type RowEvidence = { level: Evidence; controller: Evidence | null };

const verified = (): RowEvidence => ({ level: 'verified', controller: null });

/** How an authority was read: not read when the field was missing; otherwise verified on-chain. A controller the
 *  lookup identified is verified on-chain too (its account read, the address derived from it); for any other lone
 *  program-derived address the controller is not identified. */
export function rowEvidence(a: Authority | undefined): RowEvidence {
  if (a === undefined) return { level: 'not_read', controller: null };
  if (a?.controller) return { level: 'verified', controller: 'verified' };
  if (a && !a.multisig && a.kind === 'pda') return { level: 'verified', controller: 'not_identified' };
  return verified();
}

/** How a program's (or an owner program's) upgrade control was read: a closed or built-in program is read from the
 *  account itself; anything else is its authority's evidence. */
export function controlEvidence(c: ProgramControl): RowEvidence {
  return c === 'closed' || c === 'builtin' ? verified() : rowEvidence(c);
}

/** Header classes. */
export type ControlClass =
  | 'single_key'
  | 'multisig'
  | 'time_locked'
  | 'dao'
  | 'program'
  | 'revoked'
  | 'no_upgrade_key'
  | 'builtin'
  | 'closed'
  | 'no_critical'
  | 'not_identified';
/** Quantum-exposure lines. pq_key: one native post-quantum key, which says nothing about how it is kept. */
export type QuantumClass =
  | 'key'
  | 'pq_key'
  | 'multisig_one'
  | 'multisig'
  | 'multisig_pda'
  | 'members_one'
  | 'members'
  | 'members_pda'
  | 'config_key'
  | 'config_pda'
  | 'dao'
  | 'pda'
  | 'none'
  | 'other_rows'
  | 'not_read'
  | 'owner_key'
  | 'owner_pq_key'
  | 'owner_members'
  | 'owner_dao'
  | 'owner_pda'
  | 'owner_none'
  | 'owner_not_read';

/** What a controller's time lock is: a Squads v4 multisig waits, holds none, or has one a config authority can change;
 *  Squads v3 and Coral cannot hold one; a DAO's hold-up time is not read. */
export type TimeLockFact = { kind: 'waits'; seconds: number } | { kind: 'none' } | { kind: 'config'; seconds: number } | { kind: 'none_type' } | { kind: 'not_read' };

export type Axes = {
  tone: Tone;
  control: ControlClass;
  /** multisig: m and signers.length; a threshold controller: its threshold and the members who can vote. */
  counts?: { m: number; n: number };
  /** Of the authority that sets the control axis. */
  evidence: RowEvidence;
  quantum: QuantumClass;
  /** Exposed-kind multisig: distinct Ed25519 keys that meet m; a threshold controller: its members' keys to act. */
  keys?: number;
  /** The controller behind the authority that sets the control axis: its time lock. */
  timeLock?: TimeLockFact;
};

export type CardVerdict = Axes & {
  /** todayNote() over every authority on the card. */
  today: Key | null;
  /** Controlled cards: the row the axes describe. */
  basisRow: number | null;
  /** R11: the row marked "Sets the verdict". */
  decidingRow: number | null;
};

/** Distinct Ed25519 keys that can use `a`: 1 for a lone key, keysNeeded() for a multisig of kind 'exposed'; null for a
 *  PDA, a pda-kind multisig, null and undefined. A threshold controller: 1 when an Ed25519 config authority can act
 *  alone, its members' keys to act otherwise (a config authority whose controller is not identified leaves only a
 *  count of 1 standing; one no key can sign for changes nothing); null for a DAO or a stake pool, whose programs' own
 *  checks decide, and for a post-quantum key. */
export function keysToAct(a: Authority | undefined): number | null {
  const c = a?.controller;
  if (c) {
    const threshold = thresholdOf(c);
    if (!threshold) return null;
    if (threshold.configAuthority?.kind === 'exposed') return 1;
    if (threshold.configAuthority?.kind === 'pda') return threshold.memberKeys === 1 ? 1 : null;
    return threshold.memberKeys;
  }
  if (!a || a.kind !== 'exposed') return null;
  return a.multisig ? keysNeeded(a.multisig) : 1;
}

/** The time lock of the controller behind `a`; null without a controller, or for a stake pool. A config authority no
 *  key can sign for cannot change it, so it reads as a time lock without a config authority. */
export function timeLockOf(a: Authority | undefined): TimeLockFact | null {
  const c = a?.controller;
  if (!c) return null;
  if (c.type === 'squads_v4') {
    const seconds = c.timeLockSeconds ?? 0;
    if (configSigner(c)) return { kind: 'config', seconds };
    return seconds > 0 ? { kind: 'waits', seconds } : { kind: 'none' };
  }
  if (c.type === 'squads_v3' || c.type === 'coral') return { kind: 'none_type' };
  return c.type === 'governance' ? { kind: 'not_read' } : null;
}

/** Both axes for the controller behind an authority (R145: verified on-chain, controller verified). */
function controllerAxes(a: NonNullable<Authority>, c: Controller): Axes {
  const tone = authorityBadge(a)[0];
  const evidence: RowEvidence = { level: 'verified', controller: 'verified' };
  const lock = timeLockOf(a);
  const timeLock = lock ? { timeLock: lock } : {};
  if (c.type === 'pq_key') return { tone, control: 'single_key', evidence, quantum: 'pq_key' };
  if (c.type === 'governance') return { tone, control: 'dao', evidence, quantum: 'dao', ...timeLock };
  if (c.type === 'stake_pool') return { tone, control: 'program', evidence, quantum: 'pda', ...timeLock };
  const counts = controllerCounts(c);
  const control = timeLocked(c) ? 'time_locked' : 'multisig';
  if (c.configAuthority?.kind === 'exposed') return { tone, control: 'multisig', counts, evidence, quantum: 'config_key', ...timeLock };
  if (c.memberKeys === 1) return { tone, control, counts, evidence, quantum: 'members_one', keys: 1, ...timeLock };
  if (c.configAuthority?.kind === 'pda') return { tone, control: 'multisig', counts, evidence, quantum: 'config_pda', ...timeLock };
  if (c.memberKeys === null) return { tone, control, counts, evidence, quantum: 'members_pda', ...timeLock };
  return { tone, control, counts, evidence, quantum: 'members', keys: c.memberKeys, ...timeLock };
}

/** Both axes for one authority. The tone always equals authorityBadge(a)[0]. */
export function authorityAxes(a: Authority | undefined): Axes {
  const tone = authorityBadge(a)[0];
  const evidence = rowEvidence(a);
  if (a === undefined) return { tone, control: 'not_identified', evidence, quantum: 'not_read' };
  if (a === null) return { tone, control: 'revoked', evidence, quantum: 'none' };
  if (a.controller) return controllerAxes(a, a.controller);
  if (a.multisig) {
    const counts = { m: a.multisig.m, n: a.multisig.signers.length };
    if (a.kind !== 'exposed') return { tone, control: 'multisig', counts, evidence, quantum: 'multisig_pda' };
    const keys = keysNeeded(a.multisig);
    return { tone, control: 'multisig', counts, evidence, quantum: keys === 1 ? 'multisig_one' : 'multisig', keys };
  }
  return a.kind === 'exposed' ? { tone, control: 'single_key', evidence, quantum: 'key' } : { tone, control: 'program', evidence, quantum: 'pda' };
}

/** A controlled card: the critical authority that needs the fewest distinct Ed25519 keys sets both axes (R11), card
 *  order breaking ties. An unread critical authority could be a single key, so unless a lone key already decides, the
 *  header says not identified rather than anything weaker. */
export function rowsAxes(rows: ControlRow[]): CardVerdict {
  const today = todayNote(rows.map((r) => r.authority));
  const held = rows.flatMap((r, i) => (r.critical && r.authority ? [{ a: r.authority, i }] : []));
  const unread = rows.findIndex((r) => r.critical && r.authority === undefined);
  const keysFor = (a: Authority | undefined) => keysToAct(a) ?? Infinity;
  // Strict <: card order breaks ties.
  const pick = held.reduce<(typeof held)[number] | null>((best, x) => (!best || keysFor(x.a) < keysFor(best.a) ? x : best), null);
  if (pick && (keysFor(pick.a) === 1 || unread === -1)) {
    return { ...authorityAxes(pick.a), today, basisRow: pick.i, decidingRow: held.length > 1 ? pick.i : null };
  }
  if (unread !== -1) return { ...authorityAxes(undefined), today, basisRow: unread, decidingRow: null };
  if (rows.some((r) => r.authority)) {
    return { tone: 'info', control: 'no_critical', evidence: verified(), quantum: 'other_rows', today, basisRow: null, decidingRow: null };
  }
  // A ProgramData card, whose only critical row is the upgrade authority.
  const onlyUpgrade = rows.every((r) => !r.critical || r.label === 'rowUpgradeAuthority');
  return {
    tone: 'good', control: onlyUpgrade ? 'no_upgrade_key' : 'revoked', evidence: verified(), quantum: 'none', today, basisRow: null, decidingRow: null,
  };
}

const NO_ROW = { basisRow: null, decidingRow: null } as const;

/** A program card, with the body line for its control. */
export function programAxes(c: ProgramControl): CardVerdict & { body: Key } {
  if (c === undefined) return { ...authorityAxes(undefined), today: null, ...NO_ROW, body: 'upgradeUnknown' };
  if (c === 'closed') return { tone: 'muted', control: 'closed', evidence: verified(), quantum: 'none', today: null, ...NO_ROW, body: 'programClosed' };
  if (c === 'builtin') return { tone: 'good', control: 'builtin', evidence: verified(), quantum: 'none', today: null, ...NO_ROW, body: 'programBuiltin' };
  if (c === null) return { tone: 'good', control: 'no_upgrade_key', evidence: verified(), quantum: 'none', today: null, ...NO_ROW, body: 'upgradeNone' };
  return { ...authorityAxes(c), today: todayNote([c]), ...NO_ROW, body: c.kind === 'exposed' ? 'upgradeExposed' : isPqKey(c) ? 'upgradePqKey' : 'upgradePda' };
}

/** A program-owned account. Its owner field was read, so it is always program-controlled; only the owner program's
 *  upgrade authority is read, never keys kept in its state. The quantum line, the Today line and the time lock are
 *  that upgrade authority's, through the controller the lookup identified behind it (checked before its key kind):
 *  red when one key can upgrade the owner program, blue when none can alone. */
export function accountAxes(owner: ProgramControl): CardVerdict {
  const base = { control: 'program', evidence: verified(), ...NO_ROW } as const;
  if (owner === undefined) return { ...base, tone: 'muted', quantum: 'owner_not_read', today: null };
  if (owner === null || owner === 'closed' || owner === 'builtin') return { ...base, tone: 'info', quantum: 'owner_none', today: null };
  const keys = keysToAct(owner);
  const lock = timeLockOf(owner);
  const facts = { ...base, today: todayNote([owner]), ...(lock && { timeLock: lock }) };
  if (keys === 1) return { ...facts, tone: 'bad', quantum: 'owner_key' };
  if (isPqKey(owner)) return { ...facts, tone: 'info', quantum: 'owner_pq_key' };
  if (owner.controller?.type === 'governance') return { ...facts, tone: 'info', quantum: 'owner_dao' };
  if (keys !== null) return { ...facts, tone: 'info', quantum: 'owner_members', keys };
  return { ...facts, tone: 'info', quantum: 'owner_pda' };
}

/** A system-owned address: an Ed25519 key, or a program-derived address, with the controller the lookup identified or
 *  with its controller not identified. `address` is the wallet's own, which the controller signs as. */
export function walletAxes(key: KeyKind, controller?: Controller, address?: Address): CardVerdict {
  if (key === 'pda' && controller) {
    const a: Authority = { address: address ?? ('' as Address), kind: 'pda', controller };
    return { ...authorityAxes(a), today: todayNote([a]), ...NO_ROW };
  }
  return key === 'exposed'
    ? { tone: 'bad', control: 'single_key', evidence: verified(), quantum: 'key', today: 'todayKey', ...NO_ROW }
    : { tone: 'warn', control: 'program', evidence: { level: 'verified', controller: 'not_identified' }, quantum: 'pda', today: null, ...NO_ROW };
}

export function verdictOf(r: SolanaReport): CardVerdict {
  switch (r.kind) {
    case 'wallet':
      return walletAxes(r.key, r.controller, r.address);
    case 'program':
      return programAxes(r.control);
    case 'controlled':
      return rowsAxes(r.rows);
    case 'account':
      return accountAxes(r.ownerControl);
  }
}

/** R11: the row marked "Sets the verdict", or null. */
export function decidingRow(rows: ControlRow[]): number | null {
  return rowsAxes(rows).decidingRow;
}

/** Whether the scanned address holds anything. Value only ever means "nothing held, nothing to do": no thresholds. */
export function holds(r: SolanaReport): 'none' | 'some' | 'unknown' {
  if (r.kind === 'wallet') {
    if (r.sol === 0 && r.tokens.length === 0 && r.tokensAvailable) return 'none';
    return r.sol > 0 || r.tokens.length > 0 ? 'some' : 'unknown';
  }
  if (r.kind === 'controlled') {
    if (r.value?.scope === 'balance') return r.value.amount === 0 ? 'none' : 'some';
    if (r.sol !== undefined) return r.sol > 0 ? 'some' : 'none';
  }
  return 'unknown';
}

export type ActionId =
  | 'walletPlan'
  | 'walletWatch'
  | 'multisig'
  | 'threshold'
  | 'configAuthority'
  | 'timeLock'
  | 'timeLockV4'
  | 'controller'
  | 'daoRules'
  | 'programState'
  | 'migrationOrder'
  | 'retry';
export type ActionPlan = {
  priority: 'step' | 'plan' | 'none';
  /** Ed25519 wallet that holds something: open with the existing calm wallet line instead of the priority sentence. */
  walletCalm: boolean;
  lines: ActionId[];
  /** 'team': authority cards; lines go under "If you control it:" and the user line follows (when priority is not 'none'). */
  audience: 'holder' | 'team';
};

/** The authorities an authority card's actions are about: every read critical authority that holds a key or address,
 *  or the program's (owner program's) upgrade authority. */
function actedOn(r: SolanaReport): NonNullable<Authority>[] {
  if (r.kind === 'controlled') return r.rows.flatMap((row) => (row.critical && row.authority ? [row.authority] : []));
  const c = r.kind === 'program' ? r.control : r.kind === 'account' ? r.ownerControl : undefined;
  return c && c !== 'closed' && c !== 'builtin' ? [c] : [];
}

/** What to do about the controller behind one authority: its config authority, its time lock. */
function controllerLines(c: Controller | undefined): ActionId[] {
  const threshold = thresholdOf(c);
  if (!threshold) return [];
  const lines: ActionId[] = [];
  if (threshold.configAuthority?.kind === 'exposed') lines.push('configAuthority');
  if (timeLockSettable(threshold)) lines.push('timeLock');
  if (threshold.type !== 'squads_v4') lines.push('timeLockV4');
  return lines;
}

/** The controller behind the authority a holder card's axes describe: a wallet's own, or the basis row's. */
function basisController(r: SolanaReport, v: CardVerdict): Controller | undefined {
  if (r.kind === 'wallet') return r.controller;
  if (r.kind === 'controlled' && v.basisRow !== null) return r.rows[v.basisRow]?.authority?.controller;
  return undefined;
}

/** What to do today (R10, R54, R55, R56, R57). Lines are collected from every critical authority, not only the
 *  deciding one. A time lock never changes the priority: `step` stays "one key can act". */
export function actionPlan(r: SolanaReport, v: CardVerdict = verdictOf(r)): ActionPlan {
  if (r.kind === 'wallet' || (r.kind === 'controlled' && r.subject === 'holding')) {
    const holder = (priority: ActionPlan['priority'], lines: ActionId[], walletCalm = false): ActionPlan => ({ priority, walletCalm, lines, audience: 'holder' });
    if (holds(r) === 'none') return holder('none', []);
    const basis = basisController(r, v);
    switch (v.quantum) {
      case 'not_read':
        return holder('none', ['retry']);
      case 'key':
      case 'multisig_one':
      case 'multisig':
        return holder('plan', ['walletPlan', 'walletWatch'], r.kind === 'wallet');
      case 'members_one':
      case 'members':
      case 'config_key':
        return holder('plan', [...controllerLines(basis), 'migrationOrder', 'walletWatch']);
      case 'pda':
        return holder('plan', basis?.type === 'stake_pool' ? ['migrationOrder'] : ['controller', 'migrationOrder']);
      case 'multisig_pda':
      case 'members_pda':
      case 'config_pda':
        return holder('plan', ['controller', 'migrationOrder']);
      case 'dao':
        return holder('plan', ['daoRules', 'migrationOrder']);
      default:
        return holder('none', []);
    }
  }

  if (v.quantum === 'not_read' || v.quantum === 'owner_not_read') return { priority: 'none', walletCalm: false, lines: ['retry'], audience: 'team' };
  const acted = actedOn(r);
  const thresholds = acted.flatMap((a) => thresholdOf(a.controller) ?? []);
  const lines: ActionId[] = [];
  const when = (id: ActionId, on: boolean) => on && lines.push(id);
  when('multisig', acted.some((a) => !a.controller && a.kind === 'exposed' && !a.multisig));
  when('threshold', acted.some((a) => !a.controller && a.kind === 'exposed' && a.multisig && keysNeeded(a.multisig) === 1) || thresholds.some((c) => c.memberKeys === 1));
  when('configAuthority', thresholds.some((c) => c.configAuthority?.kind === 'exposed'));
  when('timeLock', thresholds.some(timeLockSettable));
  when('timeLockV4', thresholds.some((c) => c.type !== 'squads_v4'));
  when('controller', acted.some((a) => !a.controller && a.kind === 'pda') || thresholds.some((c) => c.memberKeys === null || c.configAuthority?.kind === 'pda'));
  when('daoRules', acted.some((a) => a.controller?.type === 'governance'));
  when('programState', (r.kind === 'program' && r.control === null) || (r.kind === 'account' && (r.ownerControl === null || r.ownerControl === 'builtin')));
  when('migrationOrder', acted.some((a) => !isPqKey(a)));
  const step = lines.includes('multisig') || lines.includes('threshold') || lines.includes('configAuthority');
  return { priority: step ? 'step' : lines.length > 0 ? 'plan' : 'none', walletCalm: false, lines, audience: 'team' };
}

export type CoverageId =
  | 'pdaNotIdentified'
  | 'history'
  | 'notChecked'
  | 'metadata'
  | 'tokenAccountMint'
  | 'extensionsNotRead'
  | 'spendingLimits'
  | 'daoRules'
  | 'controllerProgram'
  | 'custody'
  | 'codeCheckBound';

/** A scanned Squads, Coral, governance or stake-pool account: the card lists what it signs as. */
const isControllerCard = (r: SolanaReport) => r.kind === 'controlled' && r.signsAs !== undefined;

/** Every authority the card shows: each row's (critical or not), the program's or owner program's upgrade authority,
 *  and a controller card's owner program's. */
function shownAuthorities(r: SolanaReport): NonNullable<Authority>[] {
  if (r.kind === 'controlled') {
    const owner = r.ownerControl && r.ownerControl !== 'closed' && r.ownerControl !== 'builtin' ? [r.ownerControl] : [];
    return [...r.rows.flatMap((row) => (row.authority ? [row.authority] : [])), ...owner];
  }
  return actedOn(r);
}

/** Keys and addresses a controller shows with it: its members and config authority, or a pool's manager and staker. */
function controllerKeys(c: Controller): { kind: string }[] {
  if (c.type === 'stake_pool') return [c.manager, c.staker];
  const threshold = thresholdOf(c);
  return threshold ? [...threshold.members, ...(threshold.configAuthority ? [threshold.configAuthority] : [])] : [];
}

/** Gaps that say how far the transaction history lookup went. The note on history stands for these and for a controller
 *  found in a transaction; one found in its own account or through the list of known controllers needed no history. */
const HISTORY_GAPS = new Set<ControllerGap['code']>(['no_history', 'not_matched', 'calls', 'time', 'derivations']);

/** What this result does not cover (X1-1, X2-1), in display order. A controller is checked before the key kind. */
export function coverageNotes(r: SolanaReport): CoverageId[] {
  const shown = shownAuthorities(r);
  const wallet = r.kind === 'wallet' ? r : null;
  const controllers = [...shown.flatMap((a) => (a.controller ? [a.controller] : [])), ...(wallet?.controller ? [wallet.controller] : [])];
  const gaps = [...shown.flatMap((a) => (a.gap ? [a.gap] : [])), ...(wallet?.gap ? [wallet.gap] : [])];
  const pdaSigner = (a: NonNullable<Authority>) => a.multisig?.signers.some((s) => s.kind === 'pda') ?? false;
  const controllerPda = controllers.some((c) => controllerKeys(c).some((k) => k.kind === 'pda'));
  // A post-quantum key signs without a program, so no code check stands behind it.
  const pdaShown =
    (wallet?.key === 'pda' && wallet.controller?.type !== 'pq_key') || shown.some((a) => (!a.multisig && a.kind === 'pda' && !isPqKey(a)) || pdaSigner(a)) || controllerPda;
  const pdaNotIdentified =
    (wallet?.key === 'pda' && !wallet.controller) || shown.some((a) => (!a.multisig && !a.controller && a.kind === 'pda') || pdaSigner(a)) || controllerPda;
  const custody =
    wallet?.key === 'exposed' ||
    shown.some((a) => (a.controller ? controllerKeys(a.controller).some((k) => k.kind === 'exposed') : a.multisig !== undefined || a.kind === 'exposed')) ||
    (wallet?.controller ? controllerKeys(wallet.controller).some((k) => k.kind === 'exposed') : false);
  const upgradeShown =
    ((r.kind === 'program' || r.kind === 'account') && shown.length > 0) ||
    (r.kind === 'controlled' && r.title === 'programDataTitle' && r.rows.some((row) => row.label === 'rowUpgradeAuthority' && row.authority)) ||
    (isControllerCard(r) && r.kind === 'controlled' && !!r.ownerControl && r.ownerControl !== 'closed' && r.ownerControl !== 'builtin');
  const notes: [CoverageId, boolean][] = [
    ['pdaNotIdentified', pdaNotIdentified],
    ['history', controllers.some((c) => c.found.source === 'transaction') || gaps.some((g) => HISTORY_GAPS.has(g.code))],
    ['notChecked', (r.kind === 'program' && r.control !== 'closed') || r.kind === 'account'],
    ['metadata', r.kind === 'controlled' && r.title === 'mintTitle' && !r.rows.some((row) => row.label === 'rowMetadataUpdate')],
    ['tokenAccountMint', r.kind === 'controlled' && r.title === 'tokenAccountTitle'],
    ['extensionsNotRead', r.kind === 'controlled' && r.extensionsNotRead === true],
    ['spendingLimits', controllers.some((c) => c.type === 'squads_v4')],
    ['daoRules', controllers.some((c) => c.type === 'governance')],
    ['controllerProgram', !isControllerCard(r) && controllers.some((c) => c.type !== 'pq_key')],
    ['custody', custody || controllers.some((c) => c.type === 'pq_key')],
    ['codeCheckBound', upgradeShown || pdaShown],
  ];
  return notes.flatMap(([id, on]) => (on ? [id] : []));
}

// The words for each class. Each map covers its whole type, so a class without words fails the type check.

/** The header label. */
export const CONTROL_LABEL: Readonly<Record<ControlClass, Key>> = {
  single_key: 'ctlSingleKey',
  multisig: 'ctlMultisig',
  time_locked: 'ctlTimeLocked',
  dao: 'ctlDao',
  program: 'vProgramControlled',
  revoked: 'ctlRevoked',
  no_upgrade_key: 'vImmutable',
  builtin: 'vBuiltin',
  closed: 'vClosed',
  no_critical: 'vNoCriticalAuthority',
  not_identified: 'ctlNotIdentified',
};

export const QUANTUM_LINE: Readonly<Record<QuantumClass, Key>> = {
  key: 'qKey',
  pq_key: 'qPqKey',
  multisig_one: 'qMultisigOne',
  multisig: 'qMultisig',
  multisig_pda: 'qMultisigPda',
  members_one: 'qMembersOne',
  members: 'qMembers',
  members_pda: 'qMembersPda',
  config_key: 'qConfigKey',
  config_pda: 'qConfigPda',
  dao: 'qDao',
  pda: 'qPda',
  none: 'qNone',
  other_rows: 'qOtherRows',
  not_read: 'qNotRead',
  owner_key: 'qOwnerKey',
  owner_pq_key: 'qOwnerPqKey',
  owner_members: 'qOwnerMembers',
  owner_dao: 'qOwnerDao',
  owner_pda: 'qOwnerPda',
  owner_none: 'qOwnerNone',
  owner_not_read: 'qOwnerNotRead',
};

/** The quantum axis in two or three words, above its line. "Ed25519 sufficient": some set of Ed25519 keys can act with no
 *  other signer. Where a program's own checks decide, or nothing was read, which signatures suffice is not determined. */
export const QUANTUM_WORD: Readonly<Record<QuantumClass, Key>> = {
  key: 'repEd25519',
  pq_key: 'repPqKey',
  multisig_one: 'repEd25519',
  multisig: 'repEd25519',
  multisig_pda: 'repUndetermined',
  members_one: 'repEd25519',
  members: 'repEd25519',
  members_pda: 'repUndetermined',
  config_key: 'repEd25519',
  config_pda: 'repUndetermined',
  dao: 'repUndetermined',
  pda: 'repUndetermined',
  none: 'repNoKey',
  other_rows: 'repNoMainKey',
  not_read: 'repUndetermined',
  owner_key: 'repEd25519',
  owner_pq_key: 'repPqKey',
  owner_members: 'repEd25519',
  owner_dao: 'repUndetermined',
  owner_pda: 'repUndetermined',
  owner_none: 'repNoKey',
  owner_not_read: 'repUndetermined',
};

export const EVIDENCE_LABEL: Readonly<Record<Evidence, Key>> = {
  verified: 'evVerified',
  inferred: 'evInferred',
  not_identified: 'evNotIdentified',
  not_read: 'evNotRead',
};

export const PRIORITY_LINE: Readonly<Record<ActionPlan['priority'], Key>> = { step: 'prioStep', plan: 'prioPlan', none: 'prioNone' };

/** The same priorities when a controller was not identified. `none` never suggests looking one up. */
export const PARTIAL_PRIORITY_LINE: Readonly<Record<Exclude<ActionPlan['priority'], 'none'>, Key>> = { step: 'prioStepPartial', plan: 'prioPlanPartial' };

/** Whether the plan asks to look up a controller this scan did not identify. */
export const controllerMissing = (plan: ActionPlan): boolean => plan.lines.includes('controller');

/** The priority sentence. With a controller not identified it never says that nothing needs changing: the scan
 *  cannot know that. */
export function priorityLine(plan: ActionPlan): Key {
  return plan.priority !== 'none' && controllerMissing(plan) ? PARTIAL_PRIORITY_LINE[plan.priority] : PRIORITY_LINE[plan.priority];
}

/** walletWatch is helpSolWatch; the component picks helpSolWatchLive when the canary runs on mainnet. */
export const ACTION_LINE: Readonly<Record<ActionId, Key>> = {
  walletPlan: 'helpSolPlan',
  walletWatch: 'helpSolWatch',
  multisig: 'actMultisig',
  threshold: 'actThreshold',
  configAuthority: 'actConfigAuthority',
  timeLock: 'actTimeLock',
  timeLockV4: 'actTimeLockV4',
  controller: 'actController',
  daoRules: 'actDaoRules',
  programState: 'actProgramState',
  migrationOrder: 'actMigrationOrder',
  retry: 'actRetry',
};

export const COVERAGE_LINE: Readonly<Record<CoverageId, Key>> = {
  pdaNotIdentified: 'covPdaNotIdentified',
  history: 'covHistory',
  notChecked: 'notChecked',
  metadata: 'covMetadata',
  tokenAccountMint: 'covTokenAccountMint',
  extensionsNotRead: 'covExtensionsNotRead',
  spendingLimits: 'covSpendingLimits',
  daoRules: 'covDaoRules',
  controllerProgram: 'covControllerProgram',
  custody: 'custodyNotChecked',
  codeCheckBound: 'codeCheckBound',
};

/** The time-lock line of each TimeLockFact; config_none is a config authority with a time lock of 0. */
export const TIME_LOCK_LINE: Readonly<Record<TimeLockFact['kind'] | 'config_none', Key>> = {
  waits: 'tlWaits',
  none: 'tlNone',
  config: 'tlConfig',
  config_none: 'tlConfigNone',
  none_type: 'tlNoneType',
  not_read: 'tlNotRead',
};

/** The time-lock line and its slots. */
export function timeLockLine(f: TimeLockFact): [Key, Record<string, string>?] {
  if (f.kind === 'waits') return [TIME_LOCK_LINE.waits, { duration: durationText(f.seconds) }];
  if (f.kind === 'config') return f.seconds > 0 ? [TIME_LOCK_LINE.config, { duration: durationText(f.seconds) }] : [TIME_LOCK_LINE.config_none];
  return [TIME_LOCK_LINE[f.kind]];
}

/** Scan's lookup limits, as the gap lines state them when a gap does not carry its own. They repeat the engine's
 *  SCAN_LIMITS, which this module does not import so that the engine loads only with a Solana scan; verdict.test.ts
 *  keeps the two equal. */
export const LOOKUP_LIMITS = { calls: 12, seconds: 6, historyTargets: 2, transactions: 6, accountBytes: 4096, derivations: 1500 } as const;

/** The line that says why a controller is not identified, and its slots. */
export function gapLine(gap: ControllerGap): [Key, Record<string, string | number>?] {
  switch (gap.code) {
    case 'no_history': {
      const floor = gap.floor;
      if (!floor) return ['nidNone'];
      if (floor.full) return ['nidFull'];
      const date = floor.time !== null ? utcMinute(floor.time) : null;
      return date ? ['nidFrom', { date }] : ['nidFromSlot', { slot: bigintText(BigInt(floor.slot)) }];
    }
    case 'not_matched': {
      const n = gap.examined ?? 0;
      if (n === 0) return ['nidNoneRead', { n: LOOKUP_LIMITS.transactions }];
      const time = gap.oldestTime != null ? utcMinute(gap.oldestTime) : null;
      if (n === 1) return time ? ['nidNotMatchedOne', { time }] : ['nidNotMatchedOneNoTime'];
      return time ? ['nidNotMatched', { n, time }] : ['nidNotMatchedNoTime', { n }];
    }
    case 'calls':
      return ['nidCalls', { calls: gap.limit ?? LOOKUP_LIMITS.calls }];
    case 'time':
      return ['nidTime', { seconds: gap.limit ?? LOOKUP_LIMITS.seconds }];
    case 'derivations':
      return ['nidDerivations', { n: (gap.limit ?? LOOKUP_LIMITS.derivations).toLocaleString('en-US') }];
    case 'rpc_refused':
      return ['nidRefused'];
    case 'rpc_error':
      return ['nidFailed'];
    case 'not_tried':
      return ['nidNotTried'];
    case 'skipped':
      return ['nidSkipped', { n: gap.limit ?? LOOKUP_LIMITS.historyTargets }];
    case 'account_cut':
      return ['nidCut', { read: (gap.read ?? LOOKUP_LIMITS.accountBytes).toLocaleString('en-US') }];
    case 'v4_multisig_account':
      return ['nidV4Multisig'];
    case 'v3_multisig_account':
      return ['nidV3Multisig'];
    case 'no_crypto':
      return ['nidNoCrypto'];
    case 'on_card':
      return ['nidOnCard'];
  }
}

/** Every key gapLine can return. */
export const GAP_KEYS: readonly Key[] = [
  'nidFull', 'nidFrom', 'nidFromSlot', 'nidNone', 'nidNotMatched', 'nidNotMatchedNoTime', 'nidNotMatchedOne', 'nidNotMatchedOneNoTime', 'nidNoneRead', 'nidCalls', 'nidTime', 'nidDerivations',
  'nidRefused', 'nidFailed', 'nidNotTried', 'nidSkipped', 'nidCut', 'nidV4Multisig', 'nidV3Multisig', 'nidNoCrypto', 'nidOnCard',
];

const JUPITER_SOURCE: Readonly<Record<Exclude<ReadInfo['jupiter'], 'none'>, Key>> = {
  prices: 'srcPrices',
  holdings: 'srcHoldings',
  balances: 'srcBalances',
};

/** The source line in parts, to be joined with ' · ': srcSolana, the slot or slot range, the device time in UTC (with
 *  its ISO form for <time dateTime>), the RPC host when known, then what Jupiter supplied, if anything. The RPC is
 *  named by its host only: VITE_SOLANA_RPC can carry an API key in its path or query. */
export function sourceParts(read: ReadInfo): { text: string; dateTime?: string }[] {
  const { min, max } = read.slots;
  const parts: { text: string; dateTime?: string }[] = [
    { text: t('srcSolana') },
    { text: min === max ? t('srcSlot', { slot: bigintText(min) }) : t('srcSlots', { min: bigintText(min), max: bigintText(max) }) },
  ];
  const time = utcMinute(read.at);
  if (time) parts.push({ text: time, dateTime: new Date(read.at).toISOString() });
  if (read.rpcHost) parts.push({ text: t('srcRpc', { host: read.rpcHost }) });
  if (read.transactions) parts.push({ text: read.transactions === 1 ? t('srcTransaction') : t('srcTransactions', { n: read.transactions }) });
  if (read.jupiter !== 'none') parts.push({ text: t(JUPITER_SOURCE[read.jupiter]) });
  return parts;
}
