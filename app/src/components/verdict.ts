import { t, type Key } from '../copy';
import { bigintText, utcMinute } from '../lib/format';
import type { Authority, ControlRow, KeyKind, Multisig, ProgramControl, ReadInfo, SolanaReport } from '../lib/solana';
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

/** A quantum-exposed authority that a single derived key can use. */
function oneKey(authority: Authority | undefined): boolean {
  return authority?.kind === 'exposed' && (!authority.multisig || keysNeeded(authority.multisig) === 1);
}

/** The badge of one authority row. An authority that was not read says so, never "None". */
export function authorityBadge(authority: Authority | undefined): [Tone, Key] {
  if (authority === undefined) return ['muted', 'authNotRead'];
  if (authority === null) return ['good', 'authNone'];
  if (authority.multisig) return [oneKey(authority) ? 'bad' : 'warn', authority.kind === 'exposed' ? 'authMultisigExposed' : 'authMultisigPda'];
  return authority.kind === 'exposed' ? ['bad', 'authExposed'] : ['warn', 'authPda'];
}

/** Badge for who can upgrade a program: its authority, or its closed or built-in state. */
export function controlBadge(control: ProgramControl): [Tone, Key] {
  if (control === 'closed') return ['muted', 'vClosed'];
  if (control === 'builtin') return ['good', 'vBuiltin'];
  return authorityBadge(control);
}

/** The "not exploitable today" note for a result that shows quantum-exposed keys, or null if it shows none. */
export function todayNote(authorities: (Authority | undefined)[]): Key | null {
  if (authorities.some(oneKey)) return 'todayKey';
  return authorities.some((a) => a?.kind === 'exposed') ? 'todayMultisig' : null;
}

// The two-axis verdict: who controls an address, and how quantum-exposed those keys are. Every value states what was
// read and how it is known; none of them is a score or a ranking, and none says an authority is post-quantum
// controlled, because nothing Scan reads can verify that.

/** The evidence levels of the authority engine (authority/evidence.mjs). 'inferred' is never produced by Scan yet. */
export type Evidence = 'verified' | 'inferred' | 'not_identified' | 'not_read';
/** The key-kind level, plus the controller level for a program-derived address, as describeControl() states them. */
export type RowEvidence = { level: Evidence; controller: Evidence | null };

const verified = (): RowEvidence => ({ level: 'verified', controller: null });

/** How an authority was read: not read when the field was missing; otherwise verified on-chain, and for a lone
 *  program-derived address the controller behind it is not identified. */
export function rowEvidence(a: Authority | undefined): RowEvidence {
  if (a === undefined) return { level: 'not_read', controller: null };
  if (a && !a.multisig && a.kind === 'pda') return { level: 'verified', controller: 'not_identified' };
  return verified();
}

/** How a program's (or an owner program's) upgrade control was read: a closed or built-in program is read from the
 *  account itself; anything else is its authority's evidence. */
export function controlEvidence(c: ProgramControl): RowEvidence {
  return c === 'closed' || c === 'builtin' ? verified() : rowEvidence(c);
}

/** Header classes. No time-locked or DAO class until the census-engine slice. */
export type ControlClass =
  | 'single_key'
  | 'multisig'
  | 'program'
  | 'revoked'
  | 'no_upgrade_key'
  | 'builtin'
  | 'closed'
  | 'no_critical'
  | 'not_identified';
/** Quantum-exposure lines. Deliberately no post-quantum value. */
export type QuantumClass =
  | 'key'
  | 'multisig_one'
  | 'multisig'
  | 'multisig_pda'
  | 'pda'
  | 'none'
  | 'other_rows'
  | 'not_read'
  | 'owner_key'
  | 'owner_pda'
  | 'owner_none'
  | 'owner_not_read';

export type Axes = {
  tone: Tone;
  control: ControlClass;
  /** multisig: m and signers.length. */
  counts?: { m: number; n: number };
  /** Of the authority that sets the control axis. */
  evidence: RowEvidence;
  quantum: QuantumClass;
  /** Exposed-kind multisig: distinct Ed25519 keys that meet m. */
  keys?: number;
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
 *  PDA, a pda-kind multisig, null and undefined. */
export function keysToAct(a: Authority | undefined): number | null {
  if (!a || a.kind !== 'exposed') return null;
  return a.multisig ? keysNeeded(a.multisig) : 1;
}

/** Both axes for one authority. The tone always equals authorityBadge(a)[0]. */
export function authorityAxes(a: Authority | undefined): Axes {
  const tone = authorityBadge(a)[0];
  const evidence = rowEvidence(a);
  if (a === undefined) return { tone, control: 'not_identified', evidence, quantum: 'not_read' };
  if (a === null) return { tone, control: 'revoked', evidence, quantum: 'none' };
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
  return { ...authorityAxes(c), today: todayNote([c]), ...NO_ROW, body: c.kind === 'exposed' ? 'upgradeExposed' : 'upgradePda' };
}

/** A program-owned account. Its owner field was read, so it is always program-controlled; only the owner program's
 *  upgrade authority is read, never keys kept in its state. */
export function accountAxes(owner: ProgramControl): CardVerdict {
  const base = { control: 'program', evidence: verified(), ...NO_ROW } as const;
  if (owner === undefined) return { ...base, tone: 'muted', quantum: 'owner_not_read', today: null };
  if (owner && owner !== 'closed' && owner !== 'builtin') {
    return owner.kind === 'exposed'
      ? { ...base, tone: 'bad', quantum: 'owner_key', today: todayNote([owner]) }
      : { ...base, tone: 'info', quantum: 'owner_pda', today: null };
  }
  return { ...base, tone: 'info', quantum: 'owner_none', today: null };
}

/** A system-owned address: an Ed25519 key, or a program-derived address whose controller is not identified. */
export function walletAxes(key: KeyKind): CardVerdict {
  return key === 'exposed'
    ? { tone: 'bad', control: 'single_key', evidence: verified(), quantum: 'key', today: 'todayKey', ...NO_ROW }
    : { tone: 'warn', control: 'program', evidence: { level: 'verified', controller: 'not_identified' }, quantum: 'pda', today: null, ...NO_ROW };
}

export function verdictOf(r: SolanaReport): CardVerdict {
  switch (r.kind) {
    case 'wallet':
      return walletAxes(r.key);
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

export type ActionId = 'walletPlan' | 'walletWatch' | 'multisig' | 'threshold' | 'controller' | 'programState' | 'migrationOrder' | 'retry';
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

/** What to do today (R10, R54, R55, R57). Lines are collected from every critical authority, not only the deciding one. */
export function actionPlan(r: SolanaReport, v: CardVerdict = verdictOf(r)): ActionPlan {
  if (r.kind === 'wallet' || (r.kind === 'controlled' && r.subject === 'holding')) {
    const holder = (priority: ActionPlan['priority'], lines: ActionId[], walletCalm = false): ActionPlan => ({ priority, walletCalm, lines, audience: 'holder' });
    if (holds(r) === 'none') return holder('none', []);
    if (v.quantum === 'not_read') return holder('none', ['retry']);
    if (v.quantum === 'key' || v.quantum === 'multisig_one' || v.quantum === 'multisig') return holder('plan', ['walletPlan', 'walletWatch'], r.kind === 'wallet');
    if (v.quantum === 'pda' || v.quantum === 'multisig_pda') return holder('plan', ['controller', 'migrationOrder']);
    return holder('none', []);
  }

  if (v.quantum === 'not_read' || v.quantum === 'owner_not_read') return { priority: 'none', walletCalm: false, lines: ['retry'], audience: 'team' };
  const acted = actedOn(r);
  const lines: ActionId[] = [];
  if (acted.some((a) => a.kind === 'exposed' && !a.multisig)) lines.push('multisig');
  if (acted.some((a) => a.kind === 'exposed' && a.multisig && keysNeeded(a.multisig) === 1)) lines.push('threshold');
  if (acted.some((a) => a.kind === 'pda')) lines.push('controller');
  if ((r.kind === 'program' && r.control === null) || (r.kind === 'account' && (r.ownerControl === null || r.ownerControl === 'builtin'))) {
    lines.push('programState');
  }
  if (acted.length > 0) lines.push('migrationOrder');
  const priority = lines.includes('multisig') || lines.includes('threshold') ? 'step' : lines.length > 0 ? 'plan' : 'none';
  return { priority, walletCalm: false, lines, audience: 'team' };
}

export type CoverageId = 'pdaNotIdentified' | 'notChecked' | 'metadata' | 'tokenAccountMint' | 'custody' | 'codeCheckBound';

/** Every authority the card shows: each row's (critical or not), or the program's or owner program's upgrade authority. */
function shownAuthorities(r: SolanaReport): NonNullable<Authority>[] {
  if (r.kind === 'controlled') return r.rows.flatMap((row) => (row.authority ? [row.authority] : []));
  return actedOn(r);
}

/** What this result does not cover (X1-1, X2-1), in display order. */
export function coverageNotes(r: SolanaReport): CoverageId[] {
  const shown = shownAuthorities(r);
  const pda = (r.kind === 'wallet' && r.key === 'pda') || shown.some((a) => (!a.multisig && a.kind === 'pda') || a.multisig?.signers.some((s) => s.kind === 'pda'));
  const custody = (r.kind === 'wallet' && r.key === 'exposed') || shown.some((a) => a.multisig !== undefined || a.kind === 'exposed');
  const upgradeShown =
    ((r.kind === 'program' || r.kind === 'account') && shown.length > 0) ||
    (r.kind === 'controlled' && r.title === 'programDataTitle' && r.rows.some((row) => row.label === 'rowUpgradeAuthority' && row.authority));
  const notes: [CoverageId, boolean][] = [
    ['pdaNotIdentified', pda],
    ['notChecked', (r.kind === 'program' && r.control !== 'closed') || r.kind === 'account'],
    ['metadata', r.kind === 'controlled' && r.title === 'mintTitle' && !r.rows.some((row) => row.label === 'rowMetadataUpdate')],
    ['tokenAccountMint', r.kind === 'controlled' && r.title === 'tokenAccountTitle'],
    ['custody', custody],
    ['codeCheckBound', upgradeShown || pda],
  ];
  return notes.flatMap(([id, on]) => (on ? [id] : []));
}

// The words for each class. Each map covers its whole type, so a class without words fails the type check.

/** The header label. ctlTimeLocked and ctlDao are not here: no Scan result can show them until the census-engine slice. */
export const CONTROL_LABEL: Readonly<Record<ControlClass, Key>> = {
  single_key: 'ctlSingleKey',
  multisig: 'ctlMultisig',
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
  multisig_one: 'qMultisigOne',
  multisig: 'qMultisig',
  multisig_pda: 'qMultisigPda',
  pda: 'qPda',
  none: 'qNone',
  other_rows: 'qOtherRows',
  not_read: 'qNotRead',
  owner_key: 'qOwnerKey',
  owner_pda: 'qOwnerPda',
  owner_none: 'qOwnerNone',
  owner_not_read: 'qOwnerNotRead',
};

export const EVIDENCE_LABEL: Readonly<Record<Evidence, Key>> = {
  verified: 'evVerified',
  inferred: 'evInferred',
  not_identified: 'evNotIdentified',
  not_read: 'evNotRead',
};

export const PRIORITY_LINE: Readonly<Record<ActionPlan['priority'], Key>> = { step: 'prioStep', plan: 'prioPlan', none: 'prioNone' };

/** walletWatch is helpSolWatch; the component picks helpSolWatchLive when the canary runs on mainnet. */
export const ACTION_LINE: Readonly<Record<ActionId, Key>> = {
  walletPlan: 'helpSolPlan',
  walletWatch: 'helpSolWatch',
  multisig: 'actMultisig',
  threshold: 'actThreshold',
  controller: 'actController',
  programState: 'actProgramState',
  migrationOrder: 'actMigrationOrder',
  retry: 'actRetry',
};

export const COVERAGE_LINE: Readonly<Record<CoverageId, Key>> = {
  pdaNotIdentified: 'covPdaNotIdentified',
  notChecked: 'notChecked',
  metadata: 'covMetadata',
  tokenAccountMint: 'covTokenAccountMint',
  custody: 'custodyNotChecked',
  codeCheckBound: 'codeCheckBound',
};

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
  if (read.jupiter !== 'none') parts.push({ text: t(JUPITER_SOURCE[read.jupiter]) });
  return parts;
}
